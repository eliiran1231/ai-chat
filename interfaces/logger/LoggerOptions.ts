import type { RemoteLoggingConfig } from '../../services/otlp-logs.js';

export interface LoggerOptions {
  userData: string;
  version: string;
  environment: string;
  remote?: RemoteLoggingConfig;
}
