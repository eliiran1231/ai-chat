import { TestBed } from '@angular/core/testing';
import { FILE_CHANNELS } from '../../shared/files/Constants';
import type { FileMetadata } from '../../shared/files/FileMetadata';
import { AttachmentService } from './attachment.service';
import { ElectronService } from './electron.service';

// jsdom's File does not implement arrayBuffer().
function readBytes(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

describe('AttachmentService.readAttachment', () => {
  const request = { chatId: 'chat-id', attachmentID: 'attachment-id' };
  const metadata: FileMetadata = {
    filePath: 'attachments/chat-id/attachment-id/photo.png',
    name: 'photo.png',
    type: 'image/png',
    size: 4,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const eof = { bytes: new Uint8Array(), done: true };
  let invoke: ReturnType<typeof vi.fn>;
  let service: AttachmentService;

  beforeEach(() => {
    invoke = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ElectronService, useValue: { invoke } }],
    });
    service = TestBed.inject(AttachmentService);
  });

  it('fetches metadata and reconstructs the File from consecutive byte offsets', async () => {
    invoke
      .mockResolvedValueOnce(metadata)
      .mockResolvedValueOnce({ bytes: new Uint8Array([0, 255, 128]), done: false })
      .mockResolvedValueOnce({ bytes: new Uint8Array([42]), done: false })
      .mockResolvedValueOnce(eof);

    const file = await service.readAttachment(request.chatId, request.attachmentID);

    expect(file).toBeInstanceOf(File);
    expect(file).toMatchObject({ name: metadata.name, type: metadata.type, size: metadata.size });
    expect(await readBytes(file)).toEqual(new Uint8Array([0, 255, 128, 42]));
    expect(invoke.mock.calls).toEqual([
      [FILE_CHANNELS.filesMetaData, request],
      [FILE_CHANNELS.read, { ...request, offset: 0 }],
      [FILE_CHANNELS.read, { ...request, offset: 3 }],
      [FILE_CHANNELS.read, { ...request, offset: 4 }],
    ]);
  });

  it('preserves the name and type of an empty file', async () => {
    const empty = { ...metadata, name: 'empty.txt', type: 'text/plain', size: 0 };
    invoke.mockResolvedValueOnce(empty).mockResolvedValueOnce(eof);

    const file = await service.readAttachment(request.chatId, request.attachmentID);

    expect(file).toMatchObject({ name: empty.name, type: empty.type, size: 0 });
    expect(await readBytes(file)).toEqual(new Uint8Array());
  });

  it('does not read chunks when metadata is missing', async () => {
    invoke.mockResolvedValueOnce(undefined);

    await expect(service.readAttachment(request.chatId, request.attachmentID)).rejects.toThrow(
      'file meta data not found',
    );
    expect(invoke).toHaveBeenCalledExactlyOnceWith(FILE_CHANNELS.filesMetaData, request);
  });

  it('propagates metadata lookup failures before requesting any bytes', async () => {
    const error = new Error('Attachment missing');
    invoke.mockRejectedValueOnce(error);

    await expect(service.readAttachment(request.chatId, request.attachmentID)).rejects.toBe(error);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(FILE_CHANNELS.filesMetaData, request);
  });

  it('rejects a failed chunk read instead of returning a partial file', async () => {
    const error = new Error('Read failed');
    invoke
      .mockResolvedValueOnce(metadata)
      .mockResolvedValueOnce({ bytes: new Uint8Array([1, 2]), done: false })
      .mockRejectedValueOnce(error);

    await expect(service.readAttachment(request.chatId, request.attachmentID)).rejects.toBe(error);
    expect(invoke).toHaveBeenLastCalledWith(FILE_CHANNELS.read, { ...request, offset: 2 });
  });

  it('keeps concurrent attachments and their offsets independent', async () => {
    function mockFile(name: string, bytes: Uint8Array) {
      return vi
        .fn()
        .mockResolvedValueOnce({ ...metadata, name, size: bytes.length })
        .mockResolvedValueOnce({ bytes, done: false })
        .mockResolvedValueOnce(eof);
    }
    const readFirst = mockFile('first.png', new Uint8Array([1, 2, 3, 4]));
    const readSecond = mockFile('second.png', new Uint8Array([5]));
    invoke.mockImplementation((channel, { attachmentID, offset }) => {
      const read = attachmentID === 'first' ? readFirst : readSecond;
      return read(channel, offset);
    });

    const [first, second] = await Promise.all([
      service.readAttachment(request.chatId, 'first'),
      service.readAttachment(request.chatId, 'second'),
    ]);

    expect([first.name, second.name]).toEqual(['first.png', 'second.png']);
    expect(await readBytes(first)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(await readBytes(second)).toEqual(new Uint8Array([5]));
    expect(readFirst.mock.calls.slice(1)).toEqual([
      [FILE_CHANNELS.read, 0],
      [FILE_CHANNELS.read, 4],
    ]);
    expect(readSecond.mock.calls.slice(1)).toEqual([
      [FILE_CHANNELS.read, 0],
      [FILE_CHANNELS.read, 1],
    ]);
  });
});
