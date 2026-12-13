import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import type { ChatPayload } from '../interfaces/chat/ChatPayload.js';
import type { CommitChatPayload } from '../interfaces/chat/CommitChatPayload.js';
import { chatService } from '../services/chat.service.js';
import type { Uuid } from '../shared/Uuid.js';
import { withIpcErrorHandling } from './ipc-handler.js';

export function registerChatHandlers(): void {
  ipcMain.handle(
    'db:getChats',
    withIpcErrorHandling(async () => chatService.getChats(), 'ipc.failed'),
  );
  ipcMain.handle(
    'db:createChat',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, chat: ChatPayload) =>
      chatService.createChat(chat),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:commitChat',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, chat: CommitChatPayload) =>
      chatService.commitChat(chat),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:deleteChat',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, chatId: Uuid) =>
      chatService.deleteChat(chatId),
      'ipc.failed',
    ),
  );
}
