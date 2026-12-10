import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const MAX_PENDING = 1024;
const WRITE_BATCH_SIZE = 64;
const WRITE_RETRY_DELAY_MS = 100;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const ARCHIVES = 4;

export class LocalLogWriter {
  private readonly pending: string[] = [];
  private draining?: Promise<void>;
  private size?: number;
  private readonly lastWarnings = new Map<string, number>();

  constructor(
    private readonly directory: string,
    private readonly maxFileBytes = MAX_FILE_BYTES,
  ) {}

  write(line: string): void {
    if (Buffer.byteLength(line) > this.maxFileBytes) return;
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
    let retrying = false;
    let limit = 0;
    while (this.pending.length) {
      if (!retrying) limit = Math.min(this.pending.length, WRITE_BATCH_SIZE);
      let count = limit;
      try {
        const size = await this.prepareFile();
        let chunk = '';
        let chunkSize = 0;
        count = 0;
        for (const line of this.pending.slice(0, limit)) {
          const length = Buffer.byteLength(line);
          if (size + chunkSize + length > this.maxFileBytes) break;
          chunk += line;
          chunkSize += length;
          count++;
        }
        await appendFile(this.file(0), chunk, { mode: 0o600 });
        this.size = size + chunkSize;
      } catch {
        this.size = undefined;
        if (!retrying) {
          limit = count;
          retrying = true;
          await delay(WRITE_RETRY_DELAY_MS);
          continue;
        }
        this.warn('Failed to write local application logs after retry. Records dropped.');
      }
      this.pending.splice(0, count);
      retrying = false;
    }
    this.draining = undefined;
  }

  private async prepareFile(): Promise<number> {
    if (this.size === undefined) {
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      try {
        this.size = (await stat(this.file(0))).size;
      } catch (error) {
        if (!missingFile(error)) throw error;
        this.size = 0;
      }
    }

    if (this.size + Buffer.byteLength(this.pending[0]) > this.maxFileBytes) {
      await this.rotate();
      this.size = 0;
    }
    return this.size;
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
    const now = Date.now();
    if (now - (this.lastWarnings.get(message) ?? -Infinity) < 60_000) return;
    this.lastWarnings.set(message, now);
    console.warn(message);
  }
}

function missingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
