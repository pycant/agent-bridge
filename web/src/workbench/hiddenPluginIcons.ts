/**
 * Hidden plugin icons on the left Activity Bar.
 *
 * Only plugin / extension view keys are stored here — built-in navigation icons
 * (Inbox, Projects, …) can never be hidden. Hidden icons remain accessible as
 * editor tabs via the Views panel or `actions.openView(key)` and can be restored
 * from the Activity Bar right-click menu.
 */

import { useSyncExternalStore } from 'react';

export const HIDDEN_ICONS_STORAGE_KEY = 'bridge.hiddenPluginIcons.v1';

function loadHidden(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_ICONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

let hidden: string[] = loadHidden();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function setHidden(next: string[]): void {
  hidden = next;
  try { localStorage.setItem(HIDDEN_ICONS_STORAGE_KEY, JSON.stringify(hidden)); } catch { /* ignore */ }
  emit();
}

export function getHiddenPluginIcons(): string[] {
  return hidden;
}

export function subscribeHiddenPluginIcons(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useHiddenPluginIcons(): string[] {
  return useSyncExternalStore(subscribeHiddenPluginIcons, getHiddenPluginIcons, getHiddenPluginIcons);
}

export function hidePluginIcon(key: string): void {
  const k = String(key ?? '').trim();
  if (!k || hidden.includes(k)) return;
  setHidden([...hidden, k]);
}

export function showPluginIcon(key: string): void {
  if (!hidden.includes(key)) return;
  setHidden(hidden.filter((x) => x !== key));
}

export function resetHiddenPluginIcons(): void {
  if (hidden.length === 0) return;
  setHidden([]);
}

export function __resetHiddenForTests(): void {
  hidden = [];
  try { localStorage.removeItem(HIDDEN_ICONS_STORAGE_KEY); } catch { /* ignore */ }
  emit();
}
