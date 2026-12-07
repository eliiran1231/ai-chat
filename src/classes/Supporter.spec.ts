import type { LoggerService } from '../services/logger.service';
import type { Agent } from './Agent';
import { Supporter } from './Supporter';

describe('Supporter agent logging', () => {
  const createAgent = (loggingName: 'MockAgent' | 'AiAgent') => ({
    loggingName,
    init: vi.fn(),
    onDestroy: vi.fn(),
    respond: vi.fn(),
  });

  function createSupporter() {
    const info = vi.fn();
    const warn = vi.fn();
    const error = vi.fn();
    const logger = { info, warn, error } as unknown as LoggerService;
    return { supporter: new Supporter('private-supporter-id', undefined, undefined, undefined, logger), info, warn, error };
  }

  it('logs a switch and correlates an execution with its completion', async () => {
    const { supporter, info } = createSupporter();
    const first = createAgent('MockAgent');
    const second = createAgent('AiAgent');
    await supporter.setAgent(first as unknown as Agent);
    await supporter.setAgent(second as unknown as Agent);
    await supporter.respond();

    expect(first.onDestroy).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledWith('Agent initialized.', { agent: 'MockAgent', previousAgent: undefined });
    expect(info).toHaveBeenCalledWith('Agent switched.', { agent: 'AiAgent', previousAgent: 'MockAgent' });
    const [context] = second.respond.mock.calls[0];
    expect(context).toEqual({ agent: 'AiAgent', correlationId: expect.stringMatching(/^[\da-f-]{36}$/) });
    expect(info).toHaveBeenCalledWith('Agent execution started.', context);
    expect(info).toHaveBeenCalledWith('Agent execution completed.', { ...context, durationMs: expect.any(Number) });
    expect(JSON.stringify(info.mock.calls)).not.toContain('private-supporter-id');
  });

  it('records invalid state, failed handoffs and failed executions while preserving errors', async () => {
    const { supporter, warn, error, info } = createSupporter();
    await supporter.respond();
    expect(warn).toHaveBeenCalledWith('Agent cannot respond in its current state.');

    const agent = createAgent('AiAgent');
    const handoffFailure = new Error('Could not initialize agent');
    agent.init.mockRejectedValueOnce(handoffFailure);
    await expect(supporter.setAgent(agent as unknown as Agent)).rejects.toBe(handoffFailure);
    expect(error).toHaveBeenCalledWith('Agent handoff failed.', handoffFailure, { agent: 'AiAgent', previousAgent: undefined });

    await supporter.setAgent(agent as unknown as Agent);
    const executionFailure = new Error('Provider failed');
    agent.respond.mockRejectedValueOnce(executionFailure);
    await expect(supporter.respond()).rejects.toBe(executionFailure);
    expect(error).toHaveBeenCalledWith('Agent execution failed.', executionFailure, expect.objectContaining({
      agent: 'AiAgent',
      durationMs: expect.any(Number),
    }));
    expect(info).not.toHaveBeenCalledWith('Agent execution completed.', expect.anything());
  });
});
