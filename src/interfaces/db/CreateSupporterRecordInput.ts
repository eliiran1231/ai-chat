import type { Uuid } from '../../../shared/Uuid';

export interface CreateSupporterRecordInput {
  chatId: Uuid;
  agentName: string;
  name?: string;
  expects?: string;
  context?: string;
}
