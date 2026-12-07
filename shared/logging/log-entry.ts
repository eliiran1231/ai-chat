export const LOG_BATCH_CHANNEL = 'logging:writeBatch';
export const LOG_BATCH_LIMIT = 32;
export const LOG_SEVERITIES = ['DEBUG', 'INFO', 'WARN', 'ERROR'] as const;
export type LogSeverity = (typeof LOG_SEVERITIES)[number];

// These messages are code-owned. The wire format carries only their identifiers.
const events = {
  'app.started': ['Application started.', 'electron.lifecycle'],
  'app.startup_failed': ['Application startup failed.', 'electron.lifecycle'],
  'app.stopping': ['Application is shutting down.', 'electron.lifecycle'],
  'window.created': ['Main window created.', 'electron.window'],
  'window.failed': ['Main window failed to open.', 'electron.window'],
  'window.renderer_gone': ['Main window renderer exited unexpectedly.', 'electron.window'],
  'settings.load_failed': ['Failed to load app settings. Using defaults.', 'electron.settings'],
  'settings.save_failed': ['Failed to persist app settings.', 'electron.settings'],
  'ipc.failed': ['IPC handler failed.', 'electron.ipc'],
  'ipc.auth_failed': ['Authentication IPC failed.', 'electron.ipc'],
  'ipc.sync_failed': ['Sync IPC failed.', 'electron.ipc'],
  'ipc.attachment_failed': ['Attachment IPC failed.', 'electron.ipc'],
  'logging.invalid_config': ['Monitoring configuration is missing or invalid. Remote logging is disabled.', 'electron.logging'],
  'logging.export_init_failed': ['Could not initialize remote logging.', 'electron.logging'],
  'logging.export_failed': ['OTLP log export failed.', 'electron.logging'],
  'logging.export_stop_failed': ['Could not shut down remote logging cleanly.', 'electron.logging'],
  'database.initialized': ['Database initialized.', 'electron.database'],
  'database.init_failed': ['Database initialization failed.', 'electron.database'],
  'database.close_failed': ['Database shutdown failed.', 'electron.database'],
  'database.worker_failed': ['PowerSync database worker failed.', 'electron.database'],
  'database.invalid_data': ['Invalid persisted database field.', 'electron.database'],
  'sync.state_changed': ['PowerSync state changed.', 'electron.sync'],
  'sync.connect_failed': ['PowerSync connection failed. Continuing with local data.', 'electron.sync'],
  'sync.initial_unavailable': ['PowerSync initial sync unavailable. Starting offline.', 'electron.sync'],
  'sync.credentials_failed': ['Could not obtain PowerSync credentials.', 'electron.sync'],
  'sync.upload_failed': ['PowerSync upload failed.', 'electron.sync'],
  'sync.upload_blocked': ['PowerSync upload blocked state changed.', 'electron.sync'],
  'auth.initialized': ['Authentication initialized.', 'electron.auth'],
  'auth.login': ['Login succeeded.', 'electron.auth'],
  'auth.login_failed': ['Login failed.', 'electron.auth'],
  'auth.refresh_failed': ['Session token refresh failed.', 'electron.auth'],
  'auth.logout': ['Session cleared during logout.', 'electron.auth'],
  'auth.logout_failed': ['Server session revocation failed.', 'electron.auth'],
  'auth.restore_failed': ['Could not restore the authentication session.', 'electron.auth'],
  'auth.storage_unavailable': ['Secure credential storage is unavailable.', 'electron.auth'],
  'attachment.saved': ['Attachment saved.', 'electron.attachment'],
  'attachment.save_failed': ['Attachment save failed.', 'electron.attachment'],
  'attachment.cancelled': ['Attachment cancelled.', 'electron.attachment'],
  'attachment.delete_failed': ['Attachment cleanup failed.', 'electron.attachment'],
  'file.read_failed': ['File read failed.', 'electron.files'],
  'language.invalid': ['Language file is invalid or unreadable.', 'electron.language'],
  'language.duplicate': ['Duplicate language code skipped.', 'electron.language'],
  'language.incomplete': ['Language is missing translation keys.', 'electron.language'],
  'ui.unhandled_error': ['Unhandled Angular application error.', 'angular.application'],
  'ui.chats_load_failed': ['Failed to load chats.', 'angular.chat'],
  'ui.chat_history_failed': ['Failed to load older messages.', 'angular.chat'],
  'ui.chat_create_failed': ['Failed to create a chat.', 'angular.chat'],
  'ui.chat_operation_failed': ['Chat persistence operation failed.', 'angular.chat'],
  'ui.attachment_selected': ['Attachment selected.', 'angular.chat'],
  'ui.attachment_failed': ['Attachment operation failed.', 'angular.chat'],
  'ui.settings_failed': ['Application settings request failed.', 'angular.settings'],
  'ui.preferences_failed': ['Could not save local preferences.', 'angular.settings'],
  'ui.language_failed': ['Could not load language files.', 'angular.language'],
  'ui.app_info_failed': ['Could not load application version.', 'angular.app-info'],
  'ui.profile_failed': ['Profile operation failed.', 'angular.profile'],
  'ui.notifications_failed': ['Could not determine the notification window state.', 'angular.notifications'],
  'ui.validator_invalid': ['Unknown persisted validator spec ignored.', 'angular.chat'],
  'agent.initialized': ['Agent initialized.', 'angular.agent'],
  'agent.started': ['Agent execution started.', 'angular.agent'],
  'agent.completed': ['Agent execution completed.', 'angular.agent'],
  'agent.failed': ['Agent execution failed.', 'angular.agent'],
  'agent.switched': ['Agent switched.', 'angular.agent'],
  'agent.handoff_failed': ['Agent handoff failed.', 'angular.agent'],
  'agent.invalid_state': ['Agent cannot respond in its current state.', 'angular.agent'],
  'agent.provider_failed': ['AI provider request failed.', 'angular.agent'],
  'agent.response_failed': ['AI response processing failed.', 'angular.agent'],
} as const;

