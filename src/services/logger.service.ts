import { ErrorHandler, inject, Injectable, NgZone } from '@angular/core';
import {
  createLogEntry,
  LOG_BATCH_CHANNEL,
  LOG_BATCH_LIMIT,
  type LogAttributes,
  type LogEntry,
  type LogMessage,
  type LogSeverity,
} from '../../shared/logging/log-entry';
import { ElectronService } from './electron.service';

const QUEUE_LIMIT = 256;
const FLUSH_DELAY_MS = 200;

@Injectable({ providedIn: 'root' })
export class LoggerService {
  private readonly electron = inject(ElectronService);
  private readonly zone = inject(NgZone);
  private readonly pending: LogEntry[] = [];
  private scheduled?: ReturnType<typeof setTimeout>;
  private sending = false;

  debug(message: LogMessage, context?: LogAttributes): void {
    this.enqueue('DEBUG', message, context);
  }

  info(message: LogMessage, context?: LogAttributes): void {
    this.enqueue('INFO', message, context);
  }

  warn(message: LogMessage, context?: LogAttributes): void {
    this.enqueue('WARN', message, context);
  }

  error(message: LogMessage, error?: unknown, context?: LogAttributes): void {
    this.enqueue('ERROR', message, context, error);
  }

  private enqueue(severity: LogSeverity, message: LogMessage, context?: LogAttributes, error?: unknown): void {
    if (this.pending.length >= QUEUE_LIMIT || !this.electron.isElectronAvailable?.()) return;
    const entry = createLogEntry(severity, message, context, error);
    if (!entry) return;
    this.pending.push(entry);
    this.schedule();
  }

  private schedule(): void {
    if (this.sending || !this.pending.length) return;
    if (this.pending.length >= LOG_BATCH_LIMIT) {
      clearTimeout(this.scheduled);
      this.scheduled = undefined;
      this.zone.runOutsideAngular(() => void this.flush());
    } else if (this.scheduled === undefined) {
      this.zone.runOutsideAngular(() => {
        this.scheduled = setTimeout(() => {
          this.scheduled = undefined;
          void this.flush();
        }, FLUSH_DELAY_MS);
      });
    }
  }

  private async flush(): Promise<void> {
    this.sending = true;
    const batch = this.pending.splice(0, LOG_BATCH_LIMIT);
    try {
      await this.electron.invoke<void>(LOG_BATCH_CHANNEL, batch);
    } catch {
      // A failed bridge must not affect application behavior or generate another log.
    } finally {
      this.sending = false;
      this.schedule();
    }
  }
}

@Injectable()
export class LoggingErrorHandler implements ErrorHandler {
  private readonly logger = inject(LoggerService);

  handleError(error: unknown): void {
    this.logger.error('Unhandled Angular application error.', error);
  }
}
