import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  createLogEntry,
  describeLogEvent,
  type LogAttributes,
  type LogEntry,
  type LogMessage,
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

const CONFIG_POLL_INTERVAL_MS = 2000;

export class LoggerService {
  private session?: LogSession;
  private local?: LocalLogWriter;
  private remote?: OtlpLogs;
  private remoteConfigKey?: string;
  private configPath?: string;
  private polling?: ReturnType<typeof setInterval>;
  private reloading?: Promise<void>;
  private stopping?: Promise<void>;
  private invalidConfigReported = false;
  private lastExportWarning = -Infinity;

  initialize(options: LoggerOptions): Promise<void> {
    if (this.session || this.stopping) return this.reloading ?? Promise.resolve();
    this.session = {
      version: options.version,
      environment: options.environment,
      sessionId: randomUUID(),
    };
    this.local = new LocalLogWriter(join(options.userData, 'logs'));
    this.configPath = options.configPath;
    this.polling = setInterval(() => void this.reloadMonitoringConfig(), CONFIG_POLL_INTERVAL_MS);
    this.polling.unref();
    return this.reloadMonitoringConfig();
  }

  debug(message: LogMessage, context?: LogAttributes): void {
    this.log('DEBUG', message, context);
  }

  info(message: LogMessage, context?: LogAttributes): void {
    this.log('INFO', message, context);
  }

  warn(message: LogMessage, context?: LogAttributes): void {
    this.log('WARN', message, context);
  }

  error(message: LogMessage, error?: unknown, context?: LogAttributes): void {
    this.log('ERROR', message, context, error);
  }

  writeRendererBatch(entries: readonly LogEntry[]): void {
    if (this.stopping) return;
    for (const entry of entries) this.write(entry);
  }

  reloadMonitoringConfig(): Promise<void> {
    if (this.stopping || !this.configPath || !this.session) return Promise.resolve();
    this.reloading ??= this.applyMonitoringConfig(this.configPath, this.session).finally(() => {
      this.reloading = undefined;
    });
    return this.reloading;
  }

  shutdown(): Promise<void> {
    this.stopping ??= this.stop();
    return this.stopping;
  }

  private log(severity: LogSeverity, message: LogMessage, context?: LogAttributes, error?: unknown): void {
    if (this.stopping) return;
    const entry = createLogEntry(severity, message, context, error);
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
    this.localWarning('OTLP log export failed.');
  }

  private localWarning(message: LogMessage): void {
    const entry = createLogEntry('WARN', message);
    if (entry) this.write(entry, true);
  }

  private async applyMonitoringConfig(configPath: string, session: LogSession): Promise<void> {
    const { remote, invalid } = await loadMonitoringConfig(configPath);
    if (this.stopping) return;
    if (invalid && !this.invalidConfigReported) {
      this.localWarning('Monitoring configuration is missing or invalid. Remote logging is disabled.');
    }
    this.invalidConfigReported = Boolean(invalid);

    const key = remote ? JSON.stringify(remote) : undefined;
    if (key === this.remoteConfigKey) return;
    this.remoteConfigKey = key;
    await this.stopRemote();
    if (!remote || this.stopping) return;
    try {
      const { OtlpLogs } = await import('./otlp-logs.js');
      if (this.stopping) return;
      this.remote = new OtlpLogs(remote, session, () => this.reportExportFailure());
    } catch {
      this.localWarning('Could not initialize remote logging.');
    }
  }

  private async stopRemote(): Promise<void> {
    const remote = this.remote;
    this.remote = undefined;
    try {
      await remote?.shutdown();
    } catch {
      this.localWarning('Could not shut down remote logging cleanly.');
    }
  }

  private async stop(): Promise<void> {
    clearInterval(this.polling);
    await this.reloading;
    await this.stopRemote();
    await this.local?.flush();
  }
}

export const loggerService = new LoggerService();
