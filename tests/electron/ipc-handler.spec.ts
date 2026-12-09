import type { IpcMainInvokeEvent } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  rendererEntryUrl,
  setTrustedIpcSender,
  withIpcErrorHandling,
} from '../../ipc/ipc-handler.ts';
import { loggerService } from '../../services/logger.service.js';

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

  it('propagates expected cancellation without logging a command failure', async () => {
    const event = createEvent();
    setTrustedIpcSender(event.sender);
    const aborted = new DOMException('Canceled', 'AbortError');
    const log = vi.spyOn(loggerService, 'error');
    const invoke = withIpcErrorHandling(() => Promise.reject(aborted));
    await expect(invoke(event)).rejects.toBe(aborted);
    expect(log).not.toHaveBeenCalled();
  });
});
