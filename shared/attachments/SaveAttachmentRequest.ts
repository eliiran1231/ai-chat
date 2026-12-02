import { Uuid } from "../Uuid.js";

export interface SaveAttachmentRequest {
  attachmentId: Uuid;
  chatId: Uuid;
  name: string;
  type: string;
  bytes: Uint8Array;
}
