'use strict';
/**
 * Preload for the agent-bridge desktop shell (and the setup-wizard window).
 * Exposes a tiny read-only marker so the web UI can tell it is running inside
 * the desktop app, plus desktop-only helpers:
 *   - close()               wizard: close the setup window
 *   - pickFolder(opts)      native folder picker (wizard install dir, Settings → Data)
 *   - dataDir.get()/set()   read / switch (optionally move) the data folder
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => {
  try {
    return Promise.resolve(ipcRenderer.invoke(channel, payload));
  } catch (e) {
    return Promise.reject(e);
  }
};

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
    // Native folder picker: resolves to an absolute path, or '' when cancelled.
    pickFolder: (opts) => invoke('bridge:pick-folder', opts || {}),
    // Data folder settings (desktop only).
    dataDir: Object.freeze({
      get: () => invoke('bridge:data-dir-info'),
      set: (opts) => invoke('bridge:data-dir-set', opts || {}),
    }),
  });
} catch { /* sandboxed preload without process.versions */ }

try {
  contextBridge.exposeInMainWorld('bridgeDesktop', info);
} catch { /* ignore */ }
