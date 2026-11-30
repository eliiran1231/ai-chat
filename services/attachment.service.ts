import * as path from 'node:path';
import type { ListedChatFile, ReadChatFileChunk } from '../shared/files/ChatFile.js';
import { app } from 'electron';
import { fileExplorerService } from './file-explorer.service.js';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';

export class AttachmentService {
  constructor() {}

  readonly attacmentsFolder = 'attachments';
  readonly root = path.join(app.getPath('userData'));
  private readonly isUUID = (chatId: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chatId);

  private getAttachmentDirectory(chatId: string, attachmentId?: string): string {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    if (attachmentId && !this.isUUID(attachmentId)) throw new Error('Invalid attachmentId.');
    const attachmentDirectoryId = attachmentId ?? randomUUID();
    const attachmentPath = path.join(
      this.root,
      this.attacmentsFolder,
      chatId,
      attachmentDirectoryId,
    );
    return attachmentPath;
  }

  async saveAttachment(chatId: string, name: string, bytes: Uint8Array): Promise<string> {
    const attachmentDirectory = this.getAttachmentDirectory(chatId);
    await fileExplorerService.writeFile(attachmentDirectory, name, bytes);
    return path.join(attachmentDirectory, name);
  }

  async deleteAttachment(chatId: string, attachmentId: string): Promise<void> {
    const attachmentPath = this.getAttachmentDirectory(chatId, attachmentId);
    await fileExplorerService.deleteDirectory(attachmentPath);
  }

  async listAttachments(chatId: string): Promise<ListedChatFile[]> {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    const attachmentPath = path.join(this.root, this.attacmentsFolder, chatId);
    return fileExplorerService.listFiles(attachmentPath);
  }

  async readAttachment(
    chatId: string,
    attachmentID: string,
    offset = 0,
  ): Promise<ReadChatFileChunk> {
    if (typeof chatId !== 'string' || !this.isUUID(chatId)) {
      throw new Error('Invalid chatId.');
    }
    if (typeof attachmentID !== 'string' || !this.isUUID(attachmentID)) {
      throw new Error('Invalid attachmentID.');
    }

    const attachmentPath = this.getAttachmentDirectory(chatId, attachmentID);
    const entries = await readdir(attachmentPath, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile());
    if (files.length !== 1) {
      throw new Error('Expected exactly one file in the attachment directory.');
    }
    const filePath = path.join(attachmentPath, files[0].name);
    return fileExplorerService.readFile(filePath, offset);
  }
}

export const attachmentService = new AttachmentService();
