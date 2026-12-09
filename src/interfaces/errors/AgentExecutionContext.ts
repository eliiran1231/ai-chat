import type { AgentExecutionPhase } from '../../../shared/logging/log-entry';

export interface AgentExecutionContext {
  readonly agent: string;
  readonly correlationId: string;
  phase: AgentExecutionPhase;
}
