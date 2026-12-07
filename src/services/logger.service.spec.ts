import { TestBed } from '@angular/core/testing';
import { LOG_BATCH_CHANNEL, LOG_BATCH_LIMIT } from '../../shared/logging/log-entry';
import { ElectronService } from './electron.service';
import { LoggerService, LoggingErrorHandler } from './logger.service';

describe('Angular LoggerService', () => {
  let invoke: ReturnType<typeof vi.fn>;
  let available: ReturnType<typeof vi.fn>;
  let logger: LoggerService;

  beforeEach(() => {
    vi.useFakeTimers();
    invoke = vi.fn().mockResolvedValue(undefined);
    available = vi.fn().mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [LoggingErrorHandler, { provide: ElectronService, useValue: { invoke, isElectronAvailable: available } }],
    });
    logger = TestBed.inject(LoggerService);
  });

  afterEach(() => vi.useRealTimers());

  it('sends a deferred batch through ElectronService with sanitized data', async () => {
    logger.debug('Agent execution started.', { agent: 'MockAgent' });
    logger.error('Unhandled Angular application error.', new Error('secret'));
    expect(invoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledWith(LOG_BATCH_CHANNEL, [
      { event: 'agent.started', severity: 'DEBUG', attributes: { agent: 'MockAgent' } },
      expect.objectContaining({ event: 'ui.unhandled_error', severity: 'ERROR' }),
    ]);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('secret');
  });

  it('contains IPC failures and can send the next batch', async () => {
    invoke.mockRejectedValueOnce(new Error('offline'));
    expect(() => logger.info('Agent switched.')).not.toThrow();
    await vi.advanceTimersByTimeAsync(200);
    TestBed.inject(LoggingErrorHandler).handleError('private');
    await vi.advanceTimersByTimeAsync(200);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('private');
  });

  it('bounds batches and the queue while an IPC request is pending', async () => {
    let release!: () => void;
    invoke.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    for (let i = 0; i < LOG_BATCH_LIMIT + 1000; i++) logger.info('Agent switched.');
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke.mock.calls[0][1]).toHaveLength(LOG_BATCH_LIMIT);
    release();
    await vi.runAllTimersAsync();
    expect(invoke.mock.calls.flatMap((call) => call[1])).toHaveLength(LOG_BATCH_LIMIT + 256);
    expect(invoke.mock.calls.every((call) => call[1].length <= LOG_BATCH_LIMIT)).toBe(true);
  });

  it('runs without the desktop bridge', async () => {
    available.mockReturnValue(false);
    logger.warn('Agent cannot respond in its current state.');
    await vi.runAllTimersAsync();
    expect(invoke).not.toHaveBeenCalled();
  });
});
