'use strict';
/**
 * Preload for the agent-bridge desktop shell. Exposes a tiny read-only marker so
 * the web UI can tell it is running inside the desktop app (optional).
 */
const { contextBridge } = require('electron');

let info = { isDesktop: true };
try {
  info = Object.freeze({
    isDesktop: true,
    platform: String(process.platform || ''),
    versions: Object.freeze({
      electron: String((process.versions && process.versions.electron) || ''),
      chrome: String((process.versions && process.versions.chrome) || ''),
    }),
  });
} catch { /* sandboxed preload without process.versions */ }

try {
  contextBridge.exposeInMainWorld('bridgeDesktop', info);
} catch { /* ignore */ }
