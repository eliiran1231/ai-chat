import { open } from 'node:fs/promises';

export interface RemoteLoggingConfig {
  endpoint: string;
  exportIntervalMs: number;
  exportTimeoutMs: number;
}

interface MonitoringConfig {
  remote?: RemoteLoggingConfig;
  invalid?: true;
}

const CONFIG_SIZE_LIMIT = 8192;

export function parseMonitoringConfig(value: unknown): MonitoringConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { invalid: true };
  const { logging, endpoint, exportIntervalMs = 2000, exportTimeoutMs = 3000 } =
    value as Record<string, unknown>;
  if (logging === false) return {};
  if (logging !== true || typeof endpoint !== 'string' || endpoint.length > 2048 ||
      !/^https?:\/\//i.test(endpoint) || !validInterval(exportIntervalMs, 100, 60_000) ||
      !validInterval(exportTimeoutMs, 100, 5000)) return { invalid: true };

  try {
    const url = new URL(endpoint);
    if (url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
      return { invalid: true };
    }
    const pathname = url.pathname.replace(/\/+$/, '');
    url.pathname = pathname.endsWith('/v1/logs') ? pathname : `${pathname}/v1/logs`;
    return { remote: { endpoint: url.href, exportIntervalMs, exportTimeoutMs } };
  } catch {
    return { invalid: true };
  }
}

function validInterval(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export async function loadMonitoringConfig(configPath: string): Promise<MonitoringConfig> {
  try {
    const file = await open(configPath, 'r');
    try {
      const buffer = Buffer.alloc(CONFIG_SIZE_LIMIT + 1);
      // Read up to the limit even if the filesystem returns short reads.
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > CONFIG_SIZE_LIMIT) return { invalid: true };
      return parseMonitoringConfig(JSON.parse(buffer.toString('utf8', 0, length).replace(/^\uFEFF/, '')));
    } finally {
      await file.close();
    }
  } catch {
    return { invalid: true };
  }
}
