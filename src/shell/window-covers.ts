import type { BrowserWindow } from 'electron';

/**
 * True while the window is the one being worked in and the screen point is over it. The always-on-top pet must not steal clicks
 * from its controls then (it stays visible, the click goes to the window below).
 */
export function windowCovers(win: BrowserWindow | null, p: { x: number; y: number }): boolean {
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isFocused()) return false;
  const b = win.getBounds();
  return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
}
