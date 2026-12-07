import { ipcMain } from 'electron';
import { FILE_CHANNELS } from '../shared/files/Constants.js';
import type { DeleteAttachmentRequest as CancelFileRequest } from '../shared/attachments/DeleteAttachmentRequest.js';
import type { ReadAttachmentRequest } from '../shared/attachments/ReadAttachmentRequest.js';
import type { SaveAttachmentRequest } from '../shared/attachments/SaveAttachmentRequest.js';
import { attachmentService } from '../services/attachment.service.js';
import { withIpcErrorHandling } from './ipc-handler.js';

export function registerAttachmentHandlers(): void {
  ipcMain.handle(
    FILE_CHANNELS.save,
    withIpcErrorHandling((_event, request: SaveAttachmentRequest) =>
      attachmentService.saveAttachment(request.chatId, request.attachmentId, request.name, request.bytes),
      'Attachment IPC failed.',
    ),
  );

  ipcMain.handle(
    FILE_CHANNELS.cancel,
    withIpcErrorHandling((_event, request: CancelFileRequest) =>
      attachmentService.cancelAttachment(request.chatId, request.attachmentID),
      'Attachment IPC failed.',
    ),
  );

  ipcMain.handle(
    FILE_CHANNELS.list,
    withIpcErrorHandling((_event, chatId: string) => attachmentService.listAttachments(chatId), 'Attachment IPC failed.'),
  );

  ipcMain.handle(
    FILE_CHANNELS.read,
    withIpcErrorHandling((_event, request: ReadAttachmentRequest) =>
      attachmentService.readAttachment(request.chatId, request.attachmentID, request.offset),
      'Attachment IPC failed.',
    ),
  );
}
