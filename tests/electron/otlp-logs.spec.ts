import { once } from 'node:events';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoggerService, type LogRecord } from '../../services/logger.service.ts';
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
  let configPath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ai-chat-otlp-'));
    logger = new LoggerService();
    configPath = join(directory, 'values.json');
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

  async function configure(endpoint: string, logging = true) {
    await writeFile(configPath + '.tmp', JSON.stringify({
      logging, endpoint, exportIntervalMs: 100, exportTimeoutMs: 300,
    }));
    await rename(configPath + '.tmp', configPath);
  }

  it('batches records, sends protobuf and resource attributes, and drains on shutdown', async () => {
    const target = await receiver((response) => response.end());
    const failed = vi.fn();
    const logs = exporter(target.endpoint, failed);
    logs.emit(logRecord(1));
    logs.emit(logRecord(2));
    await logs.shutdown();
    expect(failed).not.toHaveBeenCalled();
    expect(target.requests).toHaveLength(1);
    expect(target.requests[0]).toMatchObject({ path: '/v1/logs', type: 'application/x-protobuf' });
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

  it('times out a receiver that does not respond and reports permanent failures', async () => {
    const stalled = await receiver(() => {});
    const failed = vi.fn();
    const logs = exporter(stalled.endpoint, failed, 150);
    logs.emit(logRecord(21));
    await logs.shutdown();
    expect(stalled.requests).toHaveLength(1);
    expect(failed).toHaveBeenCalledOnce();

    const target = await receiver((response) => {
      response.statusCode = 400;
      response.end('private-server-response');
    });
    const permanentlyFailed = vi.fn();
    const other = exporter(target.endpoint, permanentlyFailed);
    other.emit(logRecord(22));
    await other.shutdown();
    expect(permanentlyFailed).toHaveBeenCalledExactlyOnceWith();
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

  it('switches endpoints serially and disables export while continuing local logging', async () => {
    let oldFinished = false;
    const old = await receiver((response) => {
      setTimeout(() => { oldFinished = true; response.end(); }, 70);
    });
    const next = await receiver((response) => response.end());
    await configure(old.endpoint);
    await logger.initialize({ userData: directory, configPath, version: '1', environment: 'test' });
    logger.info('Application started.');
    await configure(next.endpoint);
    await Promise.all([logger.reloadMonitoringConfig(), logger.reloadMonitoringConfig()]);
    expect(oldFinished).toBe(true);

    logger.info('Main window created.');
    await configure(next.endpoint, false);
    await logger.reloadMonitoringConfig();
    logger.info('Application is shutting down.');
    await logger.shutdown();
    expect(old.requests).toHaveLength(1);
    expect(next.requests).toHaveLength(1);
    expect(old.requests[0].body.toString()).toContain('app.started');
    expect(next.requests[0].body.toString()).toContain('window.created');
    const local = await readFile(join(directory, 'logs', 'application.jsonl'), 'utf8');
    expect(local).toContain('app.stopping');
  });

  it('reports failed exports through local logs only', async () => {
    const target = await receiver((response) => {
      response.statusCode = 400;
      response.end('private response');
    });
    await configure(target.endpoint);
    await logger.initialize({ userData: directory, configPath, version: '1', environment: 'test' });
    logger.info('Application started.');
    await logger.shutdown();

    expect(target.requests).toHaveLength(1);
    const local = await readFile(join(directory, 'logs', 'application.jsonl'), 'utf8');
    expect(local).toContain('logging.export_failed');
    expect(local).not.toContain('private response');
  });

  it('picks up developer edits without an explicit reload or restart', async () => {
    const target = await receiver((response) => response.end());
    await configure(target.endpoint, false);
    await logger.initialize({ userData: directory, configPath, version: '1', environment: 'test' });
    const reload = vi.spyOn(logger, 'reloadMonitoringConfig');
    await configure(target.endpoint);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce(), { timeout: 3000 });
    await reload.mock.results[0].value;

    logger.info('Application started.');
    await vi.waitFor(() => expect(target.requests).toHaveLength(1));
  });

  it('rejects ambient exporter headers before creating the transport', () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_LOGS_HEADERS', 'Authorization=secret');
    expect(() => exporter('http://localhost:4318/v1/logs', vi.fn()))
      .toThrow('Ambient OTLP transport settings are unsupported.');
  });
});
