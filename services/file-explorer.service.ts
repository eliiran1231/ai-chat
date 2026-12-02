import { mkdir, open, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { ListedFile } from '../shared/files/ListedFile.js';
import type { ReadChatFileChunk } from '../shared/files/ReadChatFileChunk.js';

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
      return { bytes: bytes.subarray(0, bytesRead), done: bytesRead === 0 };
    } finally {
      await file.close();
    }
  }

  async writeFile(
    endPath: string,
    name: string,
    bytes: Uint8Array,
    signal: AbortSignal,
  ): Promise<void> {
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\u0000-\u001f/\\]/.test(name) ||
      !(bytes instanceof Uint8Array)
    )
      throw new Error('Invalid attachment');

    const buffer = Buffer.from(bytes);
    await this.createDirectory(endPath);
    await writeFile(path.join(endPath, name), buffer, { flag: 'wx', signal });
  }

  async createDirectory(directoryPath: string): Promise<void> {
    await mkdir(directoryPath, { recursive: true });
  }

  async deleteDirectory(directoryPath: string): Promise<void> {
    try {
      await rm(directoryPath, { recursive: true });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
  }

  async deleteFile(filePath: string): Promise<void> {
    await rm(filePath, { force: true });
    try {
      await this.deleteDirectory(path.dirname(filePath));
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOTEMPTY')) {
        throw error;
      }
    }
  }

  async listDirectories(directoryPath: string): Promise<string[]> {
    try {
      const entries = await readdir(directoryPath, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(directoryPath, entry.name));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
  }

  async listFiles(baseChatDirectoryFiles: string): Promise<ListedFile[]> {
    const directories = await this.listDirectories(baseChatDirectoryFiles);
    const files: ListedFile[] = [];
    for (const directoryPath of directories) {
      const entries = await readdir(directoryPath, {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        files.push({
          fileDirectoryId: path.basename(directoryPath),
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
