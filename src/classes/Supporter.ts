import { Subject } from "rxjs";
import { Agent } from "./Agent";
import { Answer } from "./Answer";
import { Chat } from "./Chat";
import { Message } from "./Message";
import { Question } from "./Question";
import { Uuid } from "../../shared/Uuid";
import { SyncedEntity } from "./SyncedEntity";
import { MessageStatus } from "../enums/MessagesStatus";
import { signal, Signal, type Type } from "@angular/core";
import { syncedSignal, SyncedSignal } from "../signals/syncedSignal";
import { MessageCollection } from "./MessageCollection";
import { OperationsNegotiator } from "../interfaces/OperationsNegotiator";
import { AgentResponseDeliveryError } from "../errors/AgentResponseDeliveryError";

export class Supporter extends SyncedEntity {
    public readonly id!: Signal<Uuid>;
    public readonly onMessageAdded = new Subject<Message>();
    public readonly onAgentSwitch = new Subject<Agent>();
    public readonly onContextChange = new Subject<any>();
    public readonly expects: SyncedSignal<"message" | "question" | "answer">;
    public readonly name: SyncedSignal<string>;
    private _context: any; 
    private chat!: Chat;
    private agent: Agent | undefined;
    negotiator?: OperationsNegotiator;
    
    get context(){
        return this._context;
    }

    constructor(id: Uuid, name?: string, expects?: "message" | "question" | "answer", context?: any){
        super();
        this.id = signal(id);
        this.name = syncedSignal(name ?? "Supporter");
        this.expects = syncedSignal(expects ?? "question");
        if(context) this._context = context;
        this.initSync()
    }

    ask(message : string | Question){
        var question = message instanceof Question ? message : new Question(message);
        if(this.agent) this.agent.lastQuestion = question;
        this.expects.set('answer');
        return this.appendMessage(question);
    }

    answer(message : string | Answer){
        this.expects.set('question');
        var answer = message instanceof Answer ?
        message :
        new Answer(message);
        return this.appendMessage(answer);
    }

    async sendMessage(message : string | Message){
        var msg = message instanceof Message ? message : new Message(message);
        return this.appendMessage(msg);
    }

    async respond(): Promise<void> {
        await this.agent?.requestResponse().catch(this.agent.onError);
    }

    createMessageCollection(): MessageCollection{
        return new MessageCollection(this.chat, this.negotiator)
    }

    async setAgent(agent: Agent, isNewChat = false){
        await this.agent?.destroy();
        this.agent = agent;
        await agent.initialize(this.chat, this, isNewChat);
        this.onAgentSwitch.next(agent);
    }

    async setContext(context: any){
        this._context = context;
        await this.saveChanges();
        this.onContextChange.next(context);
    }

    setChat(chat: Chat){
        this.chat = chat;
    }

    private async appendMessage(message: Message){
        message.from.set({ type: 'supporter', senderClass: this.agent?.constructor as Type<Agent> | undefined });
        message.setChat(this.chat);
        this.chat.messages.update((msgs: Message[]) => [...msgs, message]);
        message.status.set(await this.chat['manager'].requestMessageSend(message));
        if (message.status() === MessageStatus.Failed) {
            throw new AgentResponseDeliveryError();
        }
        if(!this.chat.active()) this.chat.unreadCount.update((count) => count + 1);
        else message.status.set(MessageStatus.Read);
        this.onMessageAdded.next(message);
        return true;
    }
}
