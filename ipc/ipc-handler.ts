import type { IpcMainInvokeEvent, WebContents } from 'electron';
import type { LogEvent } from '../shared/logging/log-entry.js';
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
  failureEvent: LogEvent | null = 'ipc.failed',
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
      if (failureEvent && !(error instanceof Error && error.name === 'AbortError')) {
        loggerService.error(failureEvent, error);
      }
      throw error instanceof Error ? error : new Error('Unexpected IPC handler error.', { cause: error });
    }
  };
}
