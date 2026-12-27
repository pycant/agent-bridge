/**
 * Trigger live-run view settings:
 * - `autoOpen`: when new trigger mail/batch arrives, auto-open and focus the single fixed "运行实况" tab
 * - `placement`: where that priority tab is placed —
 *    'new-group'      → create a new editor group to the right and put it in as a priority tab;
 *    'existing-group' → insert at the front of the current/active editor group's tab strip as a priority tab.
 */

import { useSyncExternalStore } from 'react';
import { actions } from '../../core/appStore';

export const LIVE_VIEW_KEY = 'workbuddy-trigger-live';
export const LIVE_VIEW_SETTINGS_KEY = 'bridge.triggerLiveView.v1';

export type LivePlacement = 'new-group' | 'existing-group';

export interface LiveViewSettings {
  autoOpen: boolean;
  placement: LivePlacement;
}

export const DEFAULT_LIVE_VIEW_SETTINGS: LiveViewSettings = { autoOpen: true, placement: 'new-group' };

function loadSettings(): LiveViewSettings {
  try {
    const raw = localStorage.getItem(LIVE_VIEW_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_LIVE_VIEW_SETTINGS };
    const p = JSON.parse(raw) as Partial<LiveViewSettings>;
    return {
      autoOpen: p.autoOpen !== false,
      placement: p.placement === 'existing-group' ? 'existing-group' : 'new-group',
    };
  } catch {
    return { ...DEFAULT_LIVE_VIEW_SETTINGS };
  }
}

let current: LiveViewSettings = loadSettings();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function getLiveViewSettings(): LiveViewSettings {
  return current;
}

export function setLiveViewSettings(patch: Partial<LiveViewSettings>): void {
  current = {
    autoOpen: patch.autoOpen !== undefined ? !!patch.autoOpen : current.autoOpen,
    placement: patch.placement ? (patch.placement === 'existing-group' ? 'existing-group' : 'new-group') : current.placement,
  };
  try { localStorage.setItem(LIVE_VIEW_SETTINGS_KEY, JSON.stringify(current)); } catch { /* ignore */ }
  emit();
}

export function subscribeLiveViewSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useLiveViewSettings(): LiveViewSettings {
  return useSyncExternalStore(subscribeLiveViewSettings, getLiveViewSettings, getLiveViewSettings);
}

/** Open/focus the fixed live-run view as a priority tab using the configured placement. */
export function openTriggerLiveView(placementOverride?: LivePlacement): void {
  const placement = placementOverride || getLiveViewSettings().placement;
  actions.openPriorityView(LIVE_VIEW_KEY, { split: placement === 'new-group' });
}

export function __resetLiveViewSettingsForTests(): void {
  current = { ...DEFAULT_LIVE_VIEW_SETTINGS };
  try { localStorage.removeItem(LIVE_VIEW_SETTINGS_KEY); } catch { /* ignore */ }
  emit();
}
