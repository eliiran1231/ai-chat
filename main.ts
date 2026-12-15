import { app, BrowserWindow, ipcMain, Menu, shell, Tray } from 'electron';
import type { Event } from 'electron';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import { exec } from 'child_process';
import { dbService } from './services/db.service.js';
import { appSettingsService } from './services/app-settings.service.js';
import { registerChatHandlers } from './ipc/chat.handler.js';
import { registerMessageHandlers } from './ipc/message.handler.js';
import { registerSupporterHandlers } from './ipc/supporter.handler.js';
import { registerSettingsHandlers } from './ipc/settings.handler.js';
import { registerAuthenticationHandlers } from './ipc/authentication.handler.js';
import { authenticationService } from './services/server-authentication.service.js';
import { registerSyncHandlers } from './ipc/sync.handler.js';
import { registerLanguageHandlers } from './ipc/language.handler.js';
import { registerAttachmentHandlers } from './ipc/attachment.handler.js';
import { registerLoggerHandlers } from './ipc/logger.handler.js';
import { rendererEntryUrl, setTrustedIpcSender, withIpcErrorHandling } from './ipc/ipc-handler.js';
import { loggerService } from './services/logger.service.js';
import values from './shared/environments/dev/values.json' with { type: 'json' };
import type { StartupStage } from './shared/logging/log-entry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
let isQuitting = false;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;

const hasSingleInstanceLock = app.requestSingleInstanceLock();

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void createWindow().catch((error) => {
      loggerService.error('window.failed', error);
    });
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  mainWindow.show();
  mainWindow.focus();
}

function getNetworkIp(): string {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const addrs = interfaces[name];
    if (!addrs) continue;

    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }

  return '127.0.0.1';
}

function getFullName(): Promise<string | null> {
  return new Promise((resolve) => {
    const command = `powershell -NoProfile -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-LocalUser -Name $env:USERNAME).FullName"`;

    exec(command, { encoding: 'utf8' }, (err, out) => {
      if (err) return resolve(null);
      resolve(out.trim());
    });
  });
}

async function getBasicInfo(): Promise<{
  username: string;
  displayName: string;
  computerName: string;
  ip: string;
}> {
  const userInfo = os.userInfo();
  const username = userInfo.username || process.env['USERNAME'] || process.env['USER'] || 'unknown';
  const displayName = (await getFullName()) || username;
  const computerName = os.hostname();

  return {
    username,
    displayName,
    computerName,
    ip: getNetworkIp(),
  };
}

function registerSystemHandlers(): void {
  ipcMain.handle('system:getBasicInfo', withIpcErrorHandling(getBasicInfo, 'ipc.failed'));
  ipcMain.handle(
    'system:shouldShowNotifications',
    withIpcErrorHandling(() => (mainWindow?.isMinimized() || !mainWindow?.isVisible()) ?? false, 'ipc.failed'),
  );
  ipcMain.handle('system:getAppVersion', withIpcErrorHandling(() => app.getVersion(), 'ipc.failed'));
}

function createTray(): void {
  if (tray) return;

  tray = new Tray(path.join(__dirname, './dist/ai-chat/browser/favicon.ico'));
  tray.setToolTip('AI Chat');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open', click: showMainWindow },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('double-click', showMainWindow);
}

function isExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 360,
    height: 680,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  mainWindow = win;
  let loaded = false;
  setTrustedIpcSender(win.webContents);
  win.webContents.on('render-process-gone', (_event, details) => {
    if (loaded && !isQuitting && details.reason !== 'clean-exit') {
      loggerService.error('window.renderer_gone');
    }
  });

  win.once('ready-to-show', () => {
    win.focus();
    win.webContents.focus();
  });

  win.on('close', (event) => {
    if (!isQuitting && appSettingsService.shouldRunInBackground()) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      setTrustedIpcSender(null);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    if (isExternalUrl(url)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }

    return { action: 'allow' };
  });

  win.webContents.on('will-navigate', (event: Event, url: string) => {
    const currentUrl = win.webContents.getURL();

    if (url !== currentUrl && isExternalUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  try {
    await win.loadURL(rendererEntryUrl);
    loaded = true;
    loggerService.info('window.created');
  } catch (error) {
    try {
      if (!win.isDestroyed()) win.destroy();
    } finally {
      throw error;
    }
  }
}

function bootstrap(): void {
  let quitFinished = false;
  let startupStage: StartupStage = 'logging';

  app.on('second-instance', () => {
    // Only reveal an existing window. While the first instance is still starting up it has no
    // window yet, and creating one here would race with the window it is about to open itself.
    if (mainWindow && !mainWindow.isDestroyed()) {
      showMainWindow();
    }
  });

  const startup = (async () => {
    await loggerService.initialize({
      userData: app.getPath('userData'),
      version: app.getVersion(),
      environment: app.isPackaged ? 'production' : 'development',
      remote: values.logging.enabled === true ? values.logging : undefined,
    });
    startupStage = 'electron_ready';
    await app.whenReady();
    if (isQuitting) return;
    loggerService.info('app.started');
    startupStage = 'authentication';
    authenticationService.initialize();
    startupStage = 'database';
    await dbService.initialize();
    if (isQuitting) return;
    startupStage = 'settings';
    await appSettingsService.initialize();
    if (isQuitting) return;
    startupStage = 'ipc';
    registerChatHandlers();
    registerMessageHandlers();
    registerSupporterHandlers();
    registerSettingsHandlers();
    registerAuthenticationHandlers();
    registerSyncHandlers();
    registerLanguageHandlers();
    registerAttachmentHandlers();
    registerLoggerHandlers();
    registerSystemHandlers();
    startupStage = 'window';
    await createWindow();
    if (isQuitting) return;
    startupStage = 'tray';
    createTray();

    app.on('activate', () => {
      showMainWindow();
    });
  })();
  void startup.catch((error) => {
    loggerService.error('app.startup_failed', error, { startupStage });
    if (!isQuitting) app.quit();
  });

  let shutdown: Promise<void> | undefined;
  app.on('before-quit', (event) => {
    isQuitting = true;
    if (quitFinished) return;
    event.preventDefault();
    shutdown ??= (async () => {
      loggerService.info('app.stopping');
      // Let pending initialization settle before closing the database.
      await startup.catch(() => {});
      try {
        await dbService.close();
      } catch (error) {
        loggerService.error('database.close_failed', error);
      }
      await loggerService.shutdown();
    })().finally(() => {
      quitFinished = true;
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

if (hasSingleInstanceLock) {
  bootstrap();
} else {
  app.quit();
}
