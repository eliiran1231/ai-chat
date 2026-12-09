import { app } from 'electron';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import { PowerSyncDatabase } from '@powersync/node';
import { wrapPowerSyncWithDrizzle } from '@powersync/drizzle-driver';
import { AppSchema } from './powersync-schema.js';
import { drizzleSchema, type AppDrizzleDatabase } from './drizzle-schema.js';
import { PowerSyncConnector } from './powersync.connector.js';
import type { AuthenticationService } from '../interfaces/auth/AuthenticationService.js';
import { authenticationService } from './server-authentication.service.js';
import type { BlockedUpload, SyncState } from '../shared/sync/SyncState.js';
import type { LogAttributes } from '../shared/logging/log-entry.js';
import { loggerService } from './logger.service.js';

export interface InitialSyncOptions {
  timeoutMs?: number;
}

export class DbService {
  private database?: PowerSyncDatabase;
  private drizzleDatabase?: AppDrizzleDatabase;
  private syncStarted = false;
  private blockedUpload?: BlockedUpload;
  private syncState: SyncState = { kind: 'local-only', connected: false };
  private readonly syncStateListeners = new Set<(state: SyncState) => void>();
  private unregisterStatusListener?: () => void;

  constructor(private readonly authentication: AuthenticationService = authenticationService) {}

  async initialize(): Promise<void> {
    if (this.database) return;

    await this.openDatabase();
    loggerService.info('database.initialized');
  }

  private async openDatabase(): Promise<void> {
    this.database = new PowerSyncDatabase({
      schema: AppSchema,
      database: {
        dbFilename: path.join(app.getPath('userData'), 'ai-chat-powersync.sqlite'),
        openWorker: (_filename, options) => {
          const worker = new Worker(new URL('./powersync.worker.js', import.meta.url), options);
          worker.on('error', (error) => loggerService.error('database.worker_failed', error));
          return worker;
        },
      },
    });
    this.drizzleDatabase = wrapPowerSyncWithDrizzle(this.database, { schema: drizzleSchema });
    this.unregisterStatusListener = this.database.registerListener({
      statusChanged: (status) => this.updateFromPowerSyncStatus(status),
    });
    await this.database.waitForReady();

    if (this.authentication.hasSession()) {
      this.startSync();
      await this.waitForInitialSync();
    }
  }

  startSync(): void {
    if (!this.database) throw new Error('PowerSync database has not been initialized.');
    if (this.syncStarted) return;
    const database = this.database;

    this.syncStarted = true;
    this.setSyncState({ kind: 'connecting', connected: false });
    const connector = new PowerSyncConnector(this.authentication, (upload) => {
      if (this.blockedUpload && !upload) loggerService.info('sync.upload_blocked', { blocked: false });
      this.blockedUpload = upload;
      if (upload) {
        this.setSyncState(
          { kind: 'blocked', connected: database.currentStatus.connected, blockedUpload: upload },
          { event: 'sync.upload_failed' },
        );
      }
    });
    void database.connect(connector).catch((error) => {
      this.syncStarted = false;
      const message = this.errorMessage(error);
      this.setSyncState({
        kind: message.toLocaleLowerCase().includes('authenticated')
          ? 'authentication-required'
          : 'error',
        connected: false,
        error: message,
      }, { event: 'sync.connect_failed', error });
    });
  }

  async waitForInitialSync({ timeoutMs = 15_000 }: InitialSyncOptions = {}): Promise<boolean> {
    if (!this.database) throw new Error('PowerSync database has not been initialized.');
    const firstSyncTimeout = new AbortController();
    const timeout = setTimeout(() => firstSyncTimeout.abort(), timeoutMs);
    try {
      await this.database.waitForFirstSync(firstSyncTimeout.signal);
      return true;
    } catch {
      if (
        this.syncState.kind === 'connecting' ||
        this.syncState.kind === 'syncing'
      ) {
        this.setSyncState({
          kind: 'offline',
          connected: false,
        });
      }
      if (this.syncStarted && this.syncState.kind !== 'blocked') {
        loggerService.warn('sync.initial_unavailable');
      }
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  async disconnect(): Promise<void> {
    if (!this.database) return;
    await this.database.disconnect();
    this.syncStarted = false;
    this.setSyncState({
      kind: this.authentication.hasSession() ? 'offline' : 'local-only',
      connected: false,
    });
  }

  async clearLocalData(): Promise<void> {
    if (!this.database) return;
    await this.database.disconnectAndClear();
    this.syncStarted = false;
    if (this.blockedUpload) loggerService.info('sync.upload_blocked', { blocked: false });
    this.blockedUpload = undefined;
    this.setSyncState({ kind: 'local-only', connected: false });
  }

  async close(): Promise<void> {
    if (!this.database) return;
    await this.database.close();
    this.unregisterStatusListener?.();
    this.unregisterStatusListener = undefined;
    this.database = undefined;
    this.drizzleDatabase = undefined;
    this.syncStarted = false;
  }

  public parseJsonColumn(value: string | null, field: NonNullable<LogAttributes['field']>) {
    if (!value) return undefined;
    try {
      return JSON.parse(value);
    } catch {
      loggerService.warn('database.invalid_data', { field });
      return undefined;
    }
  }

  get orm(): AppDrizzleDatabase {
    if (!this.drizzleDatabase) throw new Error('PowerSync database has not been initialized.');
    return this.drizzleDatabase;
  }

  getSyncState(): SyncState {
    return this.syncState;
  }

  subscribeToSyncState(listener: (state: SyncState) => void): () => void {
    this.syncStateListeners.add(listener);
    listener(this.syncState);
    return () => this.syncStateListeners.delete(listener);
  }

  private updateFromPowerSyncStatus(status: PowerSyncDatabase['currentStatus']): void {
    if (this.blockedUpload) return;
    const flow = status.dataFlowStatus;
    const flowError = flow.uploadError ?? flow.downloadError;
    if (flowError) {
      this.setSyncState({
        kind: 'error',
        connected: status.connected,
        lastSyncedAt: status.lastSyncedAt?.toISOString(),
        error: this.errorMessage(flowError),
      });
      return;
    }

    const kind: SyncState['kind'] = status.connecting
      ? 'connecting'
      : flow.downloading || flow.uploading
        ? 'syncing'
        : status.connected
          ? 'online'
          : this.authentication.hasSession()
            ? 'offline'
            : 'local-only';
    this.setSyncState({
      kind,
      connected: status.connected,
      lastSyncedAt: status.lastSyncedAt?.toISOString(),
    });
  }

  private setSyncState(
    state: SyncState,
    failure?: { event: 'sync.connect_failed' | 'sync.upload_failed'; error?: unknown },
  ): void {
    const context = { previousState: this.syncState.kind, state: state.kind, connected: state.connected };
    if (failure) {
      loggerService.error(failure.event, failure.error, context);
    } else if (state.kind !== this.syncState.kind || state.connected !== this.syncState.connected) {
      if (state.kind === 'error') loggerService.warn('sync.state_changed', context);
      else loggerService.info('sync.state_changed', context);
    }
    this.syncState = state;
    for (const listener of this.syncStateListeners) listener(state);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}

export const dbService = new DbService();
