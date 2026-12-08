import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  createLogEntry,
  describeLogEvent,
  type LogAttributes,
  type LogEvent,
  type LogEntry,
  type LogSeverity,
} from '../shared/logging/log-entry.js';
import { LocalLogWriter } from './local-log-writer.js';
import { loadMonitoringConfig } from './monitoring-config.js';
import type { OtlpLogs } from './otlp-logs.js';

export interface LogSession {
  version: string;
  environment: string;
  sessionId: string;
}

export interface LogRecord extends LogEntry, LogSession {
  timestamp: string;
  source: string;
  message: string;
}

interface LoggerOptions {
  userData: string;
  version: string;
  environment: string;
  configPath: string;
}

export class LoggerService {
  private session?: LogSession;
  private local?: LocalLogWriter;
  private remote?: OtlpLogs;
  private initialization?: Promise<void>;
  private stopping?: Promise<void>;
  private lastExportWarning = -Infinity;

  initialize(options: LoggerOptions): Promise<void> {
    if (this.initialization || this.stopping) return this.initialization ?? Promise.resolve();
    const session: LogSession = {
      version: options.version,
      environment: options.environment,
      sessionId: randomUUID(),
    };
    this.session = session;
    this.local = new LocalLogWriter(join(options.userData, 'logs'));
    this.initialization = this.initializeRemote(options.configPath, session);
    return this.initialization;
  }

  debug(event: LogEvent, context?: LogAttributes): void {
    this.log('DEBUG', event, context);
  }

  info(event: LogEvent, context?: LogAttributes): void {
    this.log('INFO', event, context);
  }

  warn(event: LogEvent, context?: LogAttributes): void {
    this.log('WARN', event, context);
  }

  error(event: LogEvent, error?: unknown, context?: LogAttributes): void {
    this.log('ERROR', event, context, error);
  }

  writeRendererBatch(entries: readonly LogEntry[]): void {
    if (this.stopping) return;
    for (const entry of entries) this.write(entry);
  }

  shutdown(): Promise<void> {
    this.stopping ??= this.stop();
    return this.stopping;
  }

  private log(severity: LogSeverity, event: LogEvent, context?: LogAttributes, error?: unknown): void {
    if (this.stopping) return;
    const entry = createLogEntry(severity, event, context, error);
    if (entry) this.write(entry);
  }

  private write(entry: LogEntry, localOnly = false): void {
    if (!this.session || !this.local) return;
    const [message, source] = describeLogEvent(entry.event);
    const record: LogRecord = {
      ...entry,
      ...this.session,
      timestamp: new Date().toISOString(),
      message,
      source,
    };
    this.local.write(JSON.stringify(record) + '\n');
    if (!localOnly) {
      try {
        this.remote?.emit(record);
      } catch {
        this.reportExportFailure();
      }
    }
  }

  private reportExportFailure(): void {
    if (Date.now() - this.lastExportWarning < 60_000) return;
    this.lastExportWarning = Date.now();
    this.localWarning('logging.export_failed');
  }

  private localWarning(event: LogEvent): void {
    const entry = createLogEntry('WARN', event);
    if (entry) this.write(entry, true);
  }

  private async initializeRemote(configPath: string, session: LogSession): Promise<void> {
    const { remote, invalid } = await loadMonitoringConfig(configPath);
    if (invalid) this.localWarning('logging.invalid_config');
    if (!remote || this.stopping) return;
    try {
      const { OtlpLogs } = await import('./otlp-logs.js');
      if (this.stopping) return;
      this.remote = new OtlpLogs(remote, session, () => this.reportExportFailure());
    } catch {
      this.localWarning('logging.export_init_failed');
    }
  }

  private async stop(): Promise<void> {
    await this.initialization;
    try {
      await this.remote?.shutdown();
    } catch {
      this.localWarning('logging.export_stop_failed');
    }
    await this.local?.flush();
  }
}

export const loggerService = new LoggerService();
