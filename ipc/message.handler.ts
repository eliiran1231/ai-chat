import { ipcMain } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import type { CommitMessagePayload } from '../interfaces/messages/CommitMessagePayload.js';
import type { MessagePayload } from '../interfaces/messages/MessagePayload.js';
import { messageService } from '../services/message.service.js';
import { withIpcErrorHandling } from './ipc-handler.js';
import type { Uuid } from '../shared/Uuid.js';
import { loggerService } from '../services/logger.service.js';

type GetChatMessagesRequest = {
  chatId: Uuid;
  offset: number;
  limit: number;
};

export function registerMessageHandlers(): void {
  ipcMain.handle(
    'db:getChatMessages',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, request: GetChatMessagesRequest) =>
      messageService.getChatMessages(request.chatId, request.offset, request.limit),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:createMessage',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, message: MessagePayload) => {
      try {
        return await messageService.createMessage(message);
      } catch (error) {
        loggerService.error('message.save_failed', error, { operation: 'send' });
        return null;
      }
    }, null),
  );
  ipcMain.handle(
    'db:commitMessage',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, message: CommitMessagePayload) =>
      messageService.commitMessage(message),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:deleteMessage',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, messageId: Uuid) =>
      messageService.deleteMessage(messageId),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:deleteBatch',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, messageIds: Uuid[]) =>
      messageService.deleteBatch(messageIds),
      'ipc.failed',
    ),
  );
  ipcMain.handle(
    'db:editBatch',
    withIpcErrorHandling(async (_event: IpcMainInvokeEvent, messages: CommitMessagePayload[]) =>
      messageService.editBatch(messages),
      'ipc.failed',
    ),
  );
}
