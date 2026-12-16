import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { FILE_CHANNELS } from '../shared/files/Constants.js';
import type { DeleteAttachmentRequest as CancelFileRequest } from '../shared/attachments/DeleteAttachmentRequest.js';
import type { ReadAttachmentRequest } from '../shared/attachments/ReadAttachmentRequest.js';
import type { SaveAttachmentRequest } from '../shared/attachments/SaveAttachmentRequest.js';
import { attachmentService } from '../services/attachment.service.js';
import { withIpcErrorHandling } from './ipc-handler.js';

export function registerAttachmentHandlers(): void {
  ipcMain.handle(
    FILE_CHANNELS.save,
    withIpcErrorHandling((event, request: SaveAttachmentRequest) =>
      attachmentService.saveAttachment(request.chatId, request.attachmentId, request.name, request.bytes),
    ),
  );

  ipcMain.handle(
    FILE_CHANNELS.cancel,
    withIpcErrorHandling((event, request: CancelFileRequest) =>
      attachmentService.cancelAttachment(request.chatId, request.attachmentID),
    ),
  );

  ipcMain.handle(
    FILE_CHANNELS.list,
    withIpcErrorHandling((event, chatId: string) => attachmentService.listAttachments(chatId)),
  );

  ipcMain.handle(
    FILE_CHANNELS.read,
    withIpcErrorHandling((event, request: ReadAttachmentRequest) =>
      attachmentService.readAttachment(request.chatId, request.attachmentID, request.offset),
    ),
  );

  ipcMain.handle(
    FILE_CHANNELS.filesMetaData,
    withIpcErrorHandling((event, request: ReadAttachmentRequest) =>
      attachmentService.getFileMetaData(request.chatId, request.attachmentID),
    ),
  );
}
