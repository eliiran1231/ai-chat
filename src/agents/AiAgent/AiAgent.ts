import { Injector } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { Agent } from "../../classes/Agent";
import type { AgentExecutionContext } from "../../errors/AgentExecutionContext";
import { AgentResponseDeliveryError } from "../../errors/AgentResponseDeliveryError";
import { Chat } from "../../classes/Chat";
import { Message } from "../../classes/Message";
import { Supporter } from "../../classes/Supporter";
import { AiService } from "../../services/ai.service";
import { ChatService } from "../../services/chat.service";



export class AiAgent extends Agent {
  aiService: AiService;
  chatService: ChatService;
  constructor(private injector: Injector) {
    super(injector);
    this.aiService = this.injector.get(AiService);
    this.chatService = this.injector.get(ChatService);
  }

  override async init(chat: Chat, supporter: Supporter, isNewChat = false): Promise<void> {
    await super.init(chat, supporter);
    if (isNewChat) {
      await supporter.sendMessage('Hello, how can I help you today?');
    }
  }

  override async respond(context: AgentExecutionContext): Promise<void> {
    await super.respond(context);
    const lastMessage = this.chat.messages().at(-1) as Message;
    context.phase = "provider_request";
    const response = await firstValueFrom(this.aiService.sendMessage(lastMessage.value()));

    context.phase = "response_processing";
    const aiMessage: unknown = response?.choices?.[0]?.message?.content;
    if (typeof response?.model !== "string" || typeof aiMessage !== "string") {
      throw new Error("Invalid AI provider response.");
    }
    this.chat.name.set(response.model);
    this.chat.avatar.set({
      type: 'text',
      value: response.model.slice(0, 2).toUpperCase(),
    });

    context.phase = "send_response";
    if (!await this.supporter.sendMessage(aiMessage, { throwOnFailure: true })) {
      throw new AgentResponseDeliveryError();
    }
  }
}
