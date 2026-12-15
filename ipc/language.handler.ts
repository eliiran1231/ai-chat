import { ipcMain } from 'electron';

import { withIpcErrorHandling } from './ipc-handler.js';
import { getAllLanguages, getLanguage, listLanguages } from '../services/language.service.js';

export function registerLanguageHandlers(): void {
  ipcMain.handle('languages:getAll', withIpcErrorHandling(getAllLanguages, 'ipc.failed'));
  ipcMain.handle('languages:list', withIpcErrorHandling(listLanguages, 'ipc.failed'));
  ipcMain.handle('languages:get', withIpcErrorHandling((_event, code: string) => getLanguage(code), 'ipc.failed'));
}
