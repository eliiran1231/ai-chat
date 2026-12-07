import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogEntry, normalizeLogError } from '../../shared/logging/log-entry.ts';
import { LocalLogWriter } from '../../services/local-log-writer.ts';
import { LoggerService, type LogRecord } from '../../services/logger.service.ts';
import { loadMonitoringConfig, parseMonitoringConfig } from '../../services/monitoring-config.ts';

describe('structured logging', () => {
  let directory: string;
  let logger: LoggerService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ai-chat-logs-'));
    logger = new LoggerService();
  });

  afterEach(async () => {
    await logger.shutdown();
    await rm(directory, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('persists renderer and main entries in one schema and flushes them on shutdown', async () => {
    const configPath = join(directory, 'values.json');
    await writeFile(configPath, '{"logging":false}');
    await logger.initialize({ userData: directory, configPath, version: '1.2.3', environment: 'test' });
    logger.debug('Application started.');
    logger.info('Attachment saved.', { operation: 'save', sizeBytes: 123 });
    logger.warn('Invalid persisted database field.', { field: 'sender' });
    logger.error('Database initialization failed.', new TypeError('secret=ABC123'));
    const rendererEntry = createLogEntry('INFO', 'Agent execution completed.', {
      agent: 'AiAgent',
      durationMs: 12,
      correlationId: 'f9c535b9-9100-4d73-9e03-813d1035f2a8',
    })!;
    logger.writeRendererBatch([rendererEntry]);
    await logger.shutdown();

    const file = join(directory, 'logs', 'application.jsonl');
    const contents = await readFile(file, 'utf8');
    const records: LogRecord[] = contents.trim().split('\n').map((line) => JSON.parse(line));
    expect(records.map((record) => record.severity)).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR', 'INFO']);
    expect(records[1]).toMatchObject({
      message: 'Attachment saved.',
      event: 'attachment.saved',
      attributes: { operation: 'save', sizeBytes: 123 },
      source: 'electron.attachment',
      version: '1.2.3',
      environment: 'test',
    });
    expect(records[3].error).toMatchObject({ name: 'TypeError', message: 'Operation raised a type error.' });
    expect(records[4]).toMatchObject({ source: 'angular.agent', attributes: rendererEntry.attributes });
    expect(new Set(records.map((record) => record.sessionId)).size).toBe(1);
    expect(records[0].sessionId).toMatch(/^[\da-f-]{36}$/);
    expect(new Date(records[0].timestamp).toISOString()).toBe(records[0].timestamp);
    expect(contents).not.toContain('ABC123');

    const next = new LoggerService();
    await next.initialize({ userData: directory, configPath, version: '1.2.3', environment: 'test' });
    next.info('Application started.');
    await next.shutdown();
    const newest = JSON.parse((await readFile(file, 'utf8')).trim().split('\n').at(-1)!);
    expect(newest.sessionId).not.toBe(records[0].sessionId);
  });

  it('normalizes errors and drops private, oversized, circular and unsupported attributes', () => {
    const context = { operation: 'read', token: 'SECRET', agent: 'X'.repeat(5000), sizeBytes: Infinity };
    Object.assign(context, { circular: context });
    Object.defineProperty(context, 'durationMs', { get: () => { throw new Error('getter'); } });
    const error = new TypeError('PRIVATE_PROMPT');
    error.stack = 'TypeError: PRIVATE_PROMPT\n    at example (C:/Users/example/private.csv:24:6)';
    expect(createLogEntry('ERROR', 'Failed to load chats.', context as never, error)).toEqual({
      event: 'ui.chats_load_failed',
      severity: 'ERROR',
      attributes: { operation: 'read' },
      error: {
        name: 'TypeError',
        message: 'Operation raised a type error.',
        stack: 'at <redacted>:24:6',
      },
    });
    expect(normalizeLogError(context)).toEqual({
      name: 'NonError',
      message: 'Operation threw a non-Error value.',
    });
    class ApplicationObject { operation = 'read'; }
    expect(createLogEntry('INFO', 'Application started.', new ApplicationObject() as never)?.attributes).toEqual({});
    expect(createLogEntry('INFO', 'arbitrary message' as never)).toBeUndefined();
  });

  it('rotates by bytes, retains four archives and writes complete JSON lines in order', async () => {
    const writer = new LocalLogWriter(directory, 54);
    for (let index = 0; index < 100; index++) {
      writer.write(JSON.stringify({ index }) + '\n');
    }
    await writer.flush();

    const files = await readdir(directory);
    expect(files).toHaveLength(5);
    const retained: number[] = [];
    for (const file of ['application.4.jsonl', 'application.3.jsonl', 'application.2.jsonl',
      'application.1.jsonl', 'application.jsonl']) {
      const path = join(directory, file);
      expect((await stat(path)).size).toBeLessThanOrEqual(54);
      for (const line of (await readFile(path, 'utf8')).trim().split('\n')) {
        retained.push(JSON.parse(line).index);
      }
    }
    expect(retained).toEqual(Array.from({ length: 100 - retained[0] }, (_, i) => retained[0] + i));
  });

  it('handles filesystem failure and reports it without printing paths or original errors', async () => {
    const file = join(directory, 'not-a-directory');
    await writeFile(file, 'private');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const writer = new LocalLogWriter(file);
    writer.write('{}\n');
    await expect(writer.flush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith('Failed to write local application logs.');
  });

  it('reports invalid config once locally and continues writing', async () => {
    const configPath = join(directory, 'missing.json');
    await logger.initialize({ userData: directory, configPath, version: '1', environment: 'test' });
    await logger.reloadMonitoringConfig();
    logger.info('Application started.');
    await logger.shutdown();
    const contents = await readFile(join(directory, 'logs', 'application.jsonl'), 'utf8');
    expect(contents.match(/logging\.invalid_config/g)).toHaveLength(1);
    expect(contents).toContain('app.started');
  });

  it('defaults safely and accepts only a valid OTLP HTTP configuration', async () => {
    expect(await loadMonitoringConfig(join(directory, 'missing.json'))).toEqual({ invalid: true });
    const path = join(directory, 'values.json');
    await writeFile(path, 'broken JSON');
    expect(await loadMonitoringConfig(path)).toEqual({ invalid: true });
    await writeFile(path, ' '.repeat(8200));
    expect(await loadMonitoringConfig(path)).toEqual({ invalid: true });
    expect(parseMonitoringConfig({ logging: false, endpoint: '' })).toEqual({});
    expect(parseMonitoringConfig({})).toEqual({ invalid: true });
    for (const endpoint of [undefined, 'file:///temp/logs', 'https://name:password@example.com/',
      'https://example.com/?key=private', 'https://example.com/#fragment', '']) {
      expect(parseMonitoringConfig({ logging: true, endpoint })).toEqual({ invalid: true });
    }
    expect(parseMonitoringConfig({ logging: true, endpoint: 'https://example.com', exportIntervalMs: 0 }))
      .toEqual({ invalid: true });
    for (const endpoint of ['https://example.com/proxy', 'https://example.com/proxy/v1/logs/']) {
      expect(parseMonitoringConfig({ logging: true, endpoint })).toEqual({
        remote: { endpoint: 'https://example.com/proxy/v1/logs', exportIntervalMs: 2000, exportTimeoutMs: 3000 },
      });
    }
  });
});
