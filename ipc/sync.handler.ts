import { ipcMain, webContents } from 'electron';
import { dbService } from '../services/db.service.js';
import { SYNC_CHANNELS } from '../shared/ipc/sync-channels.js';
import { withIpcErrorHandling } from './ipc-handler.js';

export function registerSyncHandlers(): void {
  ipcMain.handle(
    SYNC_CHANNELS.getStatus,
    withIpcErrorHandling(() => dbService.getSyncState(), 'Sync IPC failed.'),
  );
  dbService.subscribeToSyncState((state) => {
    for (const contents of webContents.getAllWebContents()) {
      contents.send(SYNC_CHANNELS.statusChanged, state);
    }
  });
}
