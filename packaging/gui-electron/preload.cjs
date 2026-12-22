'use strict';
/**
 * Preload for the agent-bridge desktop shell (and the setup-wizard window).
 * Exposes a tiny read-only marker so the web UI can tell it is running inside
 * the desktop app, plus a close() helper used by the install wizard page.
 */
const { contextBridge, ipcRenderer } = require('electron');

let info = { isDesktop: true };
try {
  info = Object.freeze({
    isDesktop: true,
    platform: String(process.platform || ''),
    versions: Object.freeze({
      electron: String((process.versions && process.versions.electron) || ''),
      chrome: String((process.versions && process.versions.chrome) || ''),
    }),
    // Closes the current window (wizard page "完成/取消"). In a browser tab this
    // helper does not exist and the page falls back to its plain-text hint.
    close: () => { try { ipcRenderer.send('bridge:close-window'); } catch { /* ignore */ } },
  });
} catch { /* sandboxed preload without process.versions */ }

try {
  contextBridge.exposeInMainWorld('bridgeDesktop', info);
} catch { /* ignore */ }
