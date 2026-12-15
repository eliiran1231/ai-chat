import { Injector } from "@angular/core";
import { Answer } from "./Answer";
import { Chat } from "./Chat";
import { Message } from "./Message";
import { Question } from "./Question";
import { Supporter } from "./Supporter";
import { Subscription } from "rxjs";
import { AgentsService } from "../services/agents.service";
import { MessageStatus } from "../enums/MessagesStatus";
import { LoggerService } from "../services/logger.service";
import type { AgentExecutionContext } from "../interfaces/AgentExecutionContext";
import { AgentLifecycleError } from "../errors/AgentLifecycleError";
import { MessageWriteError } from "../errors/MessageWriteError";
import { InvalidAnswerError } from "../errors/InvalidAnswerError";
import { NoMessageToRespondError } from "../errors/NoMessageToRespondError";
import { UnregisteredAgentError } from "../errors/UnregisteredAgentError";

export class Agent {
    chat!: Chat;
    supporter!: Supporter;
    lastQuestion?: Question;
    lastMessage?: Message;
    readonly SEPARATOR: string = ', ';
    readonly SERIALIZEDֹֹֹֹֹֹֹֹֹֹֹ_SEPARATOR: string = '\u201A ';
    private onMessageDeletedHandler?: Subscription;
    private onMessageEditedHandler?: Subscription;
    private onBatchDeletedHandler?: Subscription;
    private onBatchEditedHandler?: Subscription;
    private onAnswerSelectedHandler?: Subscription;
    private _name?: string;
    protected readonly agentService: AgentsService;
    protected readonly logger: LoggerService | null;

    set name(name: string) {
        if (this._name) throw new Error("this agent name was already set and cannot be changed");
        this._name = name;
    }
    get name(): string {
        try {
            if (!this._name) this._name = this.agentService.getAgentName(this);
            return this._name;
        }
        catch (error) {
            if (error instanceof UnregisteredAgentError) {
                return "unregistered";
            }
            return "unknown";
        }
    }

    constructor(injector: Injector) {
        this.agentService = injector.get(AgentsService);
        this.logger = injector.get(LoggerService);
    }

    private findLastSupporterQuestion(messages: Message[]): Question | undefined {
        for (let i = messages.length - 1; i >= 0; i--) {
            const message = messages[i];
            if (message instanceof Question && message.from()?.type === 'supporter') {
                return message;
            }
        }
        return undefined;
    }

    private findLastSupporterMessage(messages: Message[]): Message | undefined {
        for (let i = messages.length - 1; i >= 0; i--) {
            const message = messages[i];
            if (message.from()?.type === 'supporter') {
                return message;
            }
        }
        return undefined;
    }

    /** Runs the full initialization hook, including overrides. */
    async initialize(chat: Chat, supporter: Supporter, isNewChat: boolean): Promise<void> {
        try {
            await this.init(chat, supporter, isNewChat);
            this.logger?.info("agent.initialized", { agent: this.name });
        } catch (error) {
            this.logger?.error("agent.init_failed", error, { agent: this.name });
            throw new AgentLifecycleError("init", error);
        }
    }

    protected init(chat: Chat, supporter: Supporter, _isNewChat = false): void | Promise<void> {
        this.chat = chat;
        this.supporter = supporter;
        this.lastQuestion = this.findLastSupporterQuestion(chat.messages());
        this.onAnswerSelectedHandler = chat.user.onAnswerSelected.subscribe(({ answer, associatedQuestion, associatedQuestionIndex }) => this.onAnswerSelected(answer, associatedQuestion, associatedQuestionIndex as number));
        this.onBatchDeletedHandler = chat.onMessagesDeleted.subscribe(this.onMessagesDeleted.bind(this));
        this.onBatchEditedHandler = chat.onMessagesEdited.subscribe(this.onMessagesEdited.bind(this));
    }

