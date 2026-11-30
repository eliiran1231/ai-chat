import type { MessageSenderRecord } from '../shared/messages/MessageSenderRecord.js';
import { dbService, type DbService } from './db.service.js';
import { randomUUID } from 'crypto';
import * as path from 'node:path';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { messages, type MessageRow } from './drizzle-schema.js';
import { attachmentService } from './attachment.service.js';

type Uuid = string;
type AnswerSelectionMode = 'single' | 'multiple';

interface AttachmentPayload {
  name: string;
  extension: string;
  type: string;
  url: string;
  size: number;
}

export interface MessagePayload {
  id?: Uuid;
  chatId: Uuid;
  from?: MessageSenderRecord;
  messageType?: string;
  value: string;
  tag?: string | null;
  time: string;
  editedAt?: string | null;
  attachment?: AttachmentPayload | null;
  possibleAnswers?: string[] | null;
  answerSelectionMode?: AnswerSelectionMode | null;
  validatorSpec?: unknown;
  validationErrorMessage?: string | null;
  status?: MessageStatus;
  editable?: boolean;
  deletable?: boolean;
}

export enum MessageStatus {
  Pending,
  Sent,
  Read,
  Failed,
}

export interface CommitMessagePayload {
  id: Uuid;
  from?: MessageSenderRecord;
  messageType?: string;
  value: string;
  tag?: string | null;
  time: string;
  editedAt?: string | null;
  attachment?: AttachmentPayload | null;
  possibleAnswers?: string[] | null;
  answerSelectionMode?: AnswerSelectionMode | null;
  validatorSpec?: unknown;
  validationErrorMessage?: string | null;
  status: MessageStatus;
  editable: boolean;
  deletable: boolean;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isAttachmentPayload(value: unknown): value is AttachmentPayload {
  return (
    isJsonObject(value) &&
    typeof value['name'] === 'string' &&
    typeof value['extension'] === 'string' &&
    typeof value['type'] === 'string' &&
    typeof value['url'] === 'string' &&
    typeof value['size'] === 'number'
  );
}

export class MessageService {
  constructor(private readonly db: DbService) {}

  async getChatMessages(chatId: Uuid, offset: number, limit: number) {
    const rows = await this.db.orm
      .select()
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .orderBy(desc(messages.time), desc(messages.id))
      .limit(limit)
      .offset(offset);

    return rows.reverse().map((row) => this.mapMessageRow(row));
  }

  async createMessage(message: MessagePayload) {
    const messageId = message.id || randomUUID();
    const [row] = await this.db.orm
      .insert(messages)
      .values({
        id: messageId,
        chatId: message.chatId,
        sender: JSON.stringify(message.from ?? { type: 'client' }),
        messageType: message.messageType ?? 'message',
        value: message.value,
        tag: message.tag ?? null,
        time: message.time,
        editedAt: message.editedAt ?? null,
        attachment: message.attachment ? JSON.stringify(message.attachment) : null,
        possibleAnswers: message.possibleAnswers?.length
          ? JSON.stringify(message.possibleAnswers)
          : null,
        answerSelectionMode: message.answerSelectionMode ?? null,
        validatorSpec: message.validatorSpec ? JSON.stringify(message.validatorSpec) : null,
        validationErrorMessage: message.validationErrorMessage ?? null,
        status: message.status ?? MessageStatus.Pending,
        editable: message.editable === false ? 0 : 1,
        deletable: message.deletable === false ? 0 : 1,
      })
      .returning();

    if (!row) {
      throw new Error(`Created message ${messageId} could not be loaded.`);
    }

    return this.mapMessageRow(row);
  }

  async commitMessage(message: CommitMessagePayload): Promise<boolean> {
    const rows = await this.db.orm
      .update(messages)
      .set({
        ...(message.from === undefined ? {} : { sender: JSON.stringify(message.from) }),
        ...(message.messageType === undefined ? {} : { messageType: message.messageType }),
        value: message.value,
        tag: message.tag ?? null,
        time: message.time,
        editedAt: message.editedAt ?? null,
        attachment: message.attachment ? JSON.stringify(message.attachment) : null,
        possibleAnswers: message.possibleAnswers?.length
          ? JSON.stringify(message.possibleAnswers)
          : null,
        answerSelectionMode: message.answerSelectionMode ?? null,
        validatorSpec: message.validatorSpec ? JSON.stringify(message.validatorSpec) : null,
        validationErrorMessage: message.validationErrorMessage ?? null,
        status: message.status,
        editable: message.editable ? 1 : 0,
        deletable: message.deletable ? 1 : 0,
      })
      .where(eq(messages.id, message.id))
      .returning({ id: messages.id });

    return rows.length > 0;
  }

  async deleteMessage(messageId: Uuid): Promise<boolean> {
    const [row] = await this.db.orm
      .delete(messages)
      .where(and(eq(messages.id, messageId), eq(messages.deletable, 1)))
      .returning({ id: messages.id, chatId: messages.chatId, attachment: messages.attachment });
    if (!row) return false;
    void this.deleteMessageAttachment(row).catch((error) => {
      console.error(`Failed to delete attachment for message ${messageId}.`, error);
    });
    return true;
  }

