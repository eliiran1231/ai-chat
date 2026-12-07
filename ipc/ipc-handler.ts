import type { IpcMainInvokeEvent, WebContents } from 'electron';
import type { LogMessage } from '../shared/logging/log-entry.js';
import { loggerService } from '../services/logger.service.js';

export const rendererEntryUrl = new URL('../dist/ai-chat/browser/index.html', import.meta.url).href;

let trustedIpcSender: WebContents | null = null;

export function setTrustedIpcSender(sender: WebContents | null): void {
  trustedIpcSender = sender;
}

type IpcHandler<TArgs extends unknown[], TResult> = (
  event: IpcMainInvokeEvent,
  ...args: TArgs
) => Promise<TResult> | TResult;

export function withIpcErrorHandling<TArgs extends unknown[], TResult>(
  handler: IpcHandler<TArgs, TResult>,
  failureMessage: LogMessage | null = 'IPC handler failed.',
): IpcHandler<TArgs, Promise<TResult>> {
  return async (event, ...args) => {
    try {
      const frame = event.senderFrame;
      if (
        event.sender !== trustedIpcSender ||
        !frame ||
        frame !== event.sender.mainFrame ||
        frame.url.split('#', 1)[0] !== rendererEntryUrl
      ) {
        throw new Error('Untrusted IPC sender.');
      }

      return await handler(event, ...args);
    } catch (error) {
      if (failureMessage) loggerService.error(failureMessage, error);
      throw new Error(error instanceof Error ? error.message : 'Unexpected IPC handler error.');
    }
  };
}
