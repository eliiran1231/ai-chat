import type { IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rendererEntryUrl, setTrustedIpcSender } from '../../ipc/ipc-handler.js';
import { registerLoggerHandlers } from '../../ipc/logger.handler.ts';
import { loggerService } from '../../services/logger.service.js';
import { LOG_BATCH_CHANNEL, LOG_BATCH_LIMIT } from '../../shared/logging/log-entry.ts';

const { handle } = vi.hoisted(() => ({ handle: vi.fn() }));
vi.mock('electron', () => ({ ipcMain: { handle } }));

function createEvent(): IpcMainInvokeEvent {
  const frame = { url: rendererEntryUrl + '#/chat' };
  return { senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent;
}

describe('logging IPC', () => {
  let event: IpcMainInvokeEvent;
  let invoke: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<void>;
  const entry = { event: 'agent.started', severity: 'INFO', attributes: { agent: 'AiAgent' } };

  beforeEach(() => {
    event = createEvent();
    setTrustedIpcSender(event.sender);
    registerLoggerHandlers();
    expect(handle).toHaveBeenCalledExactlyOnceWith(LOG_BATCH_CHANNEL, expect.any(Function));
    invoke = handle.mock.calls[0][1];
  });

  afterEach(() => {
    setTrustedIpcSender(null);
    vi.restoreAllMocks();
  });

  it('uses the trusted main frame and forwards only valid batches', async () => {
    const write = vi.spyOn(loggerService, 'writeRendererBatch').mockImplementation(() => {});
    await expect(invoke(createEvent(), [entry])).rejects.toThrow('Untrusted IPC sender.');
    await expect(invoke({ ...event, senderFrame: createEvent().senderFrame }, [entry]))
      .rejects.toThrow('Untrusted IPC sender.');
    const batch = Array.from({ length: LOG_BATCH_LIMIT }, () => entry);
    await expect(invoke(event, batch)).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledExactlyOnceWith(batch);
  });

  it('rejects malformed, oversized or unexpected data without writing or configuring anything', async () => {
    const write = vi.spyOn(loggerService, 'writeRendererBatch');
    const reload = vi.spyOn(loggerService, 'reloadMonitoringConfig');
    const circular = { ...entry, attributes: { agent: {} } };
    circular.attributes.agent = circular;
    for (const input of [
      null,
      {},
      [],
      [null],
      [entry, { ...entry, severity: 'FATAL' }],
      [{ ...entry, event: 'app.started' }],
      [{ ...entry, message: 'X'.repeat(4096) }],
      [{ ...entry, attributes: { agent: 'X'.repeat(4096) } }],
      [{ ...entry, error: { name: 'Error', message: 'PRIVATE_DATA' } }],
      [{ ...entry, attributes: { endpoint: 'http://example.com', logging: true } }],
      [{ ...entry, path: 'somewhere' }],
      [circular],
      new Array(2),
      Array.from({ length: LOG_BATCH_LIMIT + 1 }, () => entry),
    ]) {
      await expect(invoke(event, input)).rejects.toThrow('Invalid logging batch.');
    }
    await expect(invoke(event, [entry], { endpoint: 'http://example.com' }))
      .rejects.toThrow('Invalid logging batch.');
    expect(write).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});
