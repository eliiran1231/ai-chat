import type { MessageSenderRecord } from '../../shared/messages/MessageSenderRecord.js';
import type { Uuid } from '../../shared/Uuid.js';
import type { AnswerSelectionMode } from './AnswerSelectionMode.js';
import type { AttachmentPayload } from './AttachmentPayload.js';
import type { MessageStatus } from './MessageStatus.js';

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
