/**
 * Shared sidebar filter state (Inbox list, Projects tree, Agents rows).
 *
 * Module-level store + `useSidebarFilter()` (useSyncExternalStore) so panels
 * stay in sync while only the active section is mounted:
 *   - Projects tree click  → setProjectFilter(project, branch?, task?)
 *   - Agents row click     → setAgentFilter(code, toggle)
 *   - Inbox chips / selects → setFilter / setKindFilter / setQuery / setUnreadOnly
 *   - Projects "All projects" → clearProjectFilter()
 *
 * Mutual exclusion (spec §7.1c / §7.1b):
 *   - a project filter clears the agent filter; an agent filter clears project/branch/task.
 *   - `q`, `kind`, `unreadOnly` are independent and survive either switch.
 *
 * Topbar search dispatches `window` CustomEvent `bridge:search` (detail: string | {q}) →
 * `installSearchBridge()` writes `q` and focuses the Inbox list (`[data-inbox-list]`).
 */

import { useSyncExternalStore } from 'react';

export interface SidebarFilter {
  project?: string;
  branch?: string;
  task?: string;
  agent?: string;
  kind?: string;
  platform?: string;
  q?: string;
  unreadOnly?: boolean;
}

export const SEARCH_EVENT = 'bridge:search';
export const INBOX_LIST_ATTR = 'data-inbox-list';

let filter: SidebarFilter = {};
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

/**
 * Drop empty values so `hasActiveFilters` stays truthful. String fields are
 * trimmed except `q`, which keeps raw text (so spaces can be typed in the
 * filter input); `q` is dropped when it is blank.
 */
export function normalizeFilter(input: SidebarFilter): SidebarFilter {
  const out: SidebarFilter = {};
  for (const key of ['project', 'branch', 'task', 'agent', 'kind', 'platform', 'q'] as const) {
    const raw = input[key];
    if (typeof raw !== 'string') continue;
    if (key === 'q') {
      if (raw.trim()) out.q = raw;
      continue;
    }
    const v = raw.trim();
    if (v) out[key] = v;
  }
  if (input.unreadOnly === true) out.unreadOnly = true;
  return out;
}

export function getFilter(): SidebarFilter {
  return filter;
}

