import { app, BrowserWindow, ipcMain, nativeTheme, screen, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { IPC } from '../shared/types';
import type { UsageReport } from '../shared/usage';
import { log } from './log';
import { windowCovers } from './window-covers';

const ADMIN_URL = 'buddy://app/admin.html';
let adminWindow: BrowserWindow | null = null;

/** Opens the administrator's window (how many people use the app), or brings the open one to the front. */
export function openAdmin(): void {
  if (adminWindow && !adminWindow.isDestroyed()) {
    if (adminWindow.isMinimized()) adminWindow.restore();
    adminWindow.focus();
    return;
  }
  const { width, height } = screen.getPrimaryDisplay().workArea;
  adminWindow = new BrowserWindow({
    width: Math.min(940, width),
    height: Math.min(860, height),
    minWidth: Math.min(560, width),
    minHeight: Math.min(480, height),
    title: '사용자 현황',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14181f' : '#f4f6fa',
    webPreferences: {
      preload: path.join(__dirname, 'admin-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  adminWindow.removeMenu();
  const wc = adminWindow.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => {
    if (url !== ADMIN_URL) e.preventDefault();
  });
  wc.on('render-process-gone', (_e, d) => log('error', `admin renderer gone: ${d.reason}`));
  adminWindow.on('closed', () => {
    adminWindow = null;
  });
  void adminWindow.loadURL(ADMIN_URL);
}

export const adminCovers = (p: { x: number; y: number }): boolean => windowCovers(adminWindow, p);

const fromAdmin = (e: IpcMainInvokeEvent): boolean =>
  !!adminWindow && e.sender === adminWindow.webContents && !!e.senderFrame && e.senderFrame.url.startsWith(ADMIN_URL);

export type ReportResult = { ok: true; report: UsageReport } | { ok: false; error: string };

export function registerAdminIpc(hooks: { report(): Promise<UsageReport>; leave(): void }): void {
  ipcMain.handle(IPC.adminReport, async (e): Promise<ReportResult> => {
    if (!fromAdmin(e)) throw new Error('untrusted sender');
    try {
      return { ok: true, report: await hooks.report() };
    } catch (err) {
      log('warn', `usage: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(IPC.adminLeave, (e) => {
    if (!fromAdmin(e)) throw new Error('untrusted sender');
    hooks.leave();
    adminWindow?.close();
  });
}
