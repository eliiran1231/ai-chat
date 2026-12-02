import { inject, Injectable } from '@angular/core';
import { ElectronService } from './electron.service';
import { FILE_CHANNELS } from '../../shared/files/Constants';
import type { DeleteAttachmentRequest } from '../../shared/attachments/DeleteAttachmentRequest';
import type { ListedFile } from '../../shared/files/ListedFile';
import type { ReadChatFileChunk } from '../../shared/files/ReadChatFileChunk';
import type { ReadAttachmentRequest } from '../../shared/attachments/ReadAttachmentRequest';
import type { SaveAttachmentRequest } from '../../shared/attachments/SaveAttachmentRequest';
import { Uuid } from '../../shared/Uuid';


@Injectable({ providedIn: 'root' })
export class AttachmentService {
  private readonly electronService = inject(ElectronService);

  async saveAttachment(file: File, chatId: Uuid, attachmentId: Uuid): Promise<string> {
    const request: SaveAttachmentRequest = {
      chatId,
      attachmentId,
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
    return this.electronService.invoke<string>(FILE_CHANNELS.save, request);
  }

  async cancelAttachment(chatId: string, attachmentID: string): Promise<void> {
    const request: DeleteAttachmentRequest = { chatId, attachmentID };
    return this.electronService.invoke<void>(FILE_CHANNELS.cancel, request);
  }

  async listAttachments(chatId: string): Promise<ListedFile[]> {
    return this.electronService.invoke<ListedFile[]>(FILE_CHANNELS.list, chatId);
  }

  async readAttachment(chatId: string, attachmentID: string): Promise<ReadableStream<Uint8Array>> {
    let offset = 0;
    let cancelled = false;

    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          const request: ReadAttachmentRequest = { chatId, attachmentID, offset };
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
