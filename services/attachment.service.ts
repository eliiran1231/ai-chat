import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import type {
  ListedChatFile,
} from '../shared/files/ChatFile.js';
import { app } from 'electron';
import { fileExplorerService } from './file-explorer.service.js';
import { randomUUID } from 'node:crypto';

export class AttachmentService {
  constructor() {}

  readonly attacmentsFolder = 'attachments';
  readonly root = path.join(app.getPath('userData'));
  private readonly isUUID = (chatId: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chatId);

  private getAttachmentDirectory(chatId: string): string {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    const attachmentDirectoryId = randomUUID();
    const attachmentPath = path.join(
      this.root,
      this.attacmentsFolder,
      chatId,
      attachmentDirectoryId,
    );
    return attachmentPath;
  }

  async saveAttachment(chatId: string, name: string, bytes: Uint8Array): Promise<string> {
    const attachmentPath = this.getAttachmentDirectory(chatId);
    await fileExplorerService.saveFile(attachmentPath, name, bytes);
    return attachmentPath;
  }

  async deleteAttachment(chatId: string, attachmentId: string): Promise<void> {
    const attachmentPath = this.getAttachmentDirectory(chatId);
    await rm(attachmentPath, { recursive: true, force: true });
  }

  async listAttachments(chatId: string): Promise<ListedChatFile[]> {
    return fileExplorerService.listFiles(this.getAttachmentDirectory(chatId));
  }
}

export const attachmentService = new AttachmentService();

