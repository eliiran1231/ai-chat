import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogRecord } from '../../interfaces/logger/LogRecord.ts';
import { LoggerService } from '../../services/logger.service.ts';
import { EXPORT_BATCH_LIMIT, EXPORT_QUEUE_LIMIT, OtlpLogs } from '../../services/otlp-logs.ts';

interface Request {
  path?: string;
  type?: string;
  body: Buffer;
}

async function listen(reply: (response: ServerResponse, request: IncomingMessage, index: number) => void) {
  const requests: Request[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({ path: request.url, type: request.headers['content-type'], body: Buffer.concat(chunks) });
      reply(response, request, requests.length);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a loopback TCP address.');
  return {
    endpoint: `http://127.0.0.1:${address.port}/v1/logs`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

const session = { version: '1.2.3', environment: 'test', sessionId: 'otlp-test-session' };
const logRecord = (id: number): LogRecord => ({
  ...session,
  event: 'app.started',
  severity: 'INFO',
  message: `test-record-${id}.`,
  timestamp: new Date().toISOString(),
  source: 'electron.lifecycle',
  attributes: {},
});

describe('OTLP HTTP logging', () => {
  const servers: Awaited<ReturnType<typeof listen>>[] = [];
  const exporters: OtlpLogs[] = [];
  let directory: string;
  let logger: LoggerService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ai-chat-otlp-'));
    logger = new LoggerService();
  });

  afterEach(async () => {
    await logger.shutdown();
    await Promise.all(exporters.splice(0).map((exporter) => exporter.shutdown()));
    await Promise.all(servers.splice(0).map((server) => server.close()));
    await rm(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  async function receiver(reply: Parameters<typeof listen>[0]) {
    const server = await listen(reply);
    servers.push(server);
    return server;
  }

  function exporter(endpoint: string, onFailure: () => void, exportTimeoutMs = 1500, exportIntervalMs = 100) {
    const logs = new OtlpLogs({ endpoint, exportIntervalMs, exportTimeoutMs }, session, onFailure);
    exporters.push(logs);
    return logs;
  }

  it('batches records, sends protobuf and resource attributes, and drains on shutdown', async () => {
    const target = await receiver((response) => response.end());
    const failed = vi.fn();
    const logs = exporter(new URL('/proxy/', target.endpoint).href, failed);
    logs.emit(logRecord(1));
    logs.emit(logRecord(2));
    await logs.shutdown();
    expect(failed).not.toHaveBeenCalled();
    expect(target.requests).toHaveLength(1);
    expect(target.requests[0]).toMatchObject({ path: '/proxy/v1/logs', type: 'application/x-protobuf' });
    const payload = target.requests[0].body.toString('utf8');
    for (const value of ['ai-chat', 'service.version', '1.2.3', 'deployment.environment',
      'otlp-test-session', 'process.runtime.name', 'Electron', 'os.type', 'app.started', 'INFO',
      'test-record-1.', 'test-record-2.']) {
      expect(payload).toContain(value);
    }
    logs.emit(logRecord(3));
    await logs.shutdown();
    expect(target.requests).toHaveLength(1);
  });

  it('retries a transient HTTP response with backoff', async () => {
    const times: number[] = [];
    const target = await receiver((response, _request, index) => {
      times.push(Date.now());
      response.statusCode = index === 1 ? 503 : 200;
      response.end();
    });
    const failed = vi.fn();
    const logs = exporter(target.endpoint, failed, 3000);
    logs.emit(logRecord(17));
    await logs.shutdown();
    expect(target.requests).toHaveLength(2);
    expect(target.requests[0].body).toEqual(target.requests[1].body);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(700);
    expect(failed).not.toHaveBeenCalled();
  });

  it('exports the next batch through the same logger after a timeout', async () => {
    let ready = false;
    const target = await receiver((response) => {
      if (ready) response.end();
    });
    const failed = vi.fn();
    const logs = exporter(target.endpoint, failed, 150);
    logs.emit(logRecord(21));
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(target.requests).toHaveLength(1);

    ready = true;
    logs.emit(logRecord(23));
    await logs.shutdown();
    expect(target.requests).toHaveLength(2);
    expect(target.requests[1].body.toString()).toContain('test-record-23.');
    expect(failed).toHaveBeenCalledOnce();
  });

  it('enforces the deadline even when the receiver keeps sending data', async () => {
    const target = await receiver((response) => {
      const interval = setInterval(() => response.write(' '), 25);
      const end = setTimeout(() => response.end(), 750);
      response.on('close', () => {
        clearInterval(interval);
        clearTimeout(end);
      });
    });
    const failed = vi.fn();
    const logs = exporter(target.endpoint, failed, 200);
    logs.emit(logRecord(24));
    await logs.shutdown();
    expect(target.requests).toHaveLength(1);
    expect(failed).toHaveBeenCalledOnce();
  });

  it('reports permanent failures without exposing the response', async () => {
    const target = await receiver((response) => {
      response.statusCode = 400;
      response.end('private-server-response');
    });
    const failed = vi.fn();
    const logs = exporter(target.endpoint, failed);
    logs.emit(logRecord(22));
    await logs.shutdown();
    expect(failed).toHaveBeenCalledExactlyOnceWith();
    expect(target.requests).toHaveLength(1);
  });

  it('bounds the in-flight batch and pending queue during a burst', async () => {
    const target = await receiver((response) => response.end());
    const logs = exporter(target.endpoint, vi.fn(), 1500, 60_000);
    for (let i = 0; i < 1000; i++) logs.emit(logRecord(i));
    await logs.shutdown();
    expect(target.requests).toHaveLength((EXPORT_QUEUE_LIMIT + EXPORT_BATCH_LIMIT) / EXPORT_BATCH_LIMIT);
    const count = target.requests.reduce((total, request) =>
      total + (request.body.toString('utf8').match(/test-record-\d+\./g)?.length ?? 0), 0);
    expect(count).toBe(EXPORT_QUEUE_LIMIT + EXPORT_BATCH_LIMIT);
  });

  it('keeps a remote-only installation ID across upgrades and separates user data folders', async () => {
    const target = await receiver((response) => response.end());
    async function launch(userData: string, version: string) {
      logger = new LoggerService();
      await logger.initialize({ userData, version, environment: 'test', remote: { endpoint: target.endpoint } });
      logger.info('app.started');
      await logger.shutdown();
      const id = await readFile(join(userData, 'telemetry-installation-id'), 'utf8');
      expect(id).toMatch(/^[a-f0-9-]{36}$/);
      const payload = target.requests.at(-1)!.body.toString('utf8');
      expect(payload).toContain('app.installation.id');
      expect(payload).toContain(id);
      expect(await readFile(join(userData, 'logs', 'application.jsonl'), 'utf8')).not.toContain(id);
      return id;
    }
    const id = await launch(directory, '1.0.0');
    expect(await launch(directory, '2.0.0')).toBe(id);
    expect(await launch(join(directory, 'other'), '2.0.0')).not.toBe(id);
  });

  it('exports without an installation ID if its file is invalid', async () => {
    const target = await receiver((response) => response.end());
    await writeFile(join(directory, 'telemetry-installation-id'), 'private contents');
    await logger.initialize({
      userData: directory, version: '1', environment: 'test', remote: { endpoint: target.endpoint },
    });
    logger.info('app.started');
    await logger.shutdown();
    const payload = target.requests[0].body.toString('utf8');
    expect(payload).toContain('app.started');
    expect(payload).not.toContain('app.installation.id');
    expect(payload).not.toContain('private contents');
  });

  it('reports failed exports through local logs only', async () => {
    const target = await receiver((response) => {
      response.statusCode = 400;
      response.end('private response');
    });
    await logger.initialize({
      userData: directory,
      remote: { endpoint: target.endpoint, exportIntervalMs: 100, exportTimeoutMs: 300 },
      version: '1',
      environment: 'test',
    });
    logger.info('app.started');
    await logger.shutdown();

    expect(target.requests).toHaveLength(1);
    const local = await readFile(join(directory, 'logs', 'application.jsonl'), 'utf8');
    expect(local).toContain('logging.export_failed');
    expect(local).not.toContain('private response');
  });

  it('keeps the startup configuration for the lifetime of the logger', async () => {
    const target = await receiver((response) => response.end());
    const options = { userData: directory, version: '1', environment: 'test' };
    const enabled = { ...options, remote: { endpoint: target.endpoint } };
    await logger.initialize(options);
    await logger.initialize(enabled);
    logger.info('app.started');
    await logger.shutdown();
    expect(target.requests).toHaveLength(0);
    await expect(readFile(join(directory, 'telemetry-installation-id'))).rejects.toMatchObject({ code: 'ENOENT' });

    logger = new LoggerService();
    await logger.initialize(enabled);
    logger.info('app.started');
    await logger.shutdown();
    expect(target.requests).toHaveLength(1);
  });

  it('rejects endpoints that are unsuitable for the OTLP HTTP transport', () => {
    for (const endpoint of ['file:///temp/logs', 'https://name:password@example.com/',
      'https://example.com/?key=private', 'https://example.com/#fragment', '']) {
      expect(() => exporter(endpoint, vi.fn())).toThrow();
    }
    expect(() => exporter('http://localhost:4318', vi.fn(), 0)).toThrow();
  });

  it('rejects ambient exporter headers before creating the transport', () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_LOGS_HEADERS', 'Authorization=secret');
    expect(() => exporter('http://localhost:4318/v1/logs', vi.fn()))
      .toThrow('Ambient OTLP transport settings are unsupported.');
  });
});
