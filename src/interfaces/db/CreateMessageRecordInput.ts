import type { MessageSenderRecord } from '../../../shared/messages/MessageSenderRecord.js';
import type { Attachment, MessageType } from '../../classes/Message';
import type { AnswerSelectionMode } from '../../classes/Question';
import type { Uuid } from '../../../shared/Uuid.js';
import type { ValidatorSpec } from '../validation/ValidatorSpec';
import type { MessageStatus } from '../../enums/MessagesStatus';

export interface CreateMessageRecordInput {
  id?: Uuid;
  chatId: Uuid;
  from?: MessageSenderRecord;
  messageType?: MessageType;
  value: string;
  tag?: string;
  time: string;
  editedAt?: string;
  status: MessageStatus;
  editable: boolean;
  deletable: boolean;
  attachment?: Attachment;
  possibleAnswers?: string[];
  answerSelectionMode?: AnswerSelectionMode;
  validatorSpec?: ValidatorSpec;
  validationErrorMessage?: string;
}