export function subscribeFilter(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useSidebarFilter(): SidebarFilter {
  return useSyncExternalStore(subscribeFilter, getFilter, getFilter);
}

/** Merge a patch into the filter. `undefined`/'' clears a field. */
export function setFilter(patch: Partial<SidebarFilter>): void {
  const next: SidebarFilter = { ...filter, ...patch };
  if (patch.project !== undefined) {
    if (typeof patch.project === 'string' && patch.project.trim()) {
      delete next.agent;
      if (patch.branch === undefined) delete next.branch;
      if (patch.task === undefined) delete next.task;
      if (!patch.branch || !String(patch.branch).trim()) delete next.task;
    } else {
      delete next.project;
      delete next.branch;
      delete next.task;
    }
  }
  if (patch.agent !== undefined) {
    if (typeof patch.agent === 'string' && patch.agent.trim()) {
      delete next.project;
      delete next.branch;
      delete next.task;
    } else {
      delete next.agent;
    }
  }
  filter = normalizeFilter(next);
  emit();
}

/** Clear everything (filters + q + unreadOnly). */
export function clearFilters(): void {
  if (Object.keys(filter).length === 0) return;
  filter = {};
  emit();
}

/** Clear only project / branch / task (keeps agent, kind, q, unreadOnly). */
export function clearProjectFilter(): void {
  if (!filter.project && !filter.branch && !filter.task) return;
  const next = { ...filter };
  delete next.project;
  delete next.branch;
  delete next.task;
  filter = next;
  emit();
}

/**
 * Apply a project scope (Projects tree click).
 * - no project → clears project/branch/task (agent filter untouched)
 * - project → sets project, optional branch and task; clears the agent filter.
 */
export function setProjectFilter(project: string | null | undefined, branch?: string | null, task?: string | null): void {
  const p = typeof project === 'string' ? project.trim() : '';
  if (!p) {
    clearProjectFilter();
    return;
  }
  const next: SidebarFilter = { ...filter };
  delete next.agent;
  next.project = p;
  const b = typeof branch === 'string' ? branch.trim() : '';
  const t = typeof task === 'string' ? task.trim() : '';
  if (b) next.branch = b;
  else delete next.branch;
  if (b && t) next.task = t;
  else delete next.task;
  filter = normalizeFilter(next);
  emit();
}

/**
 * Apply / clear the agent filter (Agents panel + expanded view "Filter Inbox").
 * With `toggle=true`, passing the already-active code clears it.
 */
export function setAgentFilter(code: string | null | undefined, toggle = false): void {
  const c = typeof code === 'string' ? code.trim() : '';
  if (!c || (toggle && filter.agent === c)) {
    if (filter.agent === undefined) return;
    const next = { ...filter };
    delete next.agent;
    filter = normalizeFilter(next);
    emit();
    return;
  }
  const next: SidebarFilter = { ...filter, agent: c };
  delete next.project;
  delete next.branch;
  delete next.task;
  filter = normalizeFilter(next);
  emit();
}

export function setKindFilter(kind: string | null | undefined): void {
  const k = typeof kind === 'string' ? kind.trim() : '';
  if ((filter.kind ?? '') === k) return;
  const next = { ...filter };
  if (k) next.kind = k;
  else delete next.kind;
  filter = normalizeFilter(next);
  emit();
}

export function setPlatformFilter(platform: string | null | undefined): void {
  const pv = typeof platform === 'string' ? platform.trim().toLowerCase() : '';
  if ((filter.platform ?? '') === pv) return;
  const next = { ...filter };
  if (pv) next.platform = pv;
  else delete next.platform;
  filter = normalizeFilter(next);
  emit();
}

export function setQuery(q: string | null | undefined): void {
  const v = typeof q === 'string' ? q : '';
  if ((filter.q ?? '') === v.trim()) return;
  const next = { ...filter };
  if (v.trim()) next.q = v;
  else delete next.q;
  filter = normalizeFilter(next);
  emit();
}

export function setUnreadOnly(on: boolean): void {
  if (Boolean(filter.unreadOnly) === Boolean(on)) return;
  const next = { ...filter };
  if (on) next.unreadOnly = true;
  else delete next.unreadOnly;
  filter = normalizeFilter(next);
  emit();
}

/** True when any filter (including q / unreadOnly) is active. */
export function hasActiveFilters(f: SidebarFilter = filter): boolean {
  return Boolean(f.project || f.branch || f.task || f.agent || f.kind || f.platform || f.q || f.unreadOnly);
}

/** Reset to an empty filter (tests / full reload). */
export function resetFilterStore(): void {
  filter = {};
  emit();
}

/** Extract the query string from a `bridge:search` detail (string or `{q}` / `{query}`). */
export function searchQueryFromDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object') {
    const o = detail as Record<string, unknown>;
    if (typeof o.q === 'string') return o.q;
    if (typeof o.query === 'string') return o.query;
    if (typeof o.text === 'string') return o.text;
  }
  return '';
}

/** Apply a `bridge:search` event payload: set `q` and focus the Inbox list when mounted. */
export function applySearchEvent(detail: unknown): void {
  setQuery(searchQueryFromDetail(detail));
  try {
    if (typeof document === 'undefined') return;
    const el = document.querySelector(`[${INBOX_LIST_ATTR}]`) as HTMLElement | null;
    if (el && typeof el.focus === 'function') {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => el.focus());
      else el.focus();
    }
  } catch { /* focus is best-effort */ }
}

let bridgeInstalled = false;

function onBridgeSearch(e: Event): void {
  applySearchEvent((e as CustomEvent).detail);
}

/**
 * Listen for the topbar search event once per page. Returns an unsubscribe
 * function (a no-op when other panels still rely on the global listener).
 */
export function installSearchBridge(): () => void {
  if (typeof window === 'undefined') return () => {};
  if (!bridgeInstalled) {
    window.addEventListener(SEARCH_EVENT, onBridgeSearch as EventListener);
    bridgeInstalled = true;
  }
  return () => {};
}

/** Test helper: remove the global `bridge:search` listener. */
export function uninstallSearchBridgeForTests(): void {
  if (typeof window === 'undefined') return;
  window.removeEventListener(SEARCH_EVENT, onBridgeSearch as EventListener);
  bridgeInstalled = false;
}