  async deleteBatch(messageIds: Uuid[]): Promise<Uuid[]> {
    if (!messageIds.length) return []; 
      const rows = await this.db.orm
        .delete(messages)
        .where(and(inArray(messages.id, messageIds), eq(messages.deletable, 1)))
        .returning({ id: messages.id, chatId: messages.chatId, attachment: messages.attachment });

      for (const row of rows) {
        void this.deleteMessageAttachment(row).catch((error) => {
          console.error(`Failed to delete attachment for message ${row.id}.`, error);
        });
      }

      return rows.map((row) => row.id);
  }

  async editBatch(batch: CommitMessagePayload[]): Promise<Uuid[]> {
    if (!batch.length || batch.some((message) => !message.editable)) return [];

    return this.db.orm.transaction(async (transaction) => {
      const updated: Uuid[] = [];
      for (const message of batch) {
        const rows = await transaction
          .update(messages)
          .set({
            ...(message.from === undefined ? {} : { sender: JSON.stringify(message.from) }),
            ...(message.messageType === undefined ? {} : { messageType: message.messageType }),
            value: message.value,
            tag: message.tag ?? null,
            time: message.time,
            editedAt: message.editedAt ?? null,
            attachment: message.attachment ? JSON.stringify(message.attachment) : null,
            possibleAnswers: message.possibleAnswers?.length
              ? JSON.stringify(message.possibleAnswers)
              : null,
            answerSelectionMode: message.answerSelectionMode ?? null,
            validatorSpec: message.validatorSpec ? JSON.stringify(message.validatorSpec) : null,
            validationErrorMessage: message.validationErrorMessage ?? null,
            status: message.status,
            editable: message.editable ? 1 : 0,
            deletable: message.deletable ? 1 : 0,
          })
          .where(and(eq(messages.id, message.id), eq(messages.editable, 1)))
          .returning({ id: messages.id });
        if (!rows[0]) throw new Error(`Message ${message.id} could not be edited`);
        updated.push(rows[0].id);
      }
      return updated;
    });
  }

  private async deleteMessageAttachment(
    row: Pick<MessageRow, 'id' | 'chatId' | 'attachment'>,
  ): Promise<void> {
    const attachment = this.parseAttachmentColumn(row.attachment, 'attachment', row.id);
    if (!attachment) return;
    await attachmentService.deleteAttachment(row.chatId, path.basename(path.dirname(attachment.url)));
  }

  private mapMessageRow(row: MessageRow) {
    return {
      id: row.id,
      chatId: row.chatId,
      from: this.parseSender(row.sender, row.id),
      messageType: row.messageType ?? 'message',
      value: row.value,
      tag: row.tag ?? undefined,
      time: row.time,
      editedAt: row.editedAt ?? undefined,
      status: row.status,
      editable: Boolean(row.editable),
      deletable: Boolean(row.deletable),
      attachment: this.parseAttachmentColumn(row.attachment, 'attachment', row.id),
      possibleAnswers: this.parseStringArrayColumn(row.possibleAnswers, 'possible_answers', row.id),
      answerSelectionMode: this.parseAnswerSelectionMode(row.answerSelectionMode, row.id),
      validatorSpec: this.db.parseJsonColumn(row.validatorSpec, 'validator_spec', row.id),
      validationErrorMessage: row.validationErrorMessage ?? undefined,
    };
  }

  private parseSender(value: string, rowId: Uuid): MessageSenderRecord | undefined {
    // Older rows stored only the participant role.
    if (value === 'client' || value === 'supporter') return { type: value };
    const sender: unknown = this.db.parseJsonColumn(value, 'sender', rowId);
    if (isJsonObject(sender)) {
      if (sender['type'] === 'client') return { type: 'client' };
      if (
        sender['type'] === 'supporter' &&
        (sender['agentName'] === undefined || typeof sender['agentName'] === 'string')
      ) {
        return { type: 'supporter', agentName: sender['agentName'] as string | undefined };
      }
    }
    console.warn(`Unexpected sender payload for message ${rowId}.`);
    return undefined;
  }

  private parseAnswerSelectionMode(
    value: string | null,
    rowId: Uuid,
  ): AnswerSelectionMode | undefined {
    if (value === 'single' || value === 'multiple') return value;
    if (!value) return undefined;

    console.warn(`Unexpected answer_selection_mode payload for message ${rowId}.`, value);
    return undefined;
  }

  private parseStringArrayColumn(
    value: string | null,
    fieldName: string,
    rowId: Uuid,
  ): string[] | undefined {
    const parsedValue = this.db.parseJsonColumn(value, fieldName, rowId);
    if (parsedValue === undefined) {
      return undefined;
    }

    if (Array.isArray(parsedValue) && parsedValue.every((item) => typeof item === 'string')) {
      return parsedValue;
    }

    console.warn(`Unexpected ${fieldName} payload for message ${rowId}.`, parsedValue);
    return undefined;
  }

  private parseAttachmentColumn(
    value: string | null,
    fieldName: string,
    rowId: Uuid,
  ): AttachmentPayload | undefined {
    const parsedValue = this.db.parseJsonColumn(value, fieldName, rowId);
    if (parsedValue === undefined) {
      return undefined;
    }

    if (isAttachmentPayload(parsedValue)) {
      return parsedValue;
    }

    console.warn(`Unexpected ${fieldName} payload for message ${rowId}.`, parsedValue);
    return undefined;
  }
}

export const messageService = new MessageService(dbService);
