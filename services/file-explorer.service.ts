import type { Dirent } from 'node:fs';
import { mkdir, open, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { ListedChatFile, ReadChatFileChunk } from '../shared/files/ChatFile.js';

export class FileExplorerService {
  constructor() {}

  async readFile(filePath: string, offset = 0): Promise<ReadChatFileChunk> {
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new Error('Invalid file offset.');
    }
    const file = await open(filePath, 'r');
    try {
      const bytes = new Uint8Array(64 * 1024);
      const { bytesRead } = await file.read(bytes, 0, bytes.byteLength, offset);
      // A zero-byte read marks EOF, including for empty files and exact chunk multiples.
      return { bytes: bytes.subarray(0, bytesRead), done: bytesRead === 0 };
    } finally {
      // Each IPC request owns its handle, so cancellation needs no separate close message.
      await file.close();
    }
  }

  async writeFile(endPath: string, name: string, bytes: Uint8Array): Promise<void> {
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\u0000-\u001f/\\]/.test(name) ||
      !(bytes instanceof Uint8Array)
    )
      throw new Error('Invalid attachment or attachment exceeds the 25 MB limit.');

    const buffer = Buffer.from(bytes);
    try {
      await this.createDirectoies(endPath);
      await writeFile(path.join(endPath, name), buffer, { flag: 'wx' });
    } catch (error) {
      throw new Error('directories and files didnt created');
    }
  }

  private async createDirectoies(endPath: string): Promise<void> {
    try {
      await mkdir(endPath, {
        recursive: true,
      });
    } catch (error) {
      const alreadyExists = error instanceof Error && 'code' in error && error.code === 'EEXIST';
      if (!alreadyExists) {
        throw error;
      }
    }
  }

  async deleteFile(filePath: string): Promise<void> {
    await rm(filePath, { force: true });
    try {
      await rmdir(path.dirname(filePath));
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          'code' in error &&
          (error.code === 'ENOENT' || error.code === 'ENOTEMPTY')
        )
      )
        throw error;
    }
  }

  async listFiles(baseChatDirectoryFiles: string): Promise<ListedChatFile[]> {
    let directories: Dirent[];
    try {
      directories = await readdir(baseChatDirectoryFiles, {
        withFileTypes: true,
      });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const files: ListedChatFile[] = [];
    for (const directory of directories) {
      if (!directory.isDirectory()) continue;
      const directoryPath = path.join(baseChatDirectoryFiles, directory.name);
      const entries = await readdir(directoryPath, {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        files.push({
          fileDirectoryId: directory.name,
          directoryPath,
          filePath: path.join(directoryPath, entry.name),
          name: entry.name,
        });
      }
    }
    return files;
  }
}

export const fileExplorerService = new FileExplorerService();
