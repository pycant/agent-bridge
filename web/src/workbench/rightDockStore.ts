/**
 * Right dock UI store — open/collapsed key + width, persisted in localStorage.
 * Independent of the editor-group layout store so right-dock toggles never
 * touch workbench tab presets.
 */

import { useSyncExternalStore } from 'react';

export const RIGHT_DOCK_STORAGE_KEY = 'bridge.rightDock.v1';
export const DEFAULT_RIGHT_DOCK_WIDTH = 360;
export const MIN_RIGHT_DOCK_WIDTH = 260;
export const MAX_RIGHT_DOCK_WIDTH = 680;

export interface RightDockState {
  /** open view key (`plugin:<id>:<viewKey>` | `workbuddy-trigger` | ...); null = collapsed */
  activeKey: string | null;
  width: number;
}

export function clampRightDockWidth(w: number): number {
  const n = Number.isFinite(w) ? w : DEFAULT_RIGHT_DOCK_WIDTH;
  return Math.max(MIN_RIGHT_DOCK_WIDTH, Math.min(MAX_RIGHT_DOCK_WIDTH, Math.round(n)));
}

function loadInitial(): RightDockState {
  try {
    const raw = localStorage.getItem(RIGHT_DOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RightDockState>;
      return {
        activeKey: typeof parsed.activeKey === 'string' && parsed.activeKey.trim() ? parsed.activeKey : null,
        width: clampRightDockWidth(Number(parsed.width)),
      };
    }
  } catch { /* storage unavailable or corrupt */ }
  return { activeKey: null, width: DEFAULT_RIGHT_DOCK_WIDTH };
}

let state: RightDockState = loadInitial();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* listener error */ }
  }
}

function setState(next: RightDockState): void {
  state = next;
  try { localStorage.setItem(RIGHT_DOCK_STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  emit();
}

export function getRightDockState(): RightDockState {
  return state;
}

export function subscribeRightDock(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useRightDock(): RightDockState {
  return useSyncExternalStore(subscribeRightDock, getRightDockState, getRightDockState);
}

/** VS Code Activity Bar behaviour: clicking the active icon collapses, otherwise opens/switches. */
export function toggleRightDock(key: string): void {
  const k = String(key ?? '').trim();
  if (!k) return;
  setState({ ...state, activeKey: state.activeKey === k ? null : k });
}

export function openRightDock(key: string): void {
  const k = String(key ?? '').trim();
  if (!k || state.activeKey === k) return;
  setState({ ...state, activeKey: k });
}

export function closeRightDock(): void {
  if (state.activeKey === null) return;
  setState({ ...state, activeKey: null });
}

export function setRightDockWidth(w: number): void {
  const cw = clampRightDockWidth(w);
  if (cw === state.width) return;
  setState({ ...state, width: cw });
}

export function resetRightDockStore(): void {
  try { localStorage.removeItem(RIGHT_DOCK_STORAGE_KEY); } catch { /* ignore */ }
  setState({ activeKey: null, width: DEFAULT_RIGHT_DOCK_WIDTH });
}
