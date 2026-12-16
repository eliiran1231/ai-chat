import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ app: { getPath: vi.fn().mockReturnValue('test-user-data') } }));
vi.mock('electron', () => electron);
// Exercise TypeScript sources even when a previous Electron build left adjacent .js files.
vi.mock('../../services/file-explorer.service.js', () =>
  import('../../services/file-explorer.service.ts'),
);

import { AttachmentService } from '../../services/attachment.service.ts';
import { fileExplorerService } from '../../services/file-explorer.service.ts';
import { loggerService } from '../../services/logger.service.js';
import { rendererEntryUrl, setTrustedIpcSender, withIpcErrorHandling } from '../../ipc/ipc-handler.ts';
import type { IpcMainInvokeEvent } from 'electron';

describe('attachment files', () => {
  let root: string;
  let service: AttachmentService;
  let chatId: string;
  let attachmentID: string;
  let directory: string;

  beforeEach(async () => {
    const temporaryBase = path.resolve('tmp');
    await mkdir(temporaryBase, { recursive: true });
    root = await mkdtemp(path.join(temporaryBase, 'attachment-read-'));
    electron.app.getPath.mockReturnValue(root);
    service = new AttachmentService();
    chatId = randomUUID();
    attachmentID = randomUUID();
    directory = path.join(root, 'attachments', chatId, attachmentID);
    await mkdir(directory, { recursive: true });
  });

  afterEach(async () => {
    setTrustedIpcSender(null);
    vi.restoreAllMocks();
    const temporaryBase = path.resolve('tmp');
    if (path.dirname(root) !== temporaryBase || !path.basename(root).startsWith('attachment-read-')) {
      throw new Error('Refusing cleanup outside the test directory.');
    }
    await rm(root, { recursive: true, force: true });
  });

  it.each([
    { name: 'report.pdf', type: 'application/pdf', bytes: new Uint8Array([0, 255, 128]) },
    { name: 'empty.unknown-extension', type: 'application/octet-stream', bytes: new Uint8Array() },
  ])('returns the stored file metadata for $name', async ({ name, type, bytes }) => {
    const filePath = path.join(directory, name);
    await mkdir(path.join(directory, 'archive'));
    await writeFile(filePath, bytes);
    // Make modification time distinct from the file's creation time.
    await utimes(filePath, 1, 1);
    const { birthtimeMs } = await stat(filePath);

    await expect(service.getFileMetaData(chatId, attachmentID)).resolves.toEqual({
      filePath,
      name,
      type,
      size: bytes.byteLength,
      createdAt: new Date(birthtimeMs).toISOString(),
    });
  });

  it('rejects metadata requests with invalid chat or attachment IDs', async () => {
    await expect(service.getFileMetaData('../outside', attachmentID)).rejects.toThrow(
      'Invalid chatId',
    );
    await expect(service.getFileMetaData(chatId, '../outside')).rejects.toThrow(
      'Invalid attachmentId',
    );
  });

  it('rejects metadata requests for a missing directory or one with no regular file', async () => {
    await expect(service.getFileMetaData(chatId, randomUUID())).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await mkdir(path.join(directory, 'nested'));
    await expect(service.getFileMetaData(chatId, attachmentID)).rejects.toThrow('no file');
  });

  it.each([0, 64 * 1024, 2 * 64 * 1024 + 17])(
    'reconstructs a %i-byte file with bounded chunks and EOF',
    async (length) => {
      const original = Uint8Array.from({ length }, (_, index) => index % 256);
      await writeFile(path.join(directory, 'binary.dat'), original);
      const chunks: Uint8Array[] = [];
      let offset = 0;
      for (let reads = 0; reads < 10; reads++) {
        const chunk = await service.readAttachment(chatId, attachmentID, offset);
        expect(chunk.bytes.byteLength).toBeLessThanOrEqual(64 * 1024);
        if (chunk.done) break;
        chunks.push(chunk.bytes);
        offset += chunk.bytes.byteLength;
      }
      expect(Buffer.concat(chunks)).toEqual(Buffer.from(original));
      expect(await service.readAttachment(chatId, attachmentID, offset)).toEqual({
        bytes: new Uint8Array(),
        done: true,
      });
    },
  );

  it('rejects invalid IDs and byte offsets', async () => {
    await expect(service.readAttachment('../outside', attachmentID)).rejects.toThrow('Invalid chatId');
    await expect(service.readAttachment(chatId, '../outside')).rejects.toThrow('Invalid attachmentID');
    await writeFile(path.join(directory, 'file.txt'), 'content');
    for (const offset of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(service.readAttachment(chatId, attachmentID, offset)).rejects.toThrow('Invalid file offset');
    }
  });

  it('reports missing directories and directories without a file', async () => {
    await expect(service.readAttachment(chatId, randomUUID())).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(service.readAttachment(chatId, attachmentID)).rejects.toThrow('Attachment file not found.');
  });

  it('reads a file when the attachment directory contains multiple files', async () => {
    await writeFile(path.join(directory, 'one.txt'), 'one');
    await writeFile(path.join(directory, 'two.txt'), 'two');
    const chunk = await service.readAttachment(chatId, attachmentID);
    expect(['one', 'two']).toContain(Buffer.from(chunk.bytes).toString('utf8'));
  });

  it('removes a saved attachment after its write has finished', async () => {
    const savedId = randomUUID();
    const filePath = await service.saveAttachment(chatId, savedId, 'file.txt', new Uint8Array([1]));
    expect(path.basename(path.dirname(filePath))).toBe(savedId);

    await service.cancelAttachment(chatId, savedId);

    await expect(service.readAttachment(chatId, savedId)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects an empty attachment ID without removing the chat attachments', async () => {
    const filePath = path.join(directory, 'file.txt');
    await writeFile(filePath, 'keep me');

    await expect(service.cancelAttachment(chatId, '')).rejects.toThrow('Invalid attachmentId.');
    await expect(readFile(filePath, 'utf8')).resolves.toBe('keep me');
  });

  it('aborts the chat’s active write and removes its entire attachment directory once', async () => {
    const chatDirectory = path.dirname(directory);
    const otherChatFile = await service.saveAttachment(
      randomUUID(), randomUUID(), 'other.txt', Buffer.from('keep me'),
    );
    const write = Promise.withResolvers<void>();
    const writeFileMock = vi.spyOn(fileExplorerService, 'writeFile').mockReturnValue(write.promise);
    const cleanup = vi.spyOn(fileExplorerService, 'deleteDirectory');

    const save = service.saveAttachment(chatId, attachmentID, 'file.txt', new Uint8Array([1]));
    const saveRejected = expect(save).rejects.toMatchObject({ name: 'AbortError' });
    const deleteChat = service.deleteChatAttachments(chatId);
    try {
      expect(writeFileMock.mock.calls[0][3].aborted).toBe(true);
      expect(cleanup).not.toHaveBeenCalled();
    } finally {
      write.resolve();
      await Promise.all([saveRejected, deleteChat]);
    }

    expect(cleanup).toHaveBeenCalledExactlyOnceWith(chatDirectory);
    await expect(access(chatDirectory)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(otherChatFile, 'utf8')).resolves.toBe('keep me');
  });

  it('aborts a pending write and shares one cleanup with all cancellation callers', async () => {
    const writeError = new Error('Write aborted');
    const partialFile = path.join(directory, 'file.txt');
    await writeFile(partialFile, 'partial');
    const write = vi.spyOn(fileExplorerService, 'writeFile').mockImplementation(
      (_directory, _name, _bytes, signal) => new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(writeError), { once: true });
      }),
    );
    const allowCleanup = Promise.withResolvers<void>();
    const deleteDirectory = fileExplorerService.deleteDirectory.bind(fileExplorerService);
    const cleanup = vi.spyOn(fileExplorerService, 'deleteDirectory').mockImplementation(
      async (target) => {
        await allowCleanup.promise;
        await deleteDirectory(target);
      },
    );

    const save = service.saveAttachment(chatId, attachmentID, 'file.txt', new Uint8Array([1]));
    const saveRejected = expect(save).rejects.toBe(writeError);
    const canceled = vi.fn();
    const firstCancel = service.cancelAttachment(chatId, attachmentID).then(canceled);
    const secondCancel = service.cancelAttachment(chatId, attachmentID).then(canceled);
    try {
      expect(write.mock.calls[0][3].aborted).toBe(true);
      await vi.waitFor(() => expect(cleanup).toHaveBeenCalled());
      expect(canceled).not.toHaveBeenCalled();
      await expect(readFile(partialFile, 'utf8')).resolves.toBe('partial');
    } finally {
      allowCleanup.resolve();
      await Promise.all([saveRejected, firstCancel, secondCancel]);
    }

    expect(cleanup).toHaveBeenCalledExactlyOnceWith(directory);
    await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes a partial write after a failure even without cancellation', async () => {
    const writeError = new Error('Write failed');
    vi.spyOn(fileExplorerService, 'writeFile').mockImplementation(async (target, name) => {
      await writeFile(path.join(target, name), 'partial');
      throw writeError;
    });

    await expect(service.saveAttachment(chatId, attachmentID, 'file.txt', new Uint8Array([1])))
      .rejects.toBe(writeError);
    await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves the write error when cleanup fails', async () => {
    const writeError = new Error('Write failed');
    const cleanupError = new Error('Cleanup failed');
    vi.spyOn(fileExplorerService, 'writeFile').mockRejectedValue(writeError);
    vi.spyOn(fileExplorerService, 'deleteDirectory').mockRejectedValue(cleanupError);
    const log = vi.spyOn(loggerService, 'error').mockImplementation(() => {});

    const frame = { url: rendererEntryUrl };
    const event = { senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent;
    setTrustedIpcSender(event.sender);
    const save = withIpcErrorHandling(
      () => service.saveAttachment(chatId, attachmentID, 'file.txt', new Uint8Array([1])),
      null,
    );
    await expect(save(event)).rejects.toBe(writeError);
    expect(log.mock.calls).toEqual([
      ['attachment.delete_failed', cleanupError, { operation: 'delete' }],
      ['attachment.save_failed', writeError, { operation: 'write' }],
    ]);
  });
});
