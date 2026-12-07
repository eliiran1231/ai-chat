import { ipcMain } from 'electron';
import { isRendererLogBatch, LOG_BATCH_CHANNEL } from '../shared/logging/log-entry.js';
import { loggerService } from '../services/logger.service.js';
import { withIpcErrorHandling } from './ipc-handler.js';

export function registerLoggerHandlers(): void {
  ipcMain.handle(
    LOG_BATCH_CHANNEL,
    withIpcErrorHandling((_event, ...args: unknown[]) => {
      const [batch] = args;
      if (args.length !== 1 || !isRendererLogBatch(batch)) throw new Error('Invalid logging batch.');
      loggerService.writeRendererBatch(batch);
    }, null),
  );
}
