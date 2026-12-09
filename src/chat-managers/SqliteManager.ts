import { Injector } from '@angular/core';
import { ChatManager } from '../classes/ChatManager';
import { Message } from '../classes/Message';
import { MessageStatus } from '../enums/MessagesStatus';
import { DbService } from '../services/db.service';
import { Chat } from '../classes/Chat';
import { SqliteProvider } from '../chat-providers/SqliteProvider';
import { AcceptedEditCandidate } from '../classes/Proposals';
import { Unsent } from '../app/types/Unsent';
import { AttachmentService } from '../services/attachment.service';
import { ElectronInvocationError } from '../services/electron.service';
import { MessageWriteError } from '../errors/MessageWriteError';
import { LoggerService } from '../services/logger.service';

const isUUID = (attachmentID: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attachmentID);

export class SqliteManager extends ChatManager {
  dbService: DbService;
  attachmentService: AttachmentService;
  pendingMessagePersists = new WeakMap<Message, Promise<void>>();
  lastAttachmentId: string | undefined;
  logger: LoggerService;

  constructor(injector: Injector, sqliteProvider: SqliteProvider) {
    super(injector, sqliteProvider);
    this.dbService = injector.get(DbService);
    this.attachmentService = injector.get(AttachmentService);
    this.logger = injector.get(LoggerService);
  }

  override init(chat: Chat): void | Promise<void> {
    super.init(chat);
  }

  override async onFileSelected(file: File): Promise<string> {
    const attachmentID = crypto.randomUUID();
    this.lastAttachmentId = attachmentID;
    const filePath = await this.attachmentService.saveAttachment(file, this.chat.id(), attachmentID);
    return filePath;
  }

  override async onFileCanceled(filePath?: string): Promise<void> {
    if (!filePath) {
      if (!this.lastAttachmentId) return;
      await this.attachmentService.cancelAttachment(this.chat.id(), this.lastAttachmentId);
      return;
    }
    const attachmentID = filePath.split(/[\\/]/).at(-2);
    if (!attachmentID || !isUUID(attachmentID)) throw new Error('Invalid attachment file path.');
    await this.attachmentService.cancelAttachment(this.chat.id(), attachmentID);
  }

  async getFilesList() {
    return this.attachmentService.listAttachments(this.chat.id());
  }

  override async onMessageSendRequested(
    message: Unsent<Message>,
    options?: { throwOnFailure: boolean },
  ): Promise<MessageStatus> {
    super.onMessageSendRequested(message);
    try {
      const persisted = this.chatProvider.addMessage(this.chat.id(), message) as Promise<void>;
      this.pendingMessagePersists.set(message, persisted);
      try {
        await persisted;
      } finally {
        this.pendingMessagePersists.delete(message);
      }
      return MessageStatus.Sent;
    } catch (error) {
      if (options?.throwOnFailure) throw error;
      if (!(error instanceof MessageWriteError)) {
        this.logger?.error('ui.chat_operation_failed', error, { operation: 'send' });
      }
      return MessageStatus.Failed;
    }
  }

  protected override async onMessagesEditRequested(
    acceptedCandidates: AcceptedEditCandidate[],
  ): Promise<MessageStatus> {
    try {
      const messages = acceptedCandidates.map((c) => c.newMessage);
      const editedIds = new Set(await this.chatProvider.editBatch(messages));
      return messages.every((message) => editedIds.has(message.id()))
        ? MessageStatus.Sent
        : MessageStatus.Failed;
    } catch (error) {
      if (!(error instanceof ElectronInvocationError)) {
        this.logger?.error('ui.chat_operation_failed', error, { operation: 'edit' });
      }
      return MessageStatus.Failed;
    }
  }

  protected override async onMessagesDeleteRequested(messages: Message[]): Promise<MessageStatus> {
    try {
      await Promise.all(messages.map((message) => this.pendingMessagePersists.get(message)));
      const deletedIds = new Set(
        await this.chatProvider.deleteBatch(messages.map((message) => message.id())),
      );
      return messages.every((message) => deletedIds.has(message.id()))
        ? MessageStatus.Sent
        : MessageStatus.Failed;
    } catch (error) {
      if (!(error instanceof ElectronInvocationError)) {
        this.logger?.error('ui.chat_operation_failed', error, { operation: 'delete' });
      }
      return MessageStatus.Failed;
    }
  }

  override async onDeleteRequested(): Promise<boolean> {
    super.onDeleteRequested();
    try {
      await this.chatProvider.deleteChat(this.chat.id());
      return true;
    } catch {
      return false;
    }
  }
}
