import { isLogEvent, isRendererEvent, type LogEvent } from './log-events.js';

export { describeLogEvent, type LogEvent } from './log-events.js';

export const LOG_BATCH_CHANNEL = 'logging:writeBatch';
export const LOG_BATCH_LIMIT = 32;
export const LOG_SEVERITIES = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type LogSeverity = (typeof LOG_SEVERITIES)[number];

const syncStates = [
  'local-only', 'connecting', 'syncing', 'online',
  'offline', 'blocked', 'error', 'authentication-required',
] as const;

const operations = [
  'read', 'write', 'save', 'cancel',
  'load', 'reset', 'update', 'list',
  'delete', 'send', 'edit',
] as const;

const databaseFields = [
  'attachment', 'avatar', 'sender', 'answer_selection_mode',
  'possible_answers', 'validator_spec',
] as const;

const agentPhases = [
  'respond', 'provider_request', 'response_processing', 'send_response', 'flow_dispatch',
] as const;

const startupStages = [
  'electron_ready', 'logging', 'authentication', 'database',
  'settings', 'ipc', 'window', 'tray',
] as const;

export type AgentExecutionPhase = (typeof agentPhases)[number];
export type StartupStage = (typeof startupStages)[number];

export interface LogAttributes {
  agent?: string;
  agentPhase?: AgentExecutionPhase;
  startupStage?: StartupStage;
  correlationId?: string;
  durationMs?: number;
  sizeBytes?: number;
  count?: number;
  statusCode?: number;
  authenticated?: boolean;
  connected?: boolean;
  blocked?: boolean;
  state?: (typeof syncStates)[number];
  previousState?: (typeof syncStates)[number];
  operation?: (typeof operations)[number];
  field?: (typeof databaseFields)[number];
}

const uuidV4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

type Check = (value: unknown) => boolean;
const oneOf = (values: readonly string[]): Check =>
  (value) => typeof value === 'string' && values.includes(value);

const integer = (min: number, max: number): Check =>
  (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

const isSeverity = oneOf(LOG_SEVERITIES);
const isBoolean: Check = (value) => typeof value === 'boolean';

const attributeChecks: Record<keyof LogAttributes, Check> = {
  agent: (value) => typeof value === 'string' && value.length > 0 && value.length <= 64,
  agentPhase: oneOf(agentPhases),
  startupStage: oneOf(startupStages),
  correlationId: (value) => typeof value === 'string' && value.length === 36 && uuidV4.test(value),
  durationMs: integer(0, 86_400_000),
  sizeBytes: integer(0, Number.MAX_SAFE_INTEGER),
  count: integer(0, 1_000_000),
  statusCode: integer(100, 599),
  authenticated: isBoolean,
  connected: isBoolean,
  blocked: isBoolean,
  state: oneOf(syncStates),
  previousState: oneOf(syncStates),
  operation: oneOf(operations),
  field: oneOf(databaseFields),
};
const attributeKeys = Object.keys(attributeChecks) as (keyof LogAttributes)[];

const errorMessages = {
  Error: 'Operation raised an error.',
  TypeError: 'Operation raised a type error.',
  RangeError: 'Operation raised a range error.',
  SyntaxError: 'Operation raised a syntax error.',
  ReferenceError: 'Operation raised a reference error.',
  AbortError: 'Operation was aborted.',
  TimeoutError: 'Operation timed out.',
  HttpErrorResponse: 'HTTP request failed.',
  NonError: 'Operation threw a non-Error value.',
} as const;
type ErrorName = keyof typeof errorMessages;
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;

export interface LogError {
  name: ErrorName;
  message: (typeof errorMessages)[ErrorName];
  stack?: string;
}

export interface LogEntry {
  event: LogEvent;
  severity: LogSeverity;
  attributes: LogAttributes;
  error?: LogError;
}

// Read data properties without invoking user-defined getters.
function ownValue(object: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(object, key)?.value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  let count = 0;
  for (const key in value) {
    if (++count > allowed.length || !allowed.includes(key)) return false;
    if (!Object.hasOwn(value, key)) return false;
  }
  return true;
}

function isErrorName(value: unknown): value is ErrorName {
  return typeof value === 'string' && Object.hasOwn(errorMessages, value);
}

function redactedStack(error: Error): string | undefined {
  const stackDescriptor = Object.getOwnPropertyDescriptor(error, 'stack');
  const rawStack: unknown = nativeStackGetter && stackDescriptor?.get === nativeStackGetter
    ? nativeStackGetter.call(error)
    : stackDescriptor?.value;
  if (typeof rawStack !== 'string') return undefined;

  // Keep only source positions. Messages, names and paths can contain private data.
  const frames = rawStack.slice(0, 4096).split('\n').slice(1, 9);
  const positions: string[] = [];
  for (const frame of frames) {
    const position = /^\s+at .+:(\d{1,7}):(\d{1,7})\)?\r?$/.exec(frame);
    if (position) positions.push(`at <redacted>:${position[1]}:${position[2]}`);
  }
  return positions.join('\n') || undefined;
}

