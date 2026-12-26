import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/types';
import type { UsageReport } from '../shared/usage';

// The administrator's window gets exactly these two calls.
contextBridge.exposeInMainWorld('buddyAdmin', {
  report: (): Promise<{ ok: true; report: UsageReport } | { ok: false; error: string }> => ipcRenderer.invoke(IPC.adminReport),
  leave: (): Promise<void> => ipcRenderer.invoke(IPC.adminLeave),
});
