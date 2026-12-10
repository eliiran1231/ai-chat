import { beforeEach, describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({
  waitForReady: vi.fn().mockResolvedValue(undefined),
  connect: vi.fn().mockResolvedValue(undefined),
  waitForFirstSync: vi.fn(),
  disconnect: vi.fn().mockResolvedValue(undefined),
  disconnectAndClear: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  execute: vi.fn().mockResolvedValue({ rowsAffected: 0 }),
  getAll: vi.fn(),
  getOptional: vi.fn(),
  writeTransaction: vi.fn(),
  readLock: vi.fn(),
  writeLock: vi.fn(),
  registerListener: vi.fn(),
  currentStatus: { connected: true },
}));
const listeners = vi.hoisted(() => ({ statusChanged: undefined as undefined | ((status: any) => void) }));

vi.mock('electron', () => ({ app: { getPath: () => 'test-user-data' } }));
vi.mock('../../services/attachment.service.js', () => ({
  attachmentService: { deleteChatAttachments: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@powersync/node', async (importOriginal) => {
  const original = await importOriginal<typeof import('@powersync/node')>();
  class MockPowerSyncDatabase {
    constructor() {
      return database;
    }
  }
  return { ...original, PowerSyncDatabase: MockPowerSyncDatabase };
});

import { DbService } from '../../services/db.service.ts';
import { ChatService } from '../../services/chat.service.ts';
import { attachmentService } from '../../services/attachment.service.js';
import { chats, drizzleSchema } from '../../services/drizzle-schema.ts';
import { wrapPowerSyncWithDrizzle } from '@powersync/drizzle-driver';
import { loggerService } from '../../services/logger.service.js';

const authenticated = { hasSession: () => true } as never;
const anonymous = { hasSession: () => false } as never;

function insertChat(service: DbService, id: string) {
  return service.orm.insert(chats).values({
    id,
    name: 'Local chat',
    status: '',
    avatar: JSON.stringify({ type: 'text', value: 'LC' }),
    highlightTime: 0,
    avatarRing: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
}

describe('DbService sync lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.connect.mockResolvedValue(undefined);
    database.execute.mockResolvedValue({ rowsAffected: 0 });
    database.writeLock.mockImplementation((callback) =>
      callback({ execute: database.execute }),
    );
    database.registerListener.mockImplementation(({ statusChanged }) => {
      listeners.statusChanged = statusChanged;
      return vi.fn();
    });
  });

  it('starts sync for a persisted session', async () => {
    database.waitForFirstSync.mockResolvedValue(undefined);
    const service = new DbService(authenticated);

    await service.initialize();

    expect(database.connect).toHaveBeenCalledOnce();
    expect(database.waitForFirstSync).toHaveBeenCalledOnce();
  });

  it('keeps local data available without a session', async () => {
    const service = new DbService(anonymous);
    await service.initialize();
    await insertChat(service, 'local-chat');

    expect(database.connect).not.toHaveBeenCalled();
    expect(database.disconnectAndClear).not.toHaveBeenCalled();
    expect(database.execute).toHaveBeenCalledOnce();
  });

  it('permits local CRUD when initial sync fails', async () => {
    database.waitForFirstSync.mockRejectedValue(new Error('offline'));
    const service = new DbService(authenticated);
    await service.initialize();

    await expect(insertChat(service, 'offline-chat')).resolves.toBeDefined();
  });

  it('records a failed sync connection once, leaving local data available', async () => {
    const failure = new Error('Connection failed');
    database.connect.mockRejectedValueOnce(failure);
    database.waitForFirstSync.mockRejectedValueOnce(failure);
    const error = vi.spyOn(loggerService, 'error');
    const warn = vi.spyOn(loggerService, 'warn');
    try {
      const service = new DbService(authenticated);
      await service.initialize();

      expect(error).toHaveBeenCalledExactlyOnceWith('sync.connect_failed', failure, {
        previousState: 'connecting', state: 'error', connected: false,
      });
      expect(warn).not.toHaveBeenCalled();
      await expect(insertChat(service, 'offline-chat')).resolves.toBeDefined();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });

  it('records a permanent upload rejection once at the sync boundary', async () => {
    database.waitForFirstSync.mockResolvedValueOnce(undefined);
    const error = vi.spyOn(loggerService, 'error');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ outcome: 'permanent_error', error: 'Server rejected the upload' }),
    }));
    try {
      const service = new DbService({ hasSession: () => true, getAccessToken: async () => 'token' } as never);
      await service.initialize();
      const [connector] = database.connect.mock.calls[0];
      const complete = vi.fn();
      await connector.uploadData({
        getNextCrudTransaction: async () => ({ crud: [{ id: 'operation-id' }], complete }),
      });

      expect(complete).toHaveBeenCalledOnce();
      expect(service.getSyncState().kind).toBe('blocked');
      expect(error).toHaveBeenCalledExactlyOnceWith('sync.upload_failed', undefined, {
        previousState: 'connecting', state: 'blocked', connected: true,
      });
    } finally {
      vi.unstubAllGlobals();
      error.mockRestore();
    }
  });

  it('reconnects so previously queued local changes can upload', async () => {
    database.waitForFirstSync.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const service = new DbService(authenticated);
    await service.initialize();
    await insertChat(service, 'queued-chat');
    await service.disconnect();

    service.startSync();
    await expect(service.waitForInitialSync()).resolves.toBe(true);
    expect(database.connect).toHaveBeenCalledTimes(2);
  });

  it('derives connecting, syncing, online, and offline states', async () => {
    database.waitForFirstSync.mockResolvedValue(undefined);
    const service = new DbService(authenticated);
    await service.initialize();

    listeners.statusChanged?.({
      connecting: false,
      connected: true,
      lastSyncedAt: new Date('2026-01-01T00:00:00.000Z'),
      dataFlowStatus: { downloading: true, uploading: false },
    });
    expect(service.getSyncState().kind).toBe('syncing');
    listeners.statusChanged?.({
      connecting: false,
      connected: true,
      lastSyncedAt: new Date('2026-01-01T00:00:00.000Z'),
      dataFlowStatus: { downloading: false, uploading: false },
    });
    expect(service.getSyncState()).toMatchObject({ kind: 'online', connected: true });
    await service.disconnect();
    expect(service.getSyncState().kind).toBe('offline');
  });

  it('clears or retains local data according to logout policy', async () => {
    const service = new DbService(anonymous);
    await service.initialize();

    await service.disconnect();
    expect(database.disconnectAndClear).not.toHaveBeenCalled();
    await service.clearLocalData();
    expect(database.disconnectAndClear).toHaveBeenCalledOnce();
  });
});

describe('ChatService.deleteChat', () => {
  it('deletes children and parent in one transaction', async () => {
    const execute = vi.fn().mockResolvedValue({ rowsAffected: 1 });
    const executeRaw = vi.fn().mockResolvedValue([['chat-1']]);
    const writeTransaction = vi.fn((callback) => callback({ execute, executeRaw }));
    const orm = wrapPowerSyncWithDrizzle({ writeTransaction } as never, {
      schema: drizzleSchema,
    });
    const db = { orm } as never;

    await expect(new ChatService(db).deleteChat('chat-1')).resolves.toBe(true);
    expect(writeTransaction).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(executeRaw).toHaveBeenCalledOnce();
    expect(attachmentService.deleteChatAttachments).toHaveBeenCalledExactlyOnceWith('chat-1');
  });
});
