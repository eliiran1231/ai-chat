import * as path from 'node:path';
import { CURRENT_WRITING_SYMBOL } from '../shared/files/Constants.js';
import type { ListedFile } from '../shared/files/ListedFile.js';
import type { ReadChatFileChunk } from '../shared/files/ReadChatFileChunk.js';
import { app } from 'electron';
import { fileExplorerService } from './file-explorer.service.js';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';

export type AttachmentWritingJob = {
  controller: AbortController;
  directoryPath: string;
  completion?: Promise<void>;
};

export class AttachmentService {
  readonly attachmentsFolder = 'attachments';
  readonly root = path.join(app.getPath('userData'));
  private readonly isUUID = (chatId: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(chatId);
  private writes: Record<string, AttachmentWritingJob> = {};

  private getAttachmentDirectory(chatId: string, attachmentId?: string): string {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    if (attachmentId && !this.isUUID(attachmentId)) throw new Error('Invalid attachmentId.');
    const attachmentDirectoryId = attachmentId ?? randomUUID();
    const attachmentPath = path.join(
      this.root,
      this.attachmentsFolder,
      chatId,
      attachmentDirectoryId,
    );
    return attachmentPath;
  }

  private getCurrentAttachmentWrite = (chatId: string) => this.writes[chatId];

  private setCurrentAttachmentWrite(chatId: string, attachmentDirectory: string) {
    this.writes[chatId] = {
      controller: new AbortController(),
      directoryPath: attachmentDirectory,
    };
  }

  private releaseCurrentAttachmentWrite(chatId: string, writeJob: AttachmentWritingJob) {
    if (this.writes[chatId] !== writeJob) {
      throw new Error('Attempted to release a write job that is not the current write job.');
    }
    delete this.writes[chatId];
  }

  async saveAttachment(chatId: string, name: string, bytes: Uint8Array): Promise<string> {
    const attachmentDirectory = this.getAttachmentDirectory(chatId);
    this.setCurrentAttachmentWrite(chatId, attachmentDirectory);
    const attachmentWrite = this.getCurrentAttachmentWrite(chatId);
    try {
      attachmentWrite.completion = fileExplorerService.writeFile(
        attachmentDirectory,
        name,
        bytes,
        attachmentWrite.controller.signal,
      );
      if (!attachmentWrite.controller.signal.aborted) await attachmentWrite.completion;
      return path.join(attachmentDirectory, name);
    } catch (e) {
      await fileExplorerService.deleteDirectory(attachmentDirectory).catch(console.error);
      throw e;
    } finally {
      this.releaseCurrentAttachmentWrite(chatId, attachmentWrite);
    }
  }

  async cancelAttachment(chatId: string, attachmentId: string): Promise<void> {
    if (attachmentId === CURRENT_WRITING_SYMBOL) {
      const attachmentWrite = this.getCurrentAttachmentWrite(chatId);
      if (!attachmentWrite) return;
      attachmentWrite.controller.abort();
      await attachmentWrite.completion?.catch(() => {});
      await fileExplorerService.deleteDirectory(attachmentWrite.directoryPath).catch(console.error);
      return;
    }

    const attachmentPath = this.getAttachmentDirectory(chatId, attachmentId);
    await fileExplorerService.deleteDirectory(attachmentPath).catch(console.error);
  }

  async listAttachments(chatId: string): Promise<ListedFile[]> {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    const attachmentPath = path.join(this.root, this.attachmentsFolder, chatId);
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
