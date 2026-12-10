export class AgentResponseDeliveryError extends Error {
  constructor() {
    super('Agent response could not be sent.');
  }
}
