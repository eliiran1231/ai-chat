import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { registerAttachmentHandlers } from '../../ipc/attachment.handler.ts';
import { attachmentService } from '../../services/attachment.service.js';
import { FILE_CHANNELS } from '../../shared/files/Constants.ts';
import {
  rendererEntryUrl,
  setTrustedIpcSender,
  withIpcErrorHandling,
} from '../../ipc/ipc-handler.ts';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/attachment.service.js', () => ({
  attachmentService: { getFileMetaData: vi.fn() },
}));
// Share the trusted sender with the handler even when compiled .js files exist.
vi.mock('../../ipc/ipc-handler.js', () => import('../../ipc/ipc-handler.ts'));

function createEvent(url = rendererEntryUrl): IpcMainInvokeEvent {
  const frame = { url };
  return { senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent;
}

describe('IPC sender validation', () => {
  afterEach(() => {
    setTrustedIpcSender(null);
    vi.restoreAllMocks();
  });

  it.each(['', '#/chat/123'])('accepts the registered renderer with fragment %j', async (hash) => {
    const event = createEvent(`${rendererEntryUrl}${hash}`);
    setTrustedIpcSender(event.sender);
    const handler = vi.fn((_event: IpcMainInvokeEvent, value: string) => value);

    await expect(withIpcErrorHandling(handler)(event, 'result')).resolves.toBe('result');
    expect(handler).toHaveBeenCalledExactlyOnceWith(event, 'result');
  });

  it('routes attachment metadata requests only for the trusted renderer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registerAttachmentHandlers();
    const handle = vi.mocked(ipcMain.handle).mock.calls.find(
      ([channel]) => channel === FILE_CHANNELS.filesMetaData,
    )?.[1];
    assert.isDefined(handle);
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const request = { chatId: 'chat-id', attachmentID: 'attachment-id' };
    const metadata = {
      filePath: 'attachments/chat-id/attachment-id/report.pdf',
      name: 'report.pdf',
      type: 'application/pdf',
      size: 42,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    vi.mocked(attachmentService.getFileMetaData).mockResolvedValue(metadata);

    await expect(handle(createEvent(), request)).rejects.toThrow('Untrusted IPC sender.');
    expect(attachmentService.getFileMetaData).not.toHaveBeenCalled();
    await expect(handle(event, request)).resolves.toEqual(metadata);
    expect(attachmentService.getFileMetaData).toHaveBeenCalledExactlyOnceWith(
      request.chatId,
      request.attachmentID,
    );
  });

  it('rejects untrusted senders before invoking the handler', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const trustedEvent = createEvent();
    const handler = vi.fn();
    const invoke = withIpcErrorHandling(handler);
    await expect(invoke(trustedEvent)).rejects.toThrow('Untrusted IPC sender.');

    setTrustedIpcSender(trustedEvent.sender);
    await expect(invoke(createEvent())).rejects.toThrow('Untrusted IPC sender.');
    await expect(invoke({ ...trustedEvent, senderFrame: null })).rejects.toThrow(
      'Untrusted IPC sender.',
    );
    await expect(invoke({ ...trustedEvent, senderFrame: createEvent().senderFrame })).rejects.toThrow(
      'Untrusted IPC sender.',
    );

    for (const url of [
      'https://example.com/index.html',
      new URL('other.html', rendererEntryUrl).href,
    ]) {
      const event = createEvent(url);
      setTrustedIpcSender(event.sender);
      await expect(invoke(event)).rejects.toThrow('Untrusted IPC sender.');
    }

    expect(handler).not.toHaveBeenCalled();
  });
});