    async requestResponse(): Promise<void> {
        const started = performance.now();
        const context: AgentExecutionContext = {
            agent: this.name,
            correlationId: crypto.randomUUID(),
            phase: "respond",
        };
        const { agent, correlationId } = context;
        const completedContext = () => ({
            agent,
            correlationId,
            agentPhase: context.phase,
            durationMs: Math.round(performance.now() - started),
        });
        try {
            this.logger?.debug("agent.started", { agent, correlationId });
            await this.respond(context);
            this.logger?.debug("agent.completed", completedContext());
        } catch (error) {
            if (error instanceof NoMessageToRespondError) {
                this.logger?.warn("agent.invalid_state", completedContext());
                return;
            }
            if (error instanceof InvalidAnswerError) return;
            // Lifecycle and message persistence own their respective failure records.
            if (error instanceof AgentLifecycleError || error instanceof MessageWriteError) throw error;
            this.logger?.error("agent.failed", error, completedContext());
            throw error;
        }
    }

    protected respond(_context: AgentExecutionContext): void | Promise<void> {
        const lastMessage = this.chat.messages().at(-1);
        this.lastMessage = lastMessage;
        if (!lastMessage || lastMessage.from()?.type === "supporter") {
            throw new NoMessageToRespondError('respond was called but there is nothing to respond to');
        }
        lastMessage.status.set(MessageStatus.Read);
        if (this.lastQuestion && lastMessage instanceof Answer && !this.lastQuestion.isAnswerValid(lastMessage)) {
            return this.onInvalidAnswer(lastMessage, this.lastQuestion);
        }
    }

    onInvalidAnswer(answer: Answer, lastQuestion: Question): void | Promise<void> {
        const validationMessage = Answer.from(lastQuestion.validationErrorMessage);
        validationMessage.time.set(new Date());
        validationMessage.editedAt.set(undefined);
        return this.supporter.sendMessage(validationMessage).then(() => {
            throw new InvalidAnswerError('validation didnt pass');
        });
    }

    private joinedAnswer(answers: Answer | readonly Answer[]): Answer {
        if (answers instanceof Answer) {
            return answers.clone();
        }

        return new Answer(answers.map(answer =>
            answer.value().replaceAll(this.SEPARATOR, this.SERIALIZEDֹֹֹֹֹֹֹֹֹֹֹ_SEPARATOR)).join(this.SEPARATOR)
        );
    }

    onAnswerSelected(answer: Answer | Answer[], associatedQuestion: Question, associatedQuestionIndex: number) {
        const joinedAnswer = this.joinedAnswer(answer);

        if (associatedQuestionIndex >= this.chat.messages().length - 1) {
            this.chat.user.answer(joinedAnswer);
            return;
        }

        let responseToEdit: Message | undefined;
        for (let i = associatedQuestionIndex + 1; i < this.chat.messages().length; i++) {
            const candidate = this.chat.messages()[i];
            if (candidate instanceof Answer && candidate.from()?.type === "client") {
                responseToEdit = candidate;
                break;
            }
        }
        responseToEdit?.edit(joinedAnswer.value(), {
            negotiator: this.chat.user.negotiator
        });
    }

    /** Called once after a batch completes, with only successfully deleted messages. */
    async onMessagesDeleted(messages: readonly Message[]): Promise<void> {
        this.lastQuestion = this.findLastSupporterQuestion(this.chat.messages());
        this.lastMessage = this.chat.messages().at(-1);
        const sender = this.findLastSupporterMessage(this.chat.messages())?.from();
        if (!sender?.senderClass || sender.senderClass === this.constructor) return;
        const agent = this.agentService.getAgentByClass(sender.senderClass);
        try {
            await this.supporter.setAgent(agent);
        } catch (error) {
            if (!(error instanceof AgentLifecycleError)) throw error;
        }
    }

    onMessagesEdited(messages: readonly Message[]): void | Promise<void> {
        // Override to handle the completed batch of edits.
    }

    /** Runs the full cleanup hook, including overrides. */
    async destroy(): Promise<void> {
        try {
            await this.onDestroy();
            this.logger?.info("agent.destroyed", { agent: this.name });
        } catch (error) {
            this.logger?.error("agent.destroy_failed", error, { agent: this.name });
            throw new AgentLifecycleError("destroy", error);
        }
    }

    onDestroy(): void | Promise<void> {
        this.onMessageDeletedHandler?.unsubscribe();
        this.onMessageEditedHandler?.unsubscribe();
        this.onBatchDeletedHandler?.unsubscribe();
        this.onBatchEditedHandler?.unsubscribe();
        this.onAnswerSelectedHandler?.unsubscribe();
    }

    onError(eror: unknown) {

    }
}
