import { Injector } from '@angular/core';
import { of } from 'rxjs';
import { AiAgent } from '../agents/AiAgent/AiAgent';
import { FlowAgent } from '../agents/FlowAgent/FlowAgent';
import { AiService } from '../services/ai.service';
import { AgentsService } from '../services/agents.service';
import { ChatService } from '../services/chat.service';
import { LoggerService } from '../services/logger.service';
import { ElectronInvocationError } from '../services/electron.service';
import { createChatManagerStub } from '../testing/chat-manager.stub';
import type { AgentExecutionContext } from '../interfaces/AgentExecutionContext';
import { AgentResponseDeliveryError } from '../errors/AgentResponseDeliveryError';
import { MessageWriteError } from '../errors/MessageWriteError';
import { MessageStatus } from '../enums/MessagesStatus';
import { Agent } from './Agent';
import { Answer } from './Answer';
import { Chat } from './Chat';
import { Message } from './Message';
import { Question } from './Question';
import { Supporter } from './Supporter';

const agentName = 'SupportDeskAgent';

class TestAgent extends Agent {
  override init(chat: Chat, supporter: Supporter, isNewChat = false): void | Promise<void> {
    return super.init(chat, supporter, isNewChat);
  }

  override respond(context: AgentExecutionContext): void | Promise<void> {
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
    const manager = createChatManagerStub();
    const chat = new Chat('private-chat-id', 'Chat', supporter, manager);
    return { chat, supporter, manager, logger, injector };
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
    await expect(supporter.setAgent(agent)).rejects.toMatchObject({ hook: 'init', cause: initFailure });
    expect(logger.error).toHaveBeenCalledWith('agent.init_failed', initFailure, { agent: agentName });
    expect(logger.info).not.toHaveBeenCalled();

    const destroyFailure = new Error('Could not clean up agent');
    vi.spyOn(agent, 'onDestroy').mockRejectedValueOnce(destroyFailure);
    const next = new TestAgent(injector);
    const initialize = vi.spyOn(next, 'init');
    await expect(supporter.setAgent(next)).rejects.toMatchObject({ hook: 'destroy', cause: destroyFailure });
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
    const [{ agent: name, correlationId, phase }] = respond.mock.calls[0];
    expect(phase).toBe('respond');
    const attributes = { agent: name, correlationId };
    expect(attributes).toEqual({ agent: agentName, correlationId: expect.stringMatching(/^[\da-f-]{36}$/) });
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', attributes);

    finishResponse();
    await vi.waitFor(() => expect(logger.debug).toHaveBeenNthCalledWith(2,
      'agent.completed', { ...attributes, agentPhase: phase, durationMs: expect.any(Number) },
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
    await supporter.setAgent(new TestAgent(injector));

    await expect(supporter.respond()).resolves.toBeUndefined();

    const [, context] = logger.debug.mock.calls[0];
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', context);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith('agent.invalid_state', {
      ...context,
      agentPhase: 'respond',
      durationMs: expect.any(Number),
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs a failed response and preserves the rejection', async () => {
    const { supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    const failure = new Error('Provider failed');
    vi.spyOn(agent, 'respond').mockImplementation(async (context) => {
      context.phase = 'response_processing';
      throw failure;
    });
    await supporter.setAgent(agent);

    await expect(agent.requestResponse()).rejects.toBe(failure);
    const [, context] = logger.debug.mock.calls[0];
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', context);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith('agent.failed', failure, {
      ...context,
      agentPhase: 'response_processing',
      durationMs: expect.any(Number),
    });
  });

