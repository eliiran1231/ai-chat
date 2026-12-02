import { ipcMain } from 'electron';

import { withIpcErrorHandling } from './ipc-handler.js';
import { getAllLanguages, getLanguage, listLanguages } from './language.service.js';

export function registerLanguageHandlers(): void {
  ipcMain.handle('languages:getAll', withIpcErrorHandling(getAllLanguages));
  ipcMain.handle('languages:list', withIpcErrorHandling(listLanguages));
  ipcMain.handle('languages:get', withIpcErrorHandling((_event, code: string) => getLanguage(code)));
}
