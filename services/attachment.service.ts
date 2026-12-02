import * as path from 'node:path';
import type { ListedFile } from '../shared/files/ListedFile.js';
import type { ReadChatFileChunk } from '../shared/files/ReadChatFileChunk.js';
import { app } from 'electron';
import { fileExplorerService } from './file-explorer.service.js';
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
  private writes: Record<string, Record<string, AttachmentWritingJob>> = {};

  private getAttachmentDirectory(chatId: string, attachmentId: string) {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    if (attachmentId && !this.isUUID(attachmentId)) throw new Error('Invalid attachmentId.');
    const attachmentDirectory = path.join(
      this.root,
      this.attachmentsFolder,
      chatId,
      attachmentId,
    );
    return attachmentDirectory;
  }

  private getCurrentAttachmentWrite = (chatId: string, AttachmentId: string) => this.writes[chatId]?.[AttachmentId];

  private setCurrentAttachmentWrite(
    chatId: string,
    attachmentId: string,
    write: Promise<void>,
    controller: AbortController
  ) {
    this.writes[chatId] ??= {};
    this.writes[chatId][attachmentId] = {
      controller,
      directoryPath: this.getAttachmentDirectory(chatId, attachmentId),
      completion: write
    };
  }

  private releaseCurrentAttachmentWrite(chatId: string, AttachmentId: string) {
    delete this.writes[chatId][AttachmentId];
  }

  async saveAttachment(chatId: string, attachmentId: string, name: string, bytes: Uint8Array): Promise<string> {
    const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentId);
    const controller = new AbortController();
    const completion = fileExplorerService.writeFile(
      attachmentDirectory,
      name,
      bytes,
      controller.signal,
    );
    this.setCurrentAttachmentWrite(chatId, attachmentId, completion, controller);
    const attachmentWrite = this.getCurrentAttachmentWrite(chatId, attachmentId);
    try {
      if (!attachmentWrite.controller.signal.aborted) 
        await attachmentWrite.completion;
      return path.join(attachmentDirectory, name);
    } catch (e) {
      await fileExplorerService.deleteDirectory(attachmentDirectory).catch(console.error);
      throw e;
    } finally {
      this.releaseCurrentAttachmentWrite(chatId, attachmentId);
    }
  }

  async cancelAttachment(chatId: string, attachmentId: string): Promise<void> {
    const attachmentWrite = this.getCurrentAttachmentWrite(chatId, attachmentId);
    if (attachmentWrite) {
      attachmentWrite.controller.abort();
      await attachmentWrite.completion?.catch(() => {});
      await fileExplorerService.deleteDirectory(attachmentWrite.directoryPath).catch(console.error);
      return;
    }
    const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentId);
    await fileExplorerService.deleteDirectory(attachmentDirectory).catch(console.error);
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

    const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentID);
    const entries = await readdir(attachmentDirectory, { withFileTypes: true });
    const file = entries.find((entry) => entry.isFile());
    if (!file) throw new Error('Attachment file not found.');
    const filePath = path.join(attachmentDirectory, file.name);
    return fileExplorerService.readFile(filePath, offset);
  }
}

export const attachmentService = new AttachmentService();
