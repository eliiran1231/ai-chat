export class AgentLifecycleError extends Error {
  constructor(readonly hook: 'init' | 'destroy', cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Agent ' + hook + ' failed.', { cause });
  }
}
