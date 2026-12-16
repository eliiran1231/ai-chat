import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { release } from 'node:os';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider, type LogRecordExporter, type ReadableLogRecord } from '@opentelemetry/sdk-logs';
import type { LogRecord } from '../interfaces/logger/LogRecord.js';
import type { LogSession } from '../interfaces/logger/LogSession.js';

export interface RemoteLoggingConfig {
  endpoint: string;
  exportIntervalMs?: number;
  exportTimeoutMs?: number;
}

const severityNumbers = { DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17 } as const;
export const EXPORT_QUEUE_LIMIT = 256;
export const EXPORT_BATCH_LIMIT = 128;

function checkTransportSettings(): void {
  // The SDK merges ambient headers by default, which could forward credentials.
  const unsupportedSettings = [
    'OTEL_EXPORTER_OTLP_HEADERS',
    'OTEL_EXPORTER_OTLP_LOGS_HEADERS',
    'OTEL_EXPORTER_OTLP_COMPRESSION',
    'OTEL_EXPORTER_OTLP_LOGS_COMPRESSION',
  ];
  if (unsupportedSettings.some((key) => process.env[key])) {
    throw new Error('Ambient OTLP transport settings are unsupported.');
  }
}

function logsEndpoint(endpoint: string): URL {
  checkTransportSettings();
  const url = new URL(endpoint);
  const hasCredentials = url.username || url.password;
  const hasQueryOrFragment = url.href.includes('?') || url.href.includes('#');
  if (!/^https?:\/\//i.test(endpoint) || hasCredentials || hasQueryOrFragment) {
    throw new Error('Invalid OTLP HTTP endpoint.');
  }

  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path.endsWith('/v1/logs') ? path : path + '/v1/logs';
  return url;
}

function createExporter(url: URL, timeoutMs: number, onFailure: () => void): LogRecordExporter {
  let active = Promise.resolve();

  async function sendBatch(records: ReadableLogRecord[]): Promise<boolean> {
    // The SDK caches the agent, so scope both to this batch and its retries.
    checkTransportSettings();
    const agent = url.protocol === 'https:'
      ? new HttpsAgent({ keepAlive: false, rejectUnauthorized: true })
      : new HttpAgent({ keepAlive: false });
    const exporter = new OTLPLogExporter({
      url: url.href,
      timeoutMillis: timeoutMs,
      concurrencyLimit: 1,
      httpAgentOptions: async () => agent,
    });

    // The SDK's inactivity timeout alone allows a slow response to run indefinitely.
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      agent.destroy();
    }, timeoutMs);
    try {
      return await new Promise<boolean>((resolve) => {
        exporter.export(records, (result) => resolve(result.code === 0 && !expired));
      });
    } finally {
      clearTimeout(deadline);
      if (!expired) agent.destroy();
      await exporter.shutdown();
    }
  }

  return {
    export(records, done) {
      active = sendBatch(records).catch(() => false).then((success) => {
        if (success) {
          done({ code: 0 });
          return;
        }

        // Exporter errors may contain an untrusted response body.
        onFailure();
        done({ code: 1, error: new Error('OTLP log export failed.') });
      });
    },

    forceFlush: () => active,
    shutdown: () => active,
  };
}

function createProcessor(
  { endpoint, exportIntervalMs = 2_000, exportTimeoutMs = 3_000 }: RemoteLoggingConfig,
  onFailure: () => void,
): BatchLogRecordProcessor {
  const url = logsEndpoint(endpoint);
  const validInterval = Number.isInteger(exportIntervalMs) && exportIntervalMs >= 100 && exportIntervalMs <= 60_000;
  const validTimeout = Number.isInteger(exportTimeoutMs) && exportTimeoutMs >= 100 && exportTimeoutMs <= 5_000;
  if (!validInterval || !validTimeout) {
    throw new Error('Invalid OTLP export interval or timeout.');
  }

  return new BatchLogRecordProcessor({
    exporter: createExporter(url, exportTimeoutMs, onFailure),
    scheduledDelayMillis: exportIntervalMs,
    exportTimeoutMillis: exportTimeoutMs + 1_000,
    maxQueueSize: EXPORT_QUEUE_LIMIT,
    maxExportBatchSize: EXPORT_BATCH_LIMIT,
  });
}

type ExportSession = LogSession & { installationId?: string };

function createResource(session: ExportSession) {
  return resourceFromAttributes({
    'service.name': 'ai-chat',
    'service.version': session.version,
    'deployment.environment': session.environment,
    'deployment.environment.name': session.environment,
    'session.id': session.sessionId,
    ...(session.installationId && { 'app.installation.id': session.installationId }),
    'process.runtime.name': 'Electron',
    'process.runtime.version': process.versions['electron'] ?? process.versions.node,
    'os.type': process.platform === 'win32' ? 'windows' : process.platform,
    'os.version': release(),
    'host.arch': process.arch,
  });
}

export class OtlpLogs {
  private readonly provider: LoggerProvider;
  private readonly logger: ReturnType<LoggerProvider['getLogger']>;

  constructor(config: RemoteLoggingConfig, session: ExportSession, onFailure: () => void) {
    this.provider = new LoggerProvider({
      resource: createResource(session),
      processors: [createProcessor(config, onFailure)],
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
