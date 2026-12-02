import { TestBed } from '@angular/core/testing';
import { FILE_CHANNELS } from '../../shared/files/Constants';
import type { ReadChatFileChunk } from '../../shared/files/ReadChatFileChunk';
import { AttachmentService } from './attachment.service';
import { ElectronService } from './electron.service';

describe('AttachmentService read stream', () => {
  let invoke: ReturnType<typeof vi.fn>;
  let service: AttachmentService;

  beforeEach(() => {
    invoke = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: ElectronService, useValue: { invoke } }],
    });
    service = TestBed.inject(AttachmentService);
  });

  it('reads on demand and reconstructs binary data across chunk boundaries', async () => {
    invoke
      .mockResolvedValueOnce({ bytes: new Uint8Array([0, 255, 128]), done: false })
      .mockResolvedValueOnce({ bytes: new Uint8Array([42]), done: false })
      .mockResolvedValueOnce({ bytes: new Uint8Array(), done: true });

    const stream = await service.readAttachment('chat-id', 'attachment-id');
    expect(invoke).not.toHaveBeenCalled();
    const reader = stream.getReader();
    expect((await reader.read()).value).toEqual(new Uint8Array([0, 255, 128]));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect((await reader.read()).value).toEqual(new Uint8Array([42]));
    expect(await reader.read()).toEqual({ value: undefined, done: true });
    expect(invoke.mock.calls).toEqual(
      [0, 3, 4].map((offset) => [
        FILE_CHANNELS.read,
        { chatId: 'chat-id', attachmentID: 'attachment-id', offset },
      ]),
    );
  });

  it('closes an empty file without emitting an empty chunk', async () => {
    invoke.mockResolvedValue({ bytes: new Uint8Array(), done: true });
    const reader = (await service.readAttachment('chat-id', 'attachment-id')).getReader();
    expect(await reader.read()).toEqual({ value: undefined, done: true });
  });

  it('rejects consumer reads when Electron reports an error', async () => {
    invoke.mockRejectedValue(new Error('Attachment missing'));
    const reader = (await service.readAttachment('chat-id', 'attachment-id')).getReader();
    await expect(reader.read()).rejects.toThrow('Attachment missing');
  });

  it('discards an in-flight chunk when the consumer cancels', async () => {
    let finishRead!: (chunk: ReadChatFileChunk) => void;
    invoke.mockReturnValue(new Promise<ReadChatFileChunk>((resolve) => (finishRead = resolve)));
    const reader = (await service.readAttachment('chat-id', 'attachment-id')).getReader();
    const pendingRead = reader.read();
    await reader.cancel();
    finishRead({ bytes: new Uint8Array([1, 2]), done: false });

    expect(await pendingRead).toEqual({ value: undefined, done: true });
    expect(await reader.read()).toEqual({ value: undefined, done: true });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('keeps offsets independent for concurrent readers', async () => {
    invoke.mockResolvedValue({ bytes: new Uint8Array([1, 2]), done: false });
    const first = (await service.readAttachment('chat-id', 'attachment-id')).getReader();
    const second = (await service.readAttachment('chat-id', 'attachment-id')).getReader();
    await first.read();
    await first.read();
    await second.read();
    expect(invoke.mock.calls.map(([, request]) => request.offset)).toEqual([0, 2, 0]);
    await Promise.all([first.cancel(), second.cancel()]);
  });
});
