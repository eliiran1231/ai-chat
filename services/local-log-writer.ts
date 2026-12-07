import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_PENDING = 1024;
const WRITE_BATCH_SIZE = 64;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const ARCHIVES = 4;

export class LocalLogWriter {
  private readonly pending: string[] = [];
  private draining?: Promise<void>;
  private size?: number;
  private lastWarning = -Infinity;

  constructor(
    private readonly directory: string,
    private readonly maxFileBytes = MAX_FILE_BYTES,
  ) {}

  write(line: string): void {
    if (this.pending.length >= MAX_PENDING) {
      this.warn('Local logging queue full. Records dropped.');
      return;
    }
    this.pending.push(line);
    this.draining ??= this.drain();
  }

  async flush(): Promise<void> {
    // The writer can start another drain while an earlier flush is awaiting I/O.
    while (this.draining) await this.draining;
  }

  private async drain(): Promise<void> {
    while (this.pending.length) {
      const batch = this.pending.splice(0, WRITE_BATCH_SIZE);
      try {
        await this.appendBatch(batch);
      } catch {
        this.size = undefined;
        this.warn('Failed to write local application logs.');
      }
    }
    this.draining = undefined;
  }

  private async appendBatch(batch: string[]): Promise<void> {
    const active = this.file(0);
    if (this.size === undefined) {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      try {
        this.size = (await stat(active)).size;
      } catch (error) {
        if (!missingFile(error)) throw error;
        this.size = 0;
      }
    }

    let chunk = '';
    let chunkSize = 0;
    for (const line of batch) {
      const length = Buffer.byteLength(line);
      if (length > this.maxFileBytes) continue;
      if (this.size + chunkSize + length > this.maxFileBytes) {
        if (chunk) await appendFile(active, chunk, { mode: 0o600 });
        await this.rotate();
        this.size = 0;
        chunk = '';
        chunkSize = 0;
      }
      chunk += line;
      chunkSize += length;
    }
    if (chunk) await appendFile(active, chunk, { mode: 0o600 });
    this.size += chunkSize;
  }

  private async rotate(): Promise<void> {
    await rm(this.file(ARCHIVES), { force: true });
    for (let index = ARCHIVES - 1; index >= 0; index--) {
      try {
        await rename(this.file(index), this.file(index + 1));
      } catch (error) {
        if (!missingFile(error)) throw error;
      }
    }
  }

  private file(index: number): string {
    return join(this.directory, index === 0 ? 'application.jsonl' : `application.${index}.jsonl`);
  }

  private warn(message: string): void {
    if (Date.now() - this.lastWarning < 60_000) return;
    this.lastWarning = Date.now();
    console.warn(message);
  }
}

function missingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
