import type { IpcMainInvokeEvent } from 'electron';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { registerAttachmentHandlers } from '../../ipc/attachment.handler.ts';
import { attachmentService } from '../../services/attachment.service.js';
import { FILE_CHANNELS } from '../../shared/files/Constants.ts';
import {
  rendererEntryUrl,
  setTrustedIpcSender,
  withIpcErrorHandling,
} from '../../ipc/ipc-handler.js';
import { loggerService } from '../../services/logger.service.js';
import { registerMessageHandlers } from '../../ipc/message.handler.ts';
import { registerSettingsHandlers } from '../../ipc/settings.handler.ts';
import { appSettingsService } from '../../services/app-settings.service.js';

const { handle, createMessage } = vi.hoisted(() => ({ handle: vi.fn(), createMessage: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: { handle } }));
vi.mock('../../services/message.service.js', () => ({ messageService: { createMessage } }));
vi.mock('../../services/attachment.service.js', () => ({
  attachmentService: { getFileMetaData: vi.fn() },
}));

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

    await expect(withIpcErrorHandling(handler, null)(event, 'result')).resolves.toBe('result');
    expect(handler).toHaveBeenCalledExactlyOnceWith(event, 'result');
  });

  it('routes attachment metadata requests only for the trusted renderer', async () => {
    registerAttachmentHandlers();
    const invoke = handle.mock.calls.find(
      ([channel]) => channel === FILE_CHANNELS.filesMetaData,
    )?.[1];
    assert.isDefined(invoke);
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

    await expect(invoke(createEvent(), request)).rejects.toThrow('Untrusted IPC sender.');
    expect(attachmentService.getFileMetaData).not.toHaveBeenCalled();
    await expect(invoke(event, request)).resolves.toEqual(metadata);
    expect(attachmentService.getFileMetaData).toHaveBeenCalledExactlyOnceWith(
      request.chatId,
      request.attachmentID,
    );
  });

  it('rejects untrusted senders before invoking the handler', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { });
    const trustedEvent = createEvent();
    const handler = vi.fn();
    const invoke = withIpcErrorHandling(handler, 'ipc.failed');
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

  it('propagates expected cancellation without logging a command failure', async () => {
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const aborted = new DOMException('Canceled', 'AbortError');
    const log = vi.spyOn(loggerService, 'error');
    const invoke = withIpcErrorHandling(() => Promise.reject(aborted), 'ipc.failed');
    await expect(invoke(event)).rejects.toBe(aborted);
    expect(log).not.toHaveBeenCalled();
  });

  it('leaves service-owned errors to the service', async () => {
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const failure = new Error('Service failure');
    const log = vi.spyOn(loggerService, 'error');

    await expect(withIpcErrorHandling(() => Promise.reject(failure), null)(event)).rejects.toBe(failure);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs a message write failure and returns a confirmed failure result', async () => {
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const failure = new Error('Database rejected write');
    const log = vi.spyOn(loggerService, 'error');
    handle.mockClear();
    createMessage.mockRejectedValueOnce(failure);
    registerMessageHandlers();

    const invoke = handle.mock.calls.find(([channel]) => channel === 'db:createMessage')?.[1];
    expect(invoke).toBeTypeOf('function');
    await expect(invoke(event, {})).resolves.toBeNull();
    expect(log).toHaveBeenCalledExactlyOnceWith('message.save_failed', failure, { operation: 'send' });
  });

  it('assigns rejected settings writes to their IPC handler', async () => {
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const failure = new Error('Settings write failed');
    const log = vi.spyOn(loggerService, 'error');
    vi.spyOn(appSettingsService, 'updateGeneralSettings').mockRejectedValueOnce(failure);
    handle.mockClear();
    registerSettingsHandlers();

    const invoke = handle.mock.calls.find(([channel]) => channel === 'settings:updateGeneral')?.[1];
    expect(invoke).toBeTypeOf('function');
    await expect(invoke(event, {})).rejects.toBe(failure);
    expect(log).toHaveBeenCalledExactlyOnceWith('settings.save_failed', failure);
  });
});