export function normalizeLogError(error: unknown): LogError {
  let name: ErrorName = 'NonError';
  let stack: string | undefined;

  try {
    if (error instanceof Error) name = 'Error';
    if (typeof error === 'object' && error !== null) {
      const candidate = ownValue(error, 'name') ?? ownValue(Object.getPrototypeOf(error) ?? {}, 'name');
      if (isErrorName(candidate)) name = candidate;
      if (error instanceof Error) stack = redactedStack(error);
    }
  } catch {
    // A proxy or throwing accessor can prevent inspection.
  }

  return { name, message: errorMessages[name], ...(stack && { stack }) };
}

function collectAttributes(context: unknown): LogAttributes {
  const attributes: LogAttributes = {};
  try {
    if (!isPlainObject(context)) return attributes;
    for (const key of attributeKeys) {
      const value = ownValue(context, key);
      if (attributeChecks[key](value)) Object.assign(attributes, { [key]: value });
    }
  } catch {
    // Keep any attributes already read if inspection fails.
  }
  return attributes;
}

export function createLogEntry(
  severity: LogSeverity,
  event: LogEvent,
  context?: LogAttributes,
  error?: unknown,
): LogEntry | undefined {
  if (!isLogEvent(event)) return undefined;

  const entry: LogEntry = { event, severity, attributes: collectAttributes(context) };
  if (error !== undefined) entry.error = normalizeLogError(error);
  return entry;
}

function isRedactedStack(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 256) return false;
  const frames = value.split('\n');
  return frames.length <= 8 && frames.every((frame) => /^at <redacted>:\d{1,7}:\d{1,7}$/.test(frame));
}

function isLogError(value: unknown): value is LogError {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['name', 'message', 'stack'])) return false;

  const { name, message, stack } = value;
  if (!isErrorName(name) || message !== errorMessages[name]) return false;
  return stack === undefined || isRedactedStack(stack);
}

// Renderer batches must already be sanitized. Reject the entire batch on any invalid field.
function validRendererEntry(value: unknown): value is LogEntry {
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['event', 'severity', 'attributes', 'error'])) return false;

  const { event, severity, attributes, error } = value;
  return isRendererEvent(event)
    && isSeverity(severity)
    && validAttributes(attributes)
    && (error === undefined || isLogError(error));
}

function validAttributes(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  for (const key in value) {
    if (!Object.hasOwn(attributeChecks, key)) return false;
    const check = attributeChecks[key as keyof LogAttributes];
    if (!check(ownValue(value, key))) return false;
  }
  return true;
}

export function isRendererLogBatch(value: unknown): value is LogEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > LOG_BATCH_LIMIT) return false;
  if (Object.keys(value).length !== value.length) return false;
  for (let index = 0; index < value.length; index++) {
    if (!validRendererEntry(value[index])) return false;
  }
  return true;
}
