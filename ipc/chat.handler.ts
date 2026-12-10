import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import {
  chatService,
  type ChatPayload,
  type CommitChatPayload,
} from '../services/chat.service.js';
import { withIpcErrorHandling } from './ipc-handler.js';

type Uuid = string;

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
