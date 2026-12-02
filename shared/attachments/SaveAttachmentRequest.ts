export interface SaveAttachmentRequest {
  chatId: string;
  name: string;
  type: string;
  bytes: Uint8Array;
}
