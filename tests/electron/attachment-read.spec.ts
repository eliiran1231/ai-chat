import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const electron = vi.hoisted(() => ({ app: { getPath: vi.fn().mockReturnValue('test-user-data') } }));
vi.mock('electron', () => electron);
// Exercise TypeScript sources even when a previous Electron build left adjacent .js files.
vi.mock('../../services/file-explorer.service.js', () =>
  import('../../services/file-explorer.service.ts'),
);

import { AttachmentService } from '../../services/attachment.service.ts';

describe('attachment file reads', () => {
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
    const temporaryBase = path.resolve('tmp');
    if (path.dirname(root) !== temporaryBase || !path.basename(root).startsWith('attachment-read-')) {
      throw new Error('Refusing cleanup outside the test directory.');
    }
    await rm(root, { recursive: true, force: true });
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

  it('reports missing directories, empty directories, and ambiguous file choices', async () => {
    await expect(service.readAttachment(chatId, randomUUID())).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(service.readAttachment(chatId, attachmentID)).rejects.toThrow('Expected exactly one file');
    await writeFile(path.join(directory, 'one.txt'), 'one');
    await writeFile(path.join(directory, 'two.txt'), 'two');
    await expect(service.readAttachment(chatId, attachmentID)).rejects.toThrow('Expected exactly one file');
  });

  it('removes a saved attachment after its write has finished', async () => {
    const filePath = await service.saveAttachment(chatId, 'file.txt', new Uint8Array([1]));
    const savedId = path.basename(path.dirname(filePath));

    await service.cancelAttachment(chatId, savedId);

    await expect(service.readAttachment(chatId, savedId)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
