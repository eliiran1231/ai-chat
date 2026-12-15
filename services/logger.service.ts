import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LoggerOptions } from '../interfaces/logger/LoggerOptions.js';
import type { LogRecord } from '../interfaces/logger/LogRecord.js';
import type { LogSession } from '../interfaces/logger/LogSession.js';
import {
  createLogEntry,
  describeLogEvent,
  type LogAttributes,
  type LogEvent,
  type LogEntry,
  type LogSeverity,
} from '../shared/logging/log-entry.js';
import { LocalLogWriter } from './local-log-writer.js';
import type { OtlpLogs, RemoteLoggingConfig } from './otlp-logs.js';

async function installationId(userData: string): Promise<string | undefined> {
  const file = join(userData, 'telemetry-installation-id');
  try {
    await mkdir(userData, { recursive: true });
    const id = randomUUID();
    try {
      await writeFile(file, id, { flag: 'wx', mode: 0o600 });
      return id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }

    // Only export a UUID we could have generated, never arbitrary file contents.
    const stored = await readFile(file, 'utf8');
    if (/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(stored)) {
      return stored;
    }
  } catch {
    // Keep exporting without an ID if persistence is unavailable.
  }
  return undefined;
}

export class LoggerService {
  private session?: LogSession;
  private local?: LocalLogWriter;
  private remote?: OtlpLogs;
  private initialization?: Promise<void>;
  private stopping?: Promise<void>;
  private lastExportWarning = -Infinity;

  initialize(options: LoggerOptions): Promise<void> {
    if (this.session || this.stopping) return this.initialization ?? Promise.resolve();
    const session: LogSession = {
      version: options.version,
      environment: options.environment,
      sessionId: randomUUID(),
    };
    this.session = session;
    this.local = new LocalLogWriter(join(options.userData, 'logs'));
    if (options.remote) this.initialization = this.initializeRemote(options.remote, session, options.userData);
    return this.initialization ?? Promise.resolve();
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

  private async initializeRemote(remote: RemoteLoggingConfig, session: LogSession, userData: string): Promise<void> {
    try {
      const { OtlpLogs } = await import('./otlp-logs.js');
      const id = await installationId(userData);
      if (this.stopping) return;
      this.remote = new OtlpLogs(remote, { ...session, installationId: id }, () => this.reportExportFailure());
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
