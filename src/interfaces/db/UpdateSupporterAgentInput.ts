import type { Uuid } from '../../../shared/Uuid';

export interface UpdateSupporterAgentInput {
  chatId: Uuid;
  agentName: string;
}
