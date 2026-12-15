import { Injector } from "@angular/core";
import { Answer } from "./Answer";
import { Chat } from "./Chat";
import { Message } from "./Message";
import { Question } from "./Question";
import { Supporter } from "./Supporter";
import { Subscription } from "rxjs";
import { AgentsService } from "../services/agents.service";
import { MessageStatus } from "../enums/MessagesStatus";

export class Agent {
    chat!: Chat;
    supporter!: Supporter;
    lastQuestion?: Question;
    lastMessage?: Message;
    readonly SEPARATOR: string = ', ';
    readonly SERIALIZEDֹֹֹֹֹֹֹֹֹֹֹ_SEPARATOR: string = '\u201A';
    private onMessageDeletedHandler?: Subscription;
    private onMessageEditedHandler?: Subscription;
    private onBatchDeletedHandler?: Subscription;
    private onBatchEditedHandler?: Subscription;
    private onAnswerSelectedHandler?: Subscription;
    private _name?: string;
    private agentService: AgentsService;
    set name(name: string) {
        if (this._name) throw new Error("this agent name was already set and cannot be changed");
        this._name = name;
    }
    get name(): string {
        if (!this._name) this._name = this.agentService.getAgentName(this);
        return this._name;
    }

    constructor(injector: Injector) {
        this.agentService = injector.get(AgentsService);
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

    init(chat: Chat, supporter: Supporter, _isNewChat = false): void | Promise<void> {
        this.chat = chat;
        this.supporter = supporter;
        this.lastQuestion = this.findLastSupporterQuestion(chat.messages());
        this.onAnswerSelectedHandler = chat.user.onAnswerSelected.subscribe(({ answer, associatedQuestion, associatedQuestionIndex }) => this.onAnswerSelected(answer, associatedQuestion, associatedQuestionIndex as number));
        this.onBatchDeletedHandler = chat.onMessagesDeleted.subscribe(this.onMessagesDeleted.bind(this));
        this.onBatchEditedHandler = chat.onMessagesEdited.subscribe(this.onMessagesEdited.bind(this));
    }

    respond(): void | Promise<void> {
        this.lastMessage = this.chat.messages().at(-1);
        if (!this.lastMessage) {
            throw new Error("respond was called but there is nothing to respond to");
        }
        else if (this.lastMessage.from()?.type == "supporter") {
            throw new Error("respond was called but there is nothing to respond to. the last message is from the agent");
        }
        this.lastMessage.status.set(MessageStatus.Read);
        if (this.lastQuestion && this.lastMessage instanceof Answer && !this.lastQuestion?.isAnswerValid(this.lastMessage)) {
            this.onInvalidAnswer(this.lastMessage, this.lastQuestion);
        }
    }

    onInvalidAnswer(answer: Answer, lastQuestion: Question) {
        const validationMessage = Answer.from(lastQuestion.validationErrorMessage);
        validationMessage.time.set(new Date());
        validationMessage.editedAt.set(undefined);
        this.supporter.sendMessage(validationMessage);
        throw new Error("validation didnt pass");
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
        const newAgent = this.agentService.getAgentByClass(sender.senderClass);
        await this.supporter.setAgent(newAgent);
    }

    onMessagesEdited(messages: readonly Message[]): void | Promise<void> {
        // Override to handle the completed batch of edits.
    }

    onDestroy(): void | Promise<void> {
        this.onMessageDeletedHandler?.unsubscribe();
        this.onMessageEditedHandler?.unsubscribe();
        this.onBatchDeletedHandler?.unsubscribe();
        this.onBatchEditedHandler?.unsubscribe();
        this.onAnswerSelectedHandler?.unsubscribe();
    }
}