  it.each([
    ['a failed delivery status', undefined],
    ['an Electron-owned write failure', new MessageWriteError()],
  ])('handles %s', async (_description, writeFailure) => {
    const { chat, supporter, manager, logger, injector } = createChat();
    const agent = new AiAgent(Injector.create({ parent: injector, providers: [
      { provide: AiService, useValue: {
        sendMessage: () => of({ model: 'model', choices: [{ message: { content: 'reply' } }] }),
      } },
      { provide: ChatService, useValue: {} },
    ] }));
    const onError = vi.spyOn(agent, 'onError');
    const send = vi.spyOn(supporter, 'sendMessage');
    const persist = vi.spyOn(manager, 'requestMessageSend');
    if (writeFailure) persist.mockRejectedValueOnce(writeFailure);
    else persist.mockResolvedValueOnce(MessageStatus.Failed);
    await supporter.setAgent(agent);
    chat.messages.set([new Message('question', { from: { type: 'client' } })]);

    await supporter.respond();
    if (writeFailure) {
      expect(onError).toHaveBeenCalledExactlyOnceWith(writeFailure);
      expect(logger.error).not.toHaveBeenCalled();
    } else {
      expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(AgentResponseDeliveryError));
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        'agent.failed', expect.any(AgentResponseDeliveryError),
        expect.objectContaining({ agent: agentName, agentPhase: 'send_response' }),
      );
    }
    expect(send).toHaveBeenCalledExactlyOnceWith('reply');
    expect(persist).toHaveBeenCalledExactlyOnceWith(chat.messages().at(-1));
    expect(logger.debug).toHaveBeenCalledExactlyOnceWith('agent.started', expect.anything());
  });

  it.each([
    ['a local failure', new Error('Context save failed'), true],
    ['an Electron invocation rejection', new ElectronInvocationError(new Error('IPC rejected')), false],
  ] as const)('handles %s while saving an actor snapshot', async (_case, failure, reportLocally) => {
    const { supporter, logger, injector } = createChat();
    await supporter.setContext({});
    const save = vi.fn().mockRejectedValue(failure);
    supporter.setSaveChangesHandler(save);

    await supporter.setAgent(new FlowAgent(injector));

    expect(save).toHaveBeenCalledExactlyOnceWith(supporter, 'all');
    if (reportLocally) {
      expect(logger.error).toHaveBeenCalledExactlyOnceWith('agent.context_save_failed', failure, { agent: agentName });
    } else {
      expect(logger.error).not.toHaveBeenCalled();
    }
  });

  it('reports a failed validation reply through the agent response boundary', async () => {
    const { chat, supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    await supporter.setAgent(agent);
    await supporter.ask(new Question('Choose yes', { validator: /^yes$/ }));
    chat.messages.update(messages => [...messages, new Answer('no', { from: { type: 'client' } })]);
    const failure = new Error('Could not send the validation reply');
    vi.spyOn(supporter, 'sendMessage').mockRejectedValueOnce(failure);

    await expect(agent.requestResponse()).rejects.toBe(failure);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      'agent.failed', failure, expect.objectContaining({ agent: agentName }),
    );
  });

  it('marks a rejected client send as failed without starting an agent response', async () => {
    const { chat, supporter, manager } = createChat();
    const persist = vi.spyOn(manager, 'requestMessageSend').mockRejectedValueOnce(new MessageWriteError());
    const respond = vi.spyOn(supporter, 'respond');
    const question = new Question('Could not be sent');

    await expect(chat.user.ask(question)).resolves.toBe(false);

    expect(persist).toHaveBeenCalledExactlyOnceWith(question);
    expect(chat.messages()).toEqual([question]);
    expect(question.status()).toBe(MessageStatus.Failed);
    expect(respond).not.toHaveBeenCalled();
  });

  it('handles a detached response rejection after the agent records it once', async () => {
    const { chat, supporter, logger, injector } = createChat();
    const agent = new TestAgent(injector);
    const failure = new Error('Operation failed');
    vi.spyOn(agent, 'respond').mockRejectedValueOnce(failure);
    await supporter.setAgent(agent);

    await expect(chat.user.ask('Start a response')).resolves.toBe(true);
    await vi.waitFor(() => expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      'agent.failed', failure, expect.objectContaining({ agent: agentName, agentPhase: 'respond' }),
    ));
  });
});
