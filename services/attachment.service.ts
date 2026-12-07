import * as path from 'node:path';
import type { ListedFile } from '../shared/files/ListedFile.js';
import type { ReadChatFileChunk } from '../shared/files/ReadChatFileChunk.js';
import { app } from 'electron';
import { fileExplorerService } from './file-explorer.service.js';
import { readdir } from 'node:fs/promises';
import { loggerService } from './logger.service.js';

export type AttachmentWritingJob = {
  controller: AbortController;
  directoryPath: string;
  completion: Promise<void>;
  cleanup?: Promise<void>;
};

export class AttachmentService {
  readonly attachmentsFolder = 'attachments';
  readonly root = path.join(app.getPath('userData'));
  private readonly isUUID = (id: unknown) =>
    typeof id === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
  private readonly writes = new Map<string, AttachmentWritingJob>();
  private readonly chatCleanups = new Map<string, Promise<void>>();

  private getChatAttachmentDirectory(chatId: string): string {
    if (!this.isUUID(chatId)) throw new Error('Invalid chatId.');
    return path.join(this.root, this.attachmentsFolder, chatId);
  }

  private getAttachmentDirectory(chatId: string, attachmentId: string) {
    const chatDirectory = this.getChatAttachmentDirectory(chatId);
    if (!this.isUUID(attachmentId)) throw new Error('Invalid attachmentId.');
    return path.join(chatDirectory, attachmentId);
  }

  private getDirectoryKey(directoryPath: string): string {
    return process.platform === 'win32' ? directoryPath.toLowerCase() : directoryPath;
  }

  private getChatCleanup(attachmentDirectory: string): Promise<void> | undefined {
    return this.chatCleanups.get(this.getDirectoryKey(path.dirname(attachmentDirectory)));
  }

  private cleanupWritingJob(job: AttachmentWritingJob): Promise<void> {
    job.cleanup ??= this.getChatCleanup(job.directoryPath)
      ?? fileExplorerService.deleteDirectory(job.directoryPath).catch((error) => {
        loggerService.error('Attachment cleanup failed.', error, { operation: 'delete' });
      });
    return job.cleanup;
  }

  async saveAttachment(chatId: string, attachmentId: string, name: string, bytes: Uint8Array): Promise<string> {
    const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentId);
    if (this.getChatCleanup(attachmentDirectory)) throw new Error('Chat attachment cleanup in progress.');
    const key = this.getDirectoryKey(attachmentDirectory);
    if (this.writes.has(key)) throw new Error('Attachment write already in progress.');

    const controller = new AbortController();
    const job: AttachmentWritingJob = {
      controller,
      directoryPath: attachmentDirectory,
      completion: fileExplorerService.writeFile(attachmentDirectory, name, bytes, controller.signal),
    };
    this.writes.set(key, job);
    try {
      await job.completion;
      controller.signal.throwIfAborted();
      loggerService.info('Attachment saved.', { operation: 'save', sizeBytes: bytes.byteLength });
      return path.join(attachmentDirectory, name);
    } catch (error) {
      if (!controller.signal.aborted) {
        loggerService.error('Attachment save failed.', error, { operation: 'write' });
      }
      await this.cleanupWritingJob(job);
      throw error;
    } finally {
      this.writes.delete(key);
    }
  }

  async cancelAttachment(chatId: string, attachmentId: string): Promise<void> {
    const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentId);
    loggerService.info('Attachment cancelled.', { operation: 'cancel' });
    const chatCleanup = this.getChatCleanup(attachmentDirectory);
    if (chatCleanup) return chatCleanup;

    const job = this.writes.get(this.getDirectoryKey(attachmentDirectory));
    if (job) {
      job.controller.abort();
      await job.completion.catch(() => {});
      await this.cleanupWritingJob(job);
      return;
    }
    await fileExplorerService.deleteDirectory(attachmentDirectory).catch((error) => {
      loggerService.error('Attachment cleanup failed.', error, { operation: 'cancel' });
    });
  }

  async deleteChatAttachments(chatId: string): Promise<void> {
    const directory = this.getChatAttachmentDirectory(chatId);
    const key = this.getDirectoryKey(directory);
    const existingCleanup = this.chatCleanups.get(key);
    if (existingCleanup) return existingCleanup;

    const jobs = [...this.writes.entries()]
      .filter(([attachmentKey]) => path.dirname(attachmentKey) === key)
      .map(([, job]) => job);
    // Let each write settle and join any cleanup that started before this one.
    const cleanup = Promise.all(jobs.map((job) => job.cleanup ?? job.completion.catch(() => {})))
      .then(() => fileExplorerService.deleteDirectory(directory))
      .catch((error) => loggerService.error('Attachment cleanup failed.', error, { operation: 'delete' }))
      .finally(() => {
        this.chatCleanups.delete(key);
      });
    this.chatCleanups.set(key, cleanup);
    for (const job of jobs) job.controller.abort();

    await cleanup;
  }

  async listAttachments(chatId: string): Promise<ListedFile[]> {
    return fileExplorerService.listFiles(this.getChatAttachmentDirectory(chatId));
  }

  async readAttachment(
    chatId: string,
    attachmentID: string,
    offset = 0,
  ): Promise<ReadChatFileChunk> {
    if (!this.isUUID(chatId)) {
      throw new Error('Invalid chatId.');
    }
    if (!this.isUUID(attachmentID)) {
      throw new Error('Invalid attachmentID.');
    }

    try {
      const attachmentDirectory = this.getAttachmentDirectory(chatId, attachmentID);
      const entries = await readdir(attachmentDirectory, { withFileTypes: true });
      const file = entries.find((entry) => entry.isFile());
      if (!file) throw new Error('Attachment file not found.');
      return await fileExplorerService.readFile(path.join(attachmentDirectory, file.name), offset);
    } catch (error) {
      loggerService.error('File read failed.', error, { operation: 'read' });
      throw error;
    }
  }
}

export const attachmentService = new AttachmentService();
