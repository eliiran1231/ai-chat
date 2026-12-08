import { Injector } from '@angular/core';
import { AgentsService } from '../services/agents.service';
import { LoggerService } from '../services/logger.service';
import { createChatManagerStub } from '../testing/chat-manager.stub';
import type { LogAttributes } from '../../shared/logging/log-entry';
import { Agent } from './Agent';
import { Chat } from './Chat';
import { Supporter } from './Supporter';

const agentName = 'SupportDeskAgent';

class TestAgent extends Agent {
  override init(chat: Chat, supporter: Supporter, isNewChat = false): void | Promise<void> {
    return super.init(chat, supporter, isNewChat);
  }

  override respond(context?: LogAttributes): void | Promise<void> {
    return super.respond(context);
  }
}

describe('agent logging during chat operations', () => {
  afterEach(() => vi.restoreAllMocks());

  function createChat() {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const injector = Injector.create({ providers: [
      { provide: LoggerService, useValue: logger },
      { provide: AgentsService, useValue: { getAgentName: () => agentName } },
    ] });
    const supporter = new Supporter('private-supporter-id');
    const chat = new Chat('private-chat-id', 'Chat', supporter, createChatManagerStub());
    return { chat, supporter, logger, injector };
  }

  it('logs agent initialization and cleanup when the hooks finish', async () => {
    const { supporter, logger, injector } = createChat();
    const first = new TestAgent(injector);
    const second = new TestAgent(injector);
    const initialize = vi.spyOn(second, 'init');
    const destroy = vi.spyOn(first, 'onDestroy');
    const switched = vi.fn();
    supporter.onAgentSwitch.subscribe(switched);

    await supporter.setAgent(first);
    await supporter.setAgent(second);

    expect(destroy).toHaveBeenCalledOnce();
    expect(initialize).toHaveBeenCalledOnce();
    expect(switched.mock.calls).toEqual([[first], [second]]);
    expect(logger.info.mock.calls).toEqual([
      ['agent.initialized', { agent: agentName }],
      ['agent.destroyed', { agent: agentName }],
      ['agent.initialized', { agent: agentName }],
    ]);
  });

  it('reports lifecycle hook failures and preserves their errors', async () => {
    const { supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    const initFailure = new Error('Could not initialize agent');
    vi.spyOn(agent, 'init').mockRejectedValueOnce(initFailure);
    await expect(supporter.setAgent(agent)).rejects.toBe(initFailure);
    expect(logger.error).toHaveBeenCalledWith('agent.init_failed', initFailure, { agent: agentName });
    expect(logger.info).not.toHaveBeenCalled();

    const destroyFailure = new Error('Could not clean up agent');
    vi.spyOn(agent, 'onDestroy').mockRejectedValueOnce(destroyFailure);
    const next = new TestAgent(injector);
    const initialize = vi.spyOn(next, 'init');
    await expect(supporter.setAgent(next)).rejects.toBe(destroyFailure);
    expect(initialize).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('agent.destroy_failed', destroyFailure, { agent: agentName });
  });

  it('correlates the agent response without delaying the client send', async () => {
    const { chat, supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    let finishResponse!: () => void;
    const response = new Promise<void>((resolve) => { finishResponse = resolve; });
    const respond = vi.spyOn(agent, 'respond').mockReturnValueOnce(response);
    await supporter.setAgent(agent);

    await expect(chat.user.ask('Private message')).resolves.toBe(true);
    const [context] = respond.mock.calls[0];
    expect(context).toEqual({ agent: agentName, correlationId: expect.stringMatching(/^[\da-f-]{36}$/) });
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', context);

    finishResponse();
    await vi.waitFor(() => expect(logger.debug).toHaveBeenNthCalledWith(2,
      'agent.completed', { ...context, durationMs: expect.any(Number) },
    ));
    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain('Private message');
  });

  it('resolves silently when the supporter has no agent', async () => {
    const { supporter, logger } = createChat();
    await expect(supporter.respond()).resolves.toBeUndefined();
    expect(logger.debug).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('warns when the agent has nothing to respond to', async () => {
    const { supporter, logger, injector } = createChat();
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await supporter.setAgent(new TestAgent(injector));

    await expect(supporter.respond()).resolves.toBeUndefined();

    const [, context] = logger.debug.mock.calls[0];
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', context);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('agent.invalid_state', {
      ...context,
      durationMs: expect.any(Number),
    });
    expect(consoleWarn).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a failed response and preserves the rejection', async () => {
    const { supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    const failure = new Error('Provider failed');
    vi.spyOn(agent, 'respond').mockRejectedValueOnce(failure);
    await supporter.setAgent(agent);

    await expect(supporter.respond()).rejects.toBe(failure);
    const [, context] = logger.debug.mock.calls[0];
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', context);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith('agent.failed', failure, {
      ...context,
      durationMs: expect.any(Number),
    });
  });
});
