import type { LogEntry } from '../../shared/logging/log-entry.js';
import type { LogSession } from './LogSession.js';

export interface LogRecord extends LogEntry, LogSession {
  timestamp: string;
  source: string;
  message: string;
}