export type LogEvent = keyof typeof events;
export type LogMessage = (typeof events)[LogEvent][0];
export const describeLogEvent = (event: LogEvent) => events[event];
const eventByMessage = new Map<string, LogEvent>(
  (Object.keys(events) as LogEvent[]).map((event) => [events[event][0], event]),
);

const agentNames = ['AiAgent', 'FlowAgent', 'MockAgent', 'custom'] as const;
const syncStates = ['local-only', 'connecting', 'syncing', 'online', 'offline', 'blocked', 'error', 'authentication-required'] as const;
const operations = ['read', 'write', 'save', 'cancel', 'load', 'reset', 'update', 'list', 'delete', 'send', 'edit'] as const;
const databaseFields = ['attachment', 'avatar', 'sender', 'answer_selection_mode', 'possible_answers', 'validator_spec'] as const;

export interface LogAttributes {
  agent?: (typeof agentNames)[number];
  previousAgent?: (typeof agentNames)[number];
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

type Check = (value: unknown) => boolean;
const oneOf = (values: readonly string[]): Check =>
  (value) => typeof value === 'string' && values.includes(value);
const integer = (max: number, min = 0): Check =>
  (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const isBoolean: Check = (value) => typeof value === 'boolean';
const attributeChecks: Record<keyof LogAttributes, Check> = {
  agent: oneOf(agentNames),
  previousAgent: oneOf(agentNames),
  correlationId: (value) => typeof value === 'string' && value.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value),
  durationMs: integer(86_400_000),
  sizeBytes: integer(Number.MAX_SAFE_INTEGER),
  count: integer(1_000_000),
  statusCode: integer(599, 100),
  authenticated: isBoolean,
  connected: isBoolean,
  blocked: isBoolean,
  state: oneOf(syncStates),
  previousState: oneOf(syncStates),
  operation: oneOf(operations),
  field: oneOf(databaseFields),
};
const attributesKeys = Object.keys(attributeChecks) as (keyof LogAttributes)[];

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

function own(object: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(object, key)?.value;
}

function plain(value: unknown): value is Record<string, unknown> {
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

export function normalizeLogError(error: unknown): LogError {
  let name: ErrorName = 'NonError';
  let stack: string | undefined;
  try {
    if (error instanceof Error) name = 'Error';
    if (typeof error === 'object' && error !== null) {
      const candidate = own(error, 'name') ?? own(Object.getPrototypeOf(error) ?? {}, 'name');
      if (typeof candidate === 'string' && Object.hasOwn(errorMessages, candidate)) {
        name = candidate as ErrorName;
      }
      if (error instanceof Error) {
        const stackDescriptor = Object.getOwnPropertyDescriptor(error, 'stack');
        const rawStack: unknown = nativeStackGetter && stackDescriptor?.get === nativeStackGetter
          ? nativeStackGetter.call(error)
          : stackDescriptor?.value;
        if (typeof rawStack === 'string') {
          // Keep only source positions from V8 frames. Names, paths, URLs and the error's
          // original message can contain arbitrary data supplied by the failed operation.
          const frames = rawStack.slice(0, 4096).split('\n').slice(1, 9);
          stack = frames.flatMap((frame) => {
            const position = /^\s+at .+:(\d{1,7}):(\d{1,7})\)?\r?$/.exec(frame);
            return position ? [`at <redacted>:${position[1]}:${position[2]}`] : [];
          }).join('\n') || undefined;
        }
      }
    }
  } catch {
    // An error may itself be a proxy or contain a throwing accessor.
  }

  return { name, message: errorMessages[name], ...(stack ? { stack } : {}) };
}

export function createLogEntry(
  severity: LogSeverity,
  message: LogMessage,
  context?: LogAttributes,
  error?: unknown,
): LogEntry | undefined {
  const event = eventByMessage.get(message);
  if (!event) return undefined;
  const attributes: LogAttributes = {};
  try {
    if (plain(context)) {
      for (const key of attributesKeys) {
        const value = own(context, key);
        if (attributeChecks[key](value)) Object.assign(attributes, { [key]: value });
      }
    }
  } catch {
    // Skip context that cannot be safely inspected.
  }
  return { event, severity, attributes, ...(error === undefined ? {} : { error: normalizeLogError(error) }) };
}

function validError(value: unknown): value is LogError {
  if (!plain(value) || !hasOnlyKeys(value, ['name', 'message', 'stack'])) return false;
  const name = value['name'];
  const stack = value['stack'];
  return typeof name === 'string' && Object.hasOwn(errorMessages, name) &&
    value['message'] === errorMessages[name as ErrorName] &&
    (stack === undefined || (typeof stack === 'string' && stack.length <= 256 &&
      /^at <redacted>:\d{1,7}:\d{1,7}(?:\nat <redacted>:\d{1,7}:\d{1,7}){0,7}$/.test(stack)));
}

function validRendererEntry(value: unknown): value is LogEntry {
  if (!plain(value) || !hasOnlyKeys(value, ['event', 'severity', 'attributes', 'error'])) return false;
  const event = value['event'];
  const attributes = value['attributes'];
  const error = value['error'];
  return typeof event === 'string' && Object.hasOwn(events, event) &&
    events[event as LogEvent][1].startsWith('angular.') &&
    oneOf(LOG_SEVERITIES)(value['severity']) &&
    plain(attributes) && hasOnlyKeys(attributes, attributesKeys) &&
    Object.keys(attributes).every((key) => attributeChecks[key as keyof LogAttributes](attributes[key])) &&
    (error === undefined || validError(error));
}

export function isRendererLogBatch(value: unknown): value is LogEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > LOG_BATCH_LIMIT) return false;
  if (Object.keys(value).length !== value.length) return false;
  for (let index = 0; index < value.length; index++) {
    if (!validRendererEntry(value[index])) return false;
  }
  return true;
}
