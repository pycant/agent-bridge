/**
 * Left Activity Bar custom icon order (built-in section icons and plugin view
 * icons share one ordered list and can be mixed freely by drag-and-drop).
 *
 * Persisted as an array of item ids in `localStorage['bridge.activityOrder.v1']`.
 * Merge semantics (`applyActivityOrder`):
 *  - ids in saved order that still exist come first, in saved order;
 *  - brand-new icons (newly installed plugin / newly added built-in) append in
 *    their default order rather than disappearing;
 *  - stale ids in saved order (disabled/uninstalled plugin) are ignored.
 */

import { useSyncExternalStore } from 'react';

export const ACTIVITY_ORDER_STORAGE_KEY = 'bridge.activityOrder.v1';

export function applyActivityOrder(naturalIds: readonly string[], savedIds: readonly string[] | null | undefined): string[] {
  const present = new Set(naturalIds);
  const used = new Set<string>();
  const out: string[] = [];
  for (const id of savedIds ?? []) {
    if (typeof id === 'string' && present.has(id) && !used.has(id)) {
      used.add(id);
      out.push(id);
    }
  }
  for (const id of naturalIds) {
    if (!used.has(id)) {
      used.add(id);
      out.push(id);
    }
  }
  return out;
}

export type DropPlace = 'before' | 'after';

/** Move `fromId` immediately before or after `toId` inside a fresh full order array. */
export function moveItemInOrder(ids: readonly string[], fromId: string, toId: string, place: DropPlace): string[] {
  const base = ids.slice();
  if (fromId === toId) return base;
  const fromIdx = base.indexOf(fromId);
  if (fromIdx < 0 || !base.includes(toId)) return base;
  base.splice(fromIdx, 1);
  const targetIdx = base.indexOf(toId);
  base.splice(place === 'before' ? targetIdx : targetIdx + 1, 0, fromId);
  return base;
}

function loadOrder(): string[] {
  try {
    const raw = localStorage.getItem(ACTIVITY_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
  } catch {
    return [];
  }
}

let saved: string[] = loadOrder();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function getActivityOrder(): string[] {
  return saved;
}

export function subscribeActivityOrder(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useActivityOrder(): string[] {
  return useSyncExternalStore(subscribeActivityOrder, getActivityOrder, getActivityOrder);
}

export function setActivityOrder(ids: readonly string[]): void {
  saved = ids.slice();
  try { localStorage.setItem(ACTIVITY_ORDER_STORAGE_KEY, JSON.stringify(saved)); } catch { /* ignore */ }
  emit();
}

export function resetActivityOrder(): void {
  saved = [];
  try { localStorage.removeItem(ACTIVITY_ORDER_STORAGE_KEY); } catch { /* ignore */ }
  emit();
}
