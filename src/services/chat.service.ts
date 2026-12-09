import { Inject, Injectable, Injector, Signal, WritableSignal, computed, inject, signal } from '@angular/core';
import { Chat } from '../classes/Chat';
import { ChatProvider } from '../interfaces/ChatProvider';
import { CHAT_PROVIDER } from './chat-providers.module';
import { Router } from '@angular/router';
import { Agent } from '../classes/Agent';
import { AgentLifecycleError } from '../interfaces/errors/AgentLifecycleError';
import { AiAgent } from '../agents/AiAgent/AiAgent';
import { Uuid } from '../../shared/Uuid';
import { AppNotificationService } from './app-notification.service';
import { Subscription } from 'rxjs';
import { MockAgent } from '../agents/MockAgent/MockAgent';
import { LoggerService } from './logger.service';
import { ElectronInvocationError } from './electron.service';

@Injectable({
  providedIn: 'root'
})
export class ChatService {
  readonly chats = signal<Chat[]>([]);
  private readonly _chatMap = new Map<string, Chat>()
  private loaded = false;
  private loadingChats: Promise<void> | null = null;
  private selectedChatId: WritableSignal<string | null | undefined> = signal(undefined);
  private isCreatingChat = signal(false);
  private pendingCreateChat = signal<Promise<Chat> | null>(null);
  private notificationSubscriptions = new Map<string, Subscription>();
  private notificationService = inject(AppNotificationService);
  private readonly logger = inject(LoggerService);
  selectedChat = computed(() => this.getChatById(this.selectedChatId()));
  injector = inject(Injector);

  constructor(@Inject(CHAT_PROVIDER) private chatProviders: ChatProvider[] = []) {
  }

  /**
   * The provider used when a caller doesn't specify one. Sourced from the
   * `CHAT_PROVIDER` multi-token (registered in AppChatProvidersModule) rather
   * than a concrete provider class, so this service has no static dependency
   * on any specific provider implementation.
   */
  private get defaultProvider(): ChatProvider {
    return this.chatProviders[0];
  }

  private setSelectedChatId(id: string | null | undefined) {
    if (this.selectedChatId() === id) return;
    const prev = this.selectedChatId();
    this.selectedChatId.set(id);
    if (prev) this._chatMap.get(prev)?.active.set(false);
    if (!id) return;
    let targetChat = this._chatMap.get(id);
    targetChat?.active.set(true);
    targetChat?.markAsRead();
  }

  async loadChats(): Promise<void> {
    if (this.loaded) return;
    this.loadingChats ??= (async () => {
      const providers = this.chatProviders ?? [];
      this.chats.set([]);
      await Promise.all(providers.map(async provider => {
        try {
          for await (const chat of provider.getChats()) this.addChat(chat);
        } catch (error) {
          if (!(error instanceof AgentLifecycleError || error instanceof ElectronInvocationError)) {
            this.logger.error('ui.chats_load_failed', error, { operation: 'load' });
          }
        }
      }));
      this.loaded = true;
    })().finally(() => this.loadingChats = null);
    return this.loadingChats;
  }

  async loadProviderChats(provider: ChatProvider): Promise<void> {
    this.clearChats(provider.metadata.id);
    for await (const chat of provider.getChats()) this.addChat(chat);
  }

  getChatById(id: string | null | undefined): Chat | undefined {
    if (!id) return undefined;
    return this._chatMap.get(id);
  }

  addChat(chat: Chat): void {
    this.chats.update(prev => [...prev, chat]);
    this.addChatToMap(chat);
  }

  private addChatToMap(chat: Chat): void {
    this._chatMap.set(chat.id(), chat);
    this.watchChatNotifications(chat);
  }

  removeChat(chatId: Uuid): void {
    this.chats.update(prev => prev.filter(c => c.id() !== chatId));
    this._chatMap.delete(chatId)
    this.stopWatchingChatNotifications(chatId);
  }

  private watchChatNotifications(chat: Chat): void {
    this.stopWatchingChatNotifications(chat.id());
    const subscription = chat.supporter.onMessageAdded.subscribe((message) => {
      void this.notificationService.notifySupporterMessage(chat, message);
    });
    this.notificationSubscriptions.set(chat.id(), subscription);
  }

  private stopWatchingChatNotifications(chatId: string): void {
    this.notificationSubscriptions.get(chatId)?.unsubscribe();
    this.notificationSubscriptions.delete(chatId);
  }

  async deleteAllChats(): Promise<void> {
    const chats = [...this.chats()];
    const selectedChatId = this.selectedChatId();

    await Promise.all(chats.map((chat) => chat.delete()));

    if (selectedChatId && !this._chatMap.has(selectedChatId)) {
      this.setSelectedChatId(undefined);
    }
  }

  clearChats(providerId?: string): void {
    if (providerId) {
      const providerChatIds = new Set(
        this.chats()
          .filter(chat => chat.belongsToProvider(providerId))
          .map(chat => chat.id()),
      );
      if (providerChatIds.has(this.selectedChatId() ?? '')) this.setSelectedChatId(null);
      this.chats.update(chats => chats.filter(chat => !providerChatIds.has(chat.id())));
      providerChatIds.forEach(chatId => {
        this._chatMap.delete(chatId);
        this.stopWatchingChatNotifications(chatId);
      });
      return;
    }

    this.chats.set([]);
    this._chatMap.clear();
    this.notificationSubscriptions.forEach((subscription) => subscription.unsubscribe());
    this.notificationSubscriptions.clear();
    this.setSelectedChatId(null);
    this.loaded = false;
  }

  async createChat(
    initialAgent: Agent = new MockAgent(this.injector),
    provider: ChatProvider = this.defaultProvider
  ): Promise<Chat> {
    if (this.isCreatingChat()) {
      const pendingChat = this.pendingCreateChat();
      if (pendingChat) return pendingChat;
    }
    this.isCreatingChat.set(true);
    const pending = (async () => {
      const chat = await provider.createChat(
        'chat.defaultName',
        initialAgent,
        {
          avatar: { type: 'text', value: '' },
          subtitle: 'chat.tapToStart',
          timeLabel: 'time.now',
        }
      );
      this.addChat(chat);
      return chat;
    })();
    this.pendingCreateChat.set(pending);

    try {
      return await pending;
    } catch (error) {
      if (!(error instanceof AgentLifecycleError || error instanceof ElectronInvocationError)) {
        this.logger.error('ui.chat_create_failed', error);
      }
      throw error;
    } finally {
      this.isCreatingChat.set(false);
      this.pendingCreateChat.set(null);
    }
  }
}
