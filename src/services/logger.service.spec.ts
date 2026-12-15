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

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('sends a deferred batch through ElectronService with sanitized data', async () => {
    logger.debug('agent.started', { agent: 'MockAgent' });
    logger.error('ui.unhandled_error', new Error('secret'));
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
    const error = new Error('private');
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    invoke.mockRejectedValueOnce(new Error('offline'));
    TestBed.inject(LoggingErrorHandler).handleError(error);
    expect(report).toHaveBeenCalledExactlyOnceWith('ERROR', error);
    await vi.advanceTimersByTimeAsync(200);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(LOG_BATCH_CHANNEL, [
      expect.objectContaining({ event: 'ui.unhandled_error', severity: 'ERROR' }),
    ]);
    expect(() => logger.info('agent.initialized')).not.toThrow();
    await vi.advanceTimersByTimeAsync(200);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('private');
  });

  it('bounds batches and the queue while an IPC request is pending', async () => {
    let release!: () => void;
    invoke.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    for (let i = 0; i < LOG_BATCH_LIMIT + 1000; i++) logger.info('agent.initialized');
    expect(invoke).toHaveBeenCalledOnce();
    expect(invoke.mock.calls[0][1]).toHaveLength(LOG_BATCH_LIMIT);
    release();
    await vi.runAllTimersAsync();
    expect(invoke.mock.calls.flatMap((call) => call[1])).toHaveLength(LOG_BATCH_LIMIT + 256);
    expect(invoke.mock.calls.every((call) => call[1].length <= LOG_BATCH_LIMIT)).toBe(true);
  });

  it('runs without the desktop bridge', async () => {
    available.mockReturnValue(false);
    const error = new Error('Desktop bridge unavailable');
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    TestBed.inject(LoggingErrorHandler).handleError(error);
    expect(report).toHaveBeenCalledExactlyOnceWith('ERROR', error);
    await vi.runAllTimersAsync();
    expect(invoke).not.toHaveBeenCalled();
  });
});
