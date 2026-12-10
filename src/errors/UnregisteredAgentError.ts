export class UnregisteredAgentError extends Error {
  constructor() {
    super('Agent is not registered.');
  }
}
