/**
 * Active plugin view container key for the left sidebar (`null` = normal section
 * panel like Inbox / Agents). Persisted in localStorage so a plugin panel survives
 * page reloads.
 */

import { useSyncExternalStore } from 'react';

export const LEFT_PLUGIN_PANEL_KEY = 'bridge.leftPluginPanel.v1';

function loadInitial(): string | null {
  try {
    const v = localStorage.getItem(LEFT_PLUGIN_PANEL_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

let activeKey: string | null = loadInitial();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function setActive(key: string | null): void {
  if (activeKey === key) return;
  activeKey = key;
  try {
    if (key) localStorage.setItem(LEFT_PLUGIN_PANEL_KEY, key);
    else localStorage.removeItem(LEFT_PLUGIN_PANEL_KEY);
  } catch { /* storage unavailable */ }
  emit();
}

export function getLeftPluginPanelKey(): string | null {
  return activeKey;
}

export function subscribeLeftPluginPanel(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useLeftPluginPanelKey(): string | null {
  return useSyncExternalStore(subscribeLeftPluginPanel, getLeftPluginPanelKey, getLeftPluginPanelKey);
}

export function setLeftPluginPanel(key: string | null): void {
  const k = key && key.trim() ? key : null;
  setActive(k);
}

/** Reset for tests. */
export function resetLeftPluginPanel(): void {
  activeKey = null;
  try { localStorage.removeItem(LEFT_PLUGIN_PANEL_KEY); } catch { /* ignore */ }
  emit();
}
