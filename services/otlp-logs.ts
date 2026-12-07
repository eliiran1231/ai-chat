import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { release } from 'node:os';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider, type LogRecordExporter } from '@opentelemetry/sdk-logs';
import type { LogRecord, LogSession } from './logger.service.js';
import type { RemoteLoggingConfig } from './monitoring-config.js';

const severityNumbers = { DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17 } as const;
export const EXPORT_QUEUE_LIMIT = 256;
export const EXPORT_BATCH_LIMIT = 128;

export class OtlpLogs {
  private readonly provider: LoggerProvider;
  private readonly logger: ReturnType<LoggerProvider['getLogger']>;

  constructor(config: RemoteLoggingConfig, session: LogSession, onFailure: () => void) {
    // The SDK merges ambient OTLP headers by default. Never forward ambient credentials.
    if (['HEADERS', 'COMPRESSION'].some((option) =>
      process.env[`OTEL_EXPORTER_OTLP_${option}`] || process.env[`OTEL_EXPORTER_OTLP_LOGS_${option}`],
    )) {
      throw new Error('Ambient OTLP transport settings are unsupported.');
    }
    const agent = config.endpoint.startsWith('https:')
      ? new HttpsAgent({ keepAlive: false, rejectUnauthorized: true })
      : new HttpAgent({ keepAlive: false });
    const exporter = new OTLPLogExporter({
      url: config.endpoint,
      timeoutMillis: config.exportTimeoutMs,
      concurrencyLimit: 1,
      httpAgentOptions: async () => agent,
    });

    const reportingExporter: LogRecordExporter = {
      export: (records, done) => {
        // The SDK transport has an inactivity timeout. Cap the whole request (including retries).
        let expired = false;
        const deadline = setTimeout(() => {
          expired = true;
          agent.destroy();
        }, config.exportTimeoutMs);
        try {
          exporter.export(records, (result) => {
            clearTimeout(deadline);
            if (result.code === 0 && !expired) {
              done({ code: 0 });
            } else {
              onFailure();
              // Exporter errors can include an untrusted HTTP response body.
              done({ code: 1, error: new Error('OTLP log export failed.') });
            }
          });
        } catch {
          clearTimeout(deadline);
          onFailure();
          done({ code: 1, error: new Error('OTLP log export failed.') });
        }
      },
      forceFlush: () => exporter.forceFlush(),
      shutdown: async () => {
        try {
          await exporter.shutdown();
        } finally {
          agent.destroy();
        }
      },
    };

    this.provider = new LoggerProvider({
      resource: resourceFromAttributes({
        'service.name': 'ai-chat',
        'service.version': session.version,
        'deployment.environment': session.environment,
        'deployment.environment.name': session.environment,
        'session.id': session.sessionId,
        'process.runtime.name': 'Electron',
        'process.runtime.version': process.versions['electron'] ?? process.versions.node,
        'os.type': process.platform === 'win32' ? 'windows' : process.platform,
        'os.version': release(),
        'host.arch': process.arch,
      }),
      processors: [new BatchLogRecordProcessor({
        exporter: reportingExporter,
        scheduledDelayMillis: config.exportIntervalMs,
        exportTimeoutMillis: config.exportTimeoutMs + 1000,
        maxQueueSize: EXPORT_QUEUE_LIMIT,
        maxExportBatchSize: EXPORT_BATCH_LIMIT,
      })],
    });
    this.logger = this.provider.getLogger('ai-chat', session.version);
  }

  emit(record: LogRecord): void {
    this.logger.emit({
      timestamp: new Date(record.timestamp),
      severityText: record.severity,
      severityNumber: severityNumbers[record.severity],
      body: record.message,
      eventName: record.event,
      attributes: {
        ...record.attributes,
        'app.log.source': record.source,
        ...(record.error && {
          'exception.type': record.error.name,
          'exception.message': record.error.message,
          'exception.stacktrace': record.error.stack,
        }),
      },
    });
  }

  shutdown(): Promise<void> {
    return this.provider.shutdown();
  }
}
