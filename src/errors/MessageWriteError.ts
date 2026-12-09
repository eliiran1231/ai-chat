export class MessageWriteError extends Error {
  constructor() {
    super('Electron could not persist the message.');
  }
}
