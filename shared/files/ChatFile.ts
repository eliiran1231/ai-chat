export const FILE_CHANNELS = {
  save: 'files:save',
  list: 'files:list',
  read: 'files:read',
  cancel: 'files:cancel',
} as const;

export interface chatFileData {
  filePath: string;
  name: string;
  type: string;
  size: number;
  createdAt: string;
}

export interface ListedChatFile {
  fileDirectoryId: string;
  directoryPath: string;
  filePath: string;
  name: string;
}

export interface SavedChatFile {
  fileDirectoryId: string;
  filePath: string;
  chatId: string;
  name: string;
  type: string;
  size: number;
  createdAt: string;
}

export interface SaveChatFileRequest {
  chatId: string;
  name: string;
  type: string;
  bytes: Uint8Array;
}

export interface DeleteFileRequest {
  chatId: string;
  attachmentID: string;
}

export interface ReadChatFileResult {
  file: SavedChatFile;
  bytes: Uint8Array;
}

export interface ReadChatFileRequest {
  chatId: string;
  attachmentID: string;
  offset: number;
}

export interface ReadChatFileChunk {
  bytes: Uint8Array;
  done: boolean;
}

export const CURRENT_FILE_SYMBOL = 'current';
