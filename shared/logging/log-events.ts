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

  'logging.export_init_failed': ['Could not initialize remote logging.', 'electron.logging'],
  'logging.export_failed': ['OTLP log export failed.', 'electron.logging'],
  'logging.export_stop_failed': ['Could not shut down remote logging cleanly.', 'electron.logging'],

  'database.initialized': ['Database initialized.', 'electron.database'],
  'database.close_failed': ['Database shutdown failed.', 'electron.database'],
  'database.worker_failed': ['PowerSync database worker failed.', 'electron.database'],
  'database.invalid_data': ['Invalid persisted database field.', 'electron.database'],
  'message.save_failed': ['Failed to persist a message.', 'electron.database'],

  'sync.state_changed': ['PowerSync state changed.', 'electron.sync'],
  'sync.connect_failed': ['PowerSync connection failed. Continuing with local data.', 'electron.sync'],
  'sync.initial_unavailable': ['PowerSync initial sync unavailable. Starting offline.', 'electron.sync'],
  'sync.upload_failed': ['PowerSync upload failed.', 'electron.sync'],
  'sync.upload_blocked': ['PowerSync upload blocked state changed.', 'electron.sync'],

  'auth.initialized': ['Authentication initialized.', 'electron.auth'],
  'auth.login': ['Login succeeded.', 'electron.auth'],
  'auth.login_failed': ['Login failed.', 'electron.auth'],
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
  'agent.init_failed': ['Agent initialization failed.', 'angular.agent'],
  'agent.destroyed': ['Agent destroyed.', 'angular.agent'],
  'agent.destroy_failed': ['Agent cleanup failed.', 'angular.agent'],
  'agent.context_save_failed': ['Failed to save agent context.', 'angular.agent'],
  'agent.switch_failed': ['Failed to switch agents.', 'angular.agent'],
  'agent.started': ['Agent execution started.', 'angular.agent'],
  'agent.completed': ['Agent execution completed.', 'angular.agent'],
  'agent.failed': ['Agent execution failed.', 'angular.agent'],
  'agent.invalid_state': ['Agent cannot respond in its current state.', 'angular.agent'],
} as const;

export type LogEvent = keyof typeof events;
export const describeLogEvent = (event: LogEvent) => events[event];

export function isLogEvent(value: unknown): value is LogEvent {
  return typeof value === 'string' && Object.hasOwn(events, value);
}

export function isRendererEvent(value: unknown): value is LogEvent {
  if (!isLogEvent(value)) return false;
  const [, source] = events[value];
  return source.startsWith('angular.');
}
