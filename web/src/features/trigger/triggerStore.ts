/**
 * Shared trigger status store — one poller for all consumers (Inbox badges,
 * Mail reader badges, Agents sidebar role labels), so dozens of rows don't
 * each run their own HTTP loop.
 *
 * Polls every 12s while at least one component is subscribed (paused when the
 * document is hidden) and refreshes immediately on `bridge:trigger-changed`.
 */

import { useEffect, useSyncExternalStore } from 'react';
import type { TriggerItemRow, TriggerStatusResponse } from './WorkbuddyTriggerView';

export const TRIGGER_CHANGED_EVENT = 'bridge:trigger-changed';

let cached: TriggerStatusResponse | null = null;
let inFlight: Promise<TriggerStatusResponse | null> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function loadTriggerSnapshot(force = false): Promise<TriggerStatusResponse | null> {
  if (inFlight && !force) return inFlight;
  inFlight = fetch('/api/workbuddy-trigger/status', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cached = (await res.json()) as TriggerStatusResponse;
      notify();
      return cached;
    })
    .catch(() => null)
    .finally(() => { inFlight = null; });
  return inFlight;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  if (listeners.size === 1) {
    void loadTriggerSnapshot();
    timer = setInterval(() => {
      try { if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; } catch { /* ignore */ }
      void loadTriggerSnapshot();
    }, 12000);
    if (typeof window !== 'undefined') window.addEventListener(TRIGGER_CHANGED_EVENT, onTriggerChanged);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      if (timer) clearInterval(timer);
      timer = null;
      if (typeof window !== 'undefined') window.removeEventListener(TRIGGER_CHANGED_EVENT, onTriggerChanged);
    }
  };
}

function onTriggerChanged(): void {
  void loadTriggerSnapshot(true);
}

function getSnapshotRef(): TriggerStatusResponse | null {
  return cached;
}

export function useTriggerSnapshot(): TriggerStatusResponse | null {
  useEffect(() => {
    // triggers subscribe/unsubscribe lifecycle (keep server fetch on first mount)
  }, []);
  return useSyncExternalStore(subscribe, getSnapshotRef, getSnapshotRef);
}

/** Rename a route's label via the server API and refresh every subscriber immediately. */
export async function renameRouteLabel(agent: string, label: string): Promise<void> {
  const res = await fetch('/api/workbuddy-trigger/route-label', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent, label }),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error?.message) msg = j.error.message; } catch { /* keep status text */ }
    throw new Error(msg);
  }
  cached = (await res.json()) as TriggerStatusResponse;
  notify();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TRIGGER_CHANGED_EVENT));
}

/**
 * Best ledger item for a conversation in the Inbox / Mail badge:
 * - prefer items for the current latestVer that are not superseded;
 * - ignore stale superseded rows when a non-superseded row exists for the same ver;
 * - otherwise newest ver then newest updatedAt.
 */
export function pickTriggerItemForConv(
  items: readonly TriggerItemRow[] | null | undefined,
  conv: string,
  latestVer?: number,
): TriggerItemRow | null {
  const all = (items ?? []).filter((it) => it && it.conv === conv);
  if (!all.length) return null;
  const targetVer = latestVer ?? Math.max(...all.map((it) => Number(it.ver) || 0));
  const atVer = all.filter((it) => Number(it.ver) === targetVer);
  const pool = atVer.length ? atVer : all;
  const live = pool.filter((it) => it.status !== 'superseded');
  const finalPool = live.length ? live : pool;
  return finalPool.slice().sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))[0] || null;
}

/**
 * Should we surface a ledger item's non-done state on the Inbox/Mail badge?
 * Never scare the user with a loud warning for mail the agent has ALREADY read
 * (e.g. old kind-filter skips that were later read manually) or for an old version.
 */
export function shouldShowTriggerBadge(
  it: TriggerItemRow | null,
  latestVer: number | undefined,
  readBy: readonly string[] | undefined,
): boolean {
  if (!it) return false;
  if (it.status === 'done') return true;
  const readByAgent = Array.isArray(readBy) && readBy.includes(it.agent);
  if (readByAgent) return false;
  if (latestVer !== undefined && it.ver < latestVer) return false;
  return true;
}

/** Toggle headless background wake (global, or per route when agent is given). */
export async function setTriggerHeadless(headless: boolean, agent?: string): Promise<void> {
  const res = await fetch('/api/workbuddy-trigger/headless', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(agent ? { headless, agent } : { headless }),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); if (j?.error?.message) msg = j.error.message; } catch { /* keep status text */ }
    throw new Error(msg);
  }
  cached = (await res.json()) as TriggerStatusResponse;
  notify();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TRIGGER_CHANGED_EVENT));
}
