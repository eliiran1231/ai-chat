import { inject, Injectable } from '@angular/core';
import { ElectronService } from './electron.service';
import {
  FILE_CHANNELS,
  type DeleteFileRequest,
  type ListedChatFile,
  type ReadChatFileChunk,
  type ReadChatFileRequest,
  type SavedChatFile,
  type SaveChatFileRequest,
} from '../../shared/files/ChatFile';

export type { SavedChatFile } from '../../shared/files/ChatFile';

@Injectable({ providedIn: 'root' })
export class AttachmentService {
  private readonly electronService = inject(ElectronService);

  async saveAttachment(file: File, chatId: string): Promise<string> {
    const request: SaveChatFileRequest = {
      chatId,
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
    return this.electronService.invoke<string>(FILE_CHANNELS.save, request);
  }

  async cancelAttachment(chatId: string, attachmentID: string): Promise<void> {
    const request: DeleteFileRequest = { chatId, attachmentID };
    return this.electronService.invoke<void>(FILE_CHANNELS.cancel, request);
  }

  async listAttachments(chatId: string): Promise<ListedChatFile[]> {
    return this.electronService.invoke<ListedChatFile[]>(FILE_CHANNELS.list, chatId);
  }

  async readAttachment(chatId: string, attachmentID: string): Promise<ReadableStream<Uint8Array>> {
    let offset = 0;
    let cancelled = false;

    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          const request: ReadChatFileRequest = { chatId, attachmentID, offset };
          const chunk = await this.electronService.invoke<ReadChatFileChunk>(
            FILE_CHANNELS.read,
            request,
          );
          // An in-flight IPC read may finish after the consumer cancels.
          if (cancelled) return;

          if (chunk.bytes.byteLength > 0) {
            offset += chunk.bytes.byteLength;
            controller.enqueue(chunk.bytes);
          }
          if (chunk.done) controller.close();
        },
        cancel: () => {
          cancelled = true;
        },
      },
      // Read only when the consumer requests another chunk.
      { highWaterMark: 0 },
    );
  }
}
