/**
 * Application store (workbench / layout / snapshot / refresh).
 *
 * - `useAppStore()` → reactive AppState (useSyncExternalStore)
 * - `actions.*`      → mutations (pure reducers exported separately for tests)
 * - Pure workbench reducers: normalizeGroups, reorderTabInGroup, moveTabToGroup,
 *   detachTabToNewGroup, splitTab, closeTab, resizeAdjacentGroups, equalizeGroups,
 *   applyPreset, openViewReducer, openInboxMailReducer, openMailBesideReducer.
 *
 * Settings (appearance / language / candidate ranking / workspace defaults)
 * live in `src/settings/settingsStore.ts`; the candidate perspective is mirrored
 * here (`state.perspective` ↔ settings.candidates.activePerspective).
 *
 * Layout persistence: `localStorage['bridge.layout.v1']` =
 *   `{version, groups:[{id,size,tabs,active}], activeGid, preset, presetName,
 *     sideWidth, sidebar:{visible, section, width}}`
 * (spec §6 fields `groups/activeGid/preset/sideWidth` are all present).
 */

import { useSyncExternalStore } from 'react';
import type { IconName, Snapshot } from '../api/types';
import { api, isMockMode, toBridgeApiError } from '../api/client';
import {
  getActivePerspective,
  getSettings,
  setPerspective as setSettingsPerspective,
} from '../settings/settingsStore';
import { listViews, parseCustomViewKey } from './savedViews';
import { resolveView } from './registry';
import { t } from '../i18n/i18n';

/* ------------------------------------------------------------------ */
/* Constants + types                                                   */
/* ------------------------------------------------------------------ */

export const LAYOUT_STORAGE_KEY = 'bridge.layout.v1';
export const DEFAULT_SIDEBAR_WIDTH = 304;
export const MIN_SIDEBAR_WIDTH = 220;
export const MAX_SIDEBAR_WIDTH = 480;
/** releasing the sidebar drag below this width collapses the sidebar (§6) */
export const SIDEBAR_COLLAPSE_WIDTH = 200;
export const MAX_GROUPS = 3;
export const MIN_GROUP_PX = 180;

export const SIDEBAR_SECTIONS = ['inbox', 'projects', 'candidates', 'agents', 'plugins', 'views'] as const;
export type SidebarSection = (typeof SIDEBAR_SECTIONS)[number];

export const PRESETS = ['Triage', 'Explore', 'Review'] as const;
export type PresetName = (typeof PRESETS)[number];

export interface Group {
  id: string;
  /** width weight: width = size / Σsize (single group is always 1) */
  size: number;
  /** tab keys in strip order */
  tabs: string[];
  active: string | null;
}

export interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'ok' | 'warn' | 'error';
}

export interface UiState {
  loading: boolean;
  error: string | null;
  toast: ToastMessage | null;
  /** true once the first snapshot request has settled (success or error) */
  ready: boolean;
}

export interface SidebarState {
  visible: boolean;
  section: SidebarSection;
  width: number;
}

export interface RefreshState {
  lastRefreshAt: number | null;
  intervalMs: number;
  polling: boolean;
  error: string | null;
  mock: boolean;
}

export interface WorkbenchState {
  groups: Group[];
  activeGid: string;
  presetName: PresetName;
  /** tab keys opened from the Inbox list (rendered with the accent icon + "priority tab" tooltip) */
  priorityTabs: string[];
}

export interface AppState extends WorkbenchState {
  snapshot: Snapshot | null;
  ui: UiState;
  sidebar: SidebarState;
  /** candidate perspective; mirrored from settings.candidates.activePerspective */
  perspective: string;
  refreshState: RefreshState;
}

/** Serialized layout (`localStorage['bridge.layout.v1']`). */
export interface LayoutPersisted {
  version: number;
  groups: Group[];
  activeGid: string;
  preset: PresetName;
  presetName: PresetName;
  sideWidth: number;
  sidebar: SidebarState;
}

export interface TabDescription {
  key: string;
  title: string;
  icon: IconName;
  priority: boolean;
  kind: 'builtin' | 'plugin' | 'custom' | 'unknown';
}

/* ------------------------------------------------------------------ */
/* Key helpers                                                         */
/* ------------------------------------------------------------------ */

/** Last 4 chars of a conv id (`c-1797916975523-c164` → `c164`); full id when shorter. */
export function shortConv(conv: string): string {
  const s = String(conv ?? '');
  return s.length > 4 ? s.slice(-4) : s;
}

export function mailKey(conv: string): string {
  return `mail:${conv}`;
}

export function editKey(conv: string): string {
  return `edit:${conv}`;
}

export function editNewKey(): string {
  return 'edit:new';
}

export function detailsKey(conv: string): string {
  return `details:${conv}`;
}

/** Extract the conv id from `mail:<conv>` / `edit:<conv>` / `details:<conv>` keys (null otherwise). */
export function convFromKey(key: string): string | null {
  for (const prefix of ['mail:', 'edit:', 'details:']) {
    if (key.startsWith(prefix)) {
      const rest = key.slice(prefix.length);
      if (!rest || rest === 'new') return null;
      return rest;
    }
  }
  return null;
}

export function clampSidebarWidth(width: number): number {
  const n = Number(width);
  if (!Number.isFinite(n)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(n)));
}

/* ------------------------------------------------------------------ */
/* Pure workbench reducers                                             */
/* ------------------------------------------------------------------ */

function nextGid(existing: Group[]): string {
  let max = 0;
  for (const g of existing) {
    const m = /^g(\d+)$/.exec(g.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  let n = max + 1;
  while (existing.some((g) => g.id === `g${n}`)) n += 1;
  return `g${n}`;
}

function cloneGroups(groups: Group[]): Group[] {
  return groups.map((g) => ({ id: g.id, size: g.size, tabs: [...g.tabs], active: g.active }));
}

/**
 * Normalize editor groups:
 * - drop empty groups when at least one non-empty group exists;
 * - when all groups are empty keep only the first (lone empty group → "Open a view");
 * - fix `active` (must be one of the tabs);
 * - more than 3 groups → merge the extras into the 3rd group (tabs appended, sizes summed);
 * - a single group gets size 1; invalid sizes fall back to 1.
 */
export function normalizeGroups(input: Group[]): Group[] {
  let groups: Group[] = (Array.isArray(input) ? input : []).map((g) => ({
    id: String(g.id),
    size: typeof g.size === 'number' && Number.isFinite(g.size) && g.size > 0 ? g.size : 1,
    tabs: Array.isArray(g.tabs) ? g.tabs.filter((t) => typeof t === 'string') : [],
    active: typeof g.active === 'string' ? g.active : null,
  }));
  const nonEmpty = groups.filter((g) => g.tabs.length > 0);
  if (nonEmpty.length === 0) {
    const keep = groups[0] ?? { id: 'g1', size: 1, tabs: [], active: null };
    return [{ id: keep.id, size: 1, tabs: [], active: null }];
  }
  groups = nonEmpty;
  if (groups.length > MAX_GROUPS) {
    const extra = groups.splice(MAX_GROUPS);
    const target = groups[MAX_GROUPS - 1];
    for (const g of extra) {
      target.tabs.push(...g.tabs);
      target.size += g.size;
    }
  }
  for (const g of groups) {
    if (g.active && !g.tabs.includes(g.active)) g.active = g.tabs[0] ?? null;
    if (!g.active && g.tabs.length) g.active = g.tabs[0];
  }
  if (groups.length === 1) groups[0].size = 1;
  const sum = groups.reduce((n, g) => n + g.size, 0);
  if (!(sum > 0)) for (const g of groups) g.size = 1;
  return groups;
}

/** Initial workbench: one empty group (shows "No open tabs / Open a view"). */
export function createInitialWorkbench(presetName: PresetName = 'Triage'): WorkbenchState {
  return { groups: [{ id: 'g1', size: 1, tabs: [], active: null }], activeGid: 'g1', presetName, priorityTabs: [] };
}

function findTabGroup(groups: Group[], key: string): Group | null {
  for (const g of groups) if (g.tabs.includes(key)) return g;
  return null;
}

function blankWorkbench(presetName: PresetName): WorkbenchState {
  const groups: Group[] = [{ id: 'g1', size: 1, tabs: [], active: null }];
  return { groups, activeGid: groups[0].id, presetName, priorityTabs: [] };
}

/** Reorder a tab inside one group; `toIndex` is the final index within that group's tab list. */
export function reorderTabInGroup(groups: Group[], gid: string, tabKey: string, toIndex: number): Group[] {
  const gi = groups.findIndex((g) => g.id === gid);
  if (gi < 0) return groups;
  const g = groups[gi];
  const from = g.tabs.indexOf(tabKey);
  if (from < 0) return groups;
  const to = Math.max(0, Math.min(g.tabs.length - 1, Math.trunc(Number.isFinite(toIndex) ? toIndex : from)));
  if (to === from) return groups;
  const tabs = [...g.tabs];
  tabs.splice(from, 1);
  tabs.splice(to, 0, tabKey);
  return groups.map((x, i) => (i === gi ? { ...x, tabs, active: x.active ?? tabKey } : x));
}

/** Move a tab into another group (append or insert at `index`); same group → reorder. Empty source groups are recycled. */
export function moveTabToGroup(ws: WorkbenchState, tabKey: string, fromGid: string, targetGid: string, index?: number): WorkbenchState {
  if (fromGid === targetGid) {
    if (index === undefined) return ws;
    const groups = reorderTabInGroup(ws.groups, fromGid, tabKey, index);
    return groups === ws.groups ? ws : { ...ws, groups };
  }
  const groups = cloneGroups(ws.groups);
  const from = groups.find((g) => g.id === fromGid);
  const target = groups.find((g) => g.id === targetGid);
  if (!from || !target) return ws;
  const fromIdx = from.tabs.indexOf(tabKey);
  if (fromIdx < 0) return ws;
  from.tabs.splice(fromIdx, 1);
  if (from.active === tabKey) from.active = from.tabs[Math.min(fromIdx, from.tabs.length - 1)] ?? null;
  const insertAt = index === undefined ? target.tabs.length : Math.max(0, Math.min(target.tabs.length, Math.trunc(index)));
  target.tabs.splice(insertAt, 0, tabKey);
  target.active = tabKey;
  const trimmed = from.tabs.length === 0 ? groups.filter((g) => g !== from) : groups;
  const norm = normalizeGroups(trimmed);
  const activeGid = norm.some((g) => g.id === targetGid) ? targetGid : norm[0].id;
  return { ...ws, groups: norm, activeGid };
}

/**
 * Detach a tab out of the editor area into a new standalone group (placed after
 * its source group, or at group position `index`). With 3 groups already open
 * this degrades to merging into the nearest group (right neighbour, else left).
 */
export function detachTabToNewGroup(ws: WorkbenchState, tabKey: string, fromGid: string, index?: number): WorkbenchState {
  const fromIdx = ws.groups.findIndex((g) => g.id === fromGid);
  if (fromIdx < 0) return ws;
  const from = ws.groups[fromIdx];
  const ti = from.tabs.indexOf(tabKey);
  if (ti < 0) return ws;
  if (ws.groups.length >= MAX_GROUPS) {
    const fallback = ws.groups[fromIdx + 1] ?? ws.groups[fromIdx - 1];
    if (!fallback || fallback.id === fromGid) return ws;
    return moveTabToGroup(ws, tabKey, fromGid, fallback.id);
  }
  if (from.tabs.length === 1) {
    // already alone in its group: optionally reposition the group
    if (index === undefined) return ws;
    const groups = cloneGroups(ws.groups);
    const [g] = groups.splice(fromIdx, 1);
    const at = Math.max(0, Math.min(groups.length, Math.trunc(index)));
    groups.splice(at, 0, g);
    return { ...ws, groups, activeGid: g.id };
  }
  const groups = cloneGroups(ws.groups);
  const src = groups[fromIdx];
  src.tabs.splice(ti, 1);
  if (src.active === tabKey) src.active = src.tabs[Math.min(ti, src.tabs.length - 1)] ?? null;
  const ng: Group = { id: nextGid(groups), size: 1, tabs: [tabKey], active: tabKey };
  const at = index === undefined ? fromIdx + 1 : Math.max(0, Math.min(groups.length, Math.trunc(index)));
  groups.splice(at, 0, ng);
  const norm = normalizeGroups(groups);
  return { ...ws, groups: norm, activeGid: ng.id };
}

/**
 * Drag a tab to the left/right edge of `targetGid` → split it into a new group
 * on that side. With 3 groups already open this degrades to merging into the
 * target group.
 */
export function splitTab(ws: WorkbenchState, tabKey: string, fromGid: string, targetGid: string, side: 'left' | 'right'): WorkbenchState {
  const groups0 = ws.groups;
  const from = groups0.find((g) => g.id === fromGid);
  const target = groups0.find((g) => g.id === targetGid);
  if (!from || !target) return ws;
  if (!from.tabs.includes(tabKey)) return ws;
  if (groups0.length >= MAX_GROUPS) {
    if (from.id === target.id) return ws;
    return moveTabToGroup(ws, tabKey, fromGid, targetGid);
  }
  if (from.id === target.id && from.tabs.length === 1) return ws; // nothing to split
  const groups = cloneGroups(groups0);
  const src = groups.find((g) => g.id === fromGid)!;
  const ti = src.tabs.indexOf(tabKey);
  src.tabs.splice(ti, 1);
  if (src.active === tabKey) src.active = src.tabs[Math.min(ti, src.tabs.length - 1)] ?? null;
  const ng: Group = { id: nextGid(groups), size: 1, tabs: [tabKey], active: tabKey };
  const tIdx = groups.findIndex((g) => g.id === targetGid);
  groups.splice(side === 'left' ? tIdx : tIdx + 1, 0, ng);
  const norm = normalizeGroups(groups);
  return { ...ws, groups: norm, activeGid: ng.id };
}

/**
 * Close a tab. If the group becomes empty and other groups exist, the group is
 * removed and its space is given back; closing the last tab of the sole group
 * keeps that group (empty → "Open a view" placeholder). The priority flag of
 * the closed tab is cleared.
 */
export function closeTab(ws: WorkbenchState, gid: string, key: string): WorkbenchState {
  const gi = ws.groups.findIndex((g) => g.id === gid);
  if (gi < 0) return ws;
  const g = ws.groups[gi];
  const ti = g.tabs.indexOf(key);
  if (ti < 0) return ws;
  const groups = cloneGroups(ws.groups);
  const src = groups[gi];
  src.tabs.splice(ti, 1);
  if (src.active === key) src.active = src.tabs[Math.min(ti, src.tabs.length - 1)] ?? null;
  const norm = normalizeGroups(groups);
  let activeGid = ws.activeGid;
  if (!norm.some((x) => x.id === activeGid)) {
    activeGid = norm[Math.max(0, Math.min(gi, norm.length - 1))].id;
  }
  if (!norm.some((x) => x.id === activeGid)) activeGid = norm[0].id;
  const priorityTabs = ws.priorityTabs.filter((k) => k !== key);
  return { ...ws, groups: norm, activeGid, priorityTabs };
}

/**
 * Resize two adjacent groups (A left, B right) by pixels: `newLeftPx` for A
 * within `totalPx` (A + B). Clamps so both keep at least 180px. Sizes keep
 * their sum (`width = size / Σsize`).
 */
export function resizeAdjacentGroups(groups: Group[], gidA: string, gidB: string, newLeftPx: number, totalPx: number): Group[] {
  const ia = groups.findIndex((g) => g.id === gidA);
  const ib = groups.findIndex((g) => g.id === gidB);
  if (ia < 0 || ib < 0 || ia === ib) return groups;
  if (!(totalPx > MIN_GROUP_PX * 2)) return groups;
  const left = Math.min(totalPx - MIN_GROUP_PX, Math.max(MIN_GROUP_PX, newLeftPx));
  const sa = groups[ia].size > 0 ? groups[ia].size : 1;
  const sb = groups[ib].size > 0 ? groups[ib].size : 1;
  const sum = sa + sb;
  const sizeA = sum * (left / totalPx);
  const sizeB = sum - sizeA;
  return groups.map((g, i) => (i === ia ? { ...g, size: sizeA } : i === ib ? { ...g, size: sizeB } : g));
}

/** Double-click on a group splitter → both groups get the average size (equal widths). */
export function equalizeGroups(groups: Group[], gidA: string, gidB: string): Group[] {
  const ia = groups.findIndex((g) => g.id === gidA);
  const ib = groups.findIndex((g) => g.id === gidB);
  if (ia < 0 || ib < 0 || ia === ib) return groups;
  const avg = ((groups[ia].size > 0 ? groups[ia].size : 1) + (groups[ib].size > 0 ? groups[ib].size : 1)) / 2;
  return groups.map((g, i) => (i === ia || i === ib ? { ...g, size: avg } : g));
}

/** Pick a sensible default conversation for presets: HUMAN-addressed first, non-info, multi-version, then newest. */
export function pickDefaultConv(snapshot: Snapshot | null | undefined, preferred?: string | null): string | null {
  if (preferred) return preferred;
  const convs = snapshot?.conversations ?? [];
  if (!convs.length) return null;
  const score = (c: Snapshot['conversations'][number]) => {
    let s = 0;
    if (Array.isArray(c.to) && (c.to.includes('HUMAN') || c.to.includes('ALL'))) s += 4;
    if (c.owner === 'HUMAN' || c.from === 'HUMAN') s += 4;
    if (c.kind !== 'info') s += 2;
    if (c.latestVer > 1) s += 1;
    return s;
  };
  let best = convs[0];
  let bestScore = score(best);
  for (const c of convs) {
    const s = score(c);
    if (s > bestScore) { best = c; bestScore = s; }
  }
  return best.conv;
}

/**
 * Workspace presets (spec §6):
 * - Triage:  group 1 [Mail · conv, Graph, Timeline] / group 2 [Edit · conv, Details · conv] → Mail | Edit
 * - Explore: same two stacks, active tabs Graph | Details
 * - Review:  same two stacks, active tabs Timeline | Edit
 * Without a conversation the Mail/Details tabs are skipped (Edit falls back to `edit:new`).
 */
export function applyPreset(name: PresetName | string, snapshot: Snapshot | null = null, opts: { conv?: string | null } = {}): WorkbenchState {
  const preset: PresetName = name === 'Explore' || name === 'Review' ? name : 'Triage';
  const conv = pickDefaultConv(snapshot, opts.conv);
  const mKey = conv ? mailKey(conv) : null;
  const eKey = conv ? editKey(conv) : 'edit:new';
  const dKey = conv ? detailsKey(conv) : null;
  const g1Tabs = [mKey, 'graph', 'timeline'].filter((k): k is string => Boolean(k));
  const g2Tabs = [eKey, dKey].filter((k): k is string => Boolean(k));
  const g1Active = preset === 'Explore' ? 'graph' : preset === 'Review' ? 'timeline' : (mKey ?? 'graph');
  const g2Active = preset === 'Explore' ? (dKey ?? eKey) : eKey;
  const groups: Group[] = [
    { id: 'g1', size: 1, tabs: g1Tabs, active: g1Active },
    { id: 'g2', size: 1, tabs: g2Tabs, active: g2Active },
  ];
  const norm = normalizeGroups(groups);
  return { groups: norm, activeGid: norm[0].id, presetName: preset, priorityTabs: [] };
}

export interface OpenViewOptions {
  /** target group (defaults to the active group) */
  gid?: string;
  /** open in a new group to the right of the target (if < 3 groups) */
  split?: boolean;
}

/**
 * Open/focus a view key (VS Code semantics):
 * - key already open in any group → focus that tab/group (never duplicated);
 * - `split` → new group right of the target (degrades to the target group at 3 groups);
 * - otherwise append to the target group and activate it;
 * - clears the Inbox priority flag for the key (Graph / Timeline / + menu are normal tabs).
 */
export function openViewReducer(ws: WorkbenchState, key: string, opts: OpenViewOptions = {}): WorkbenchState {
  const cleared = ws.priorityTabs.filter((k) => k !== key);
  const existing = findTabGroup(ws.groups, key);
  if (existing) {
    const groups = ws.groups.map((g) => (g.id === existing.id ? { ...g, active: key } : g));
    return { ...ws, groups, activeGid: existing.id, priorityTabs: cleared };
  }
  const groups = cloneGroups(ws.groups);
  let targetIdx = opts.gid ? groups.findIndex((g) => g.id === opts.gid) : groups.findIndex((g) => g.id === ws.activeGid);
  if (targetIdx < 0) targetIdx = 0;
  const target = groups[targetIdx];
  if (opts.split && groups.length < MAX_GROUPS) {
    const ng: Group = { id: nextGid(groups), size: 1, tabs: [key], active: key };
    groups.splice(targetIdx + 1, 0, ng);
    const norm = normalizeGroups(groups);
    return { ...ws, groups: norm, activeGid: ng.id, priorityTabs: cleared };
  }
  target.tabs.push(key);
  target.active = key;
  const norm = normalizeGroups(groups);
  return { ...ws, groups: norm, activeGid: target.id, priorityTabs: cleared };
}

/**
 * Inbox card → priority tab (§7.1): add `mail:<conv>` at the FRONT of the
 * active group's tab strip and activate it. If the tab already exists in any
 * group, focus it instead. Either way the priority flag is set (accent icon).
 */
export function openInboxMailReducer(ws: WorkbenchState, conv: string): WorkbenchState {
  const key = mailKey(conv);
  const priorityTabs = ws.priorityTabs.includes(key) ? ws.priorityTabs : [...ws.priorityTabs, key];
  const existing = findTabGroup(ws.groups, key);
  if (existing) {
    const groups = ws.groups.map((g) => (g.id === existing.id ? { ...g, active: key } : g));
    return { ...ws, groups, activeGid: existing.id, priorityTabs };
  }
  const groups = cloneGroups(ws.groups);
  let idx = groups.findIndex((g) => g.id === ws.activeGid);
  if (idx < 0) idx = 0;
  const target = groups[idx];
  target.tabs.unshift(key);
  target.active = key;
  const norm = normalizeGroups(groups);
  if (!norm.some((g) => g.id === target.id)) {
    // should not happen (target now non-empty), keep the normalized result anyway
    return { ...ws, groups: norm, activeGid: norm[0].id, priorityTabs };
  }
  return { ...ws, groups: norm, activeGid: target.id, priorityTabs };
}


/**
 * Open or focus a priority view tab (inserted at the FRONT of its group's strip, accent icon):
 * - `opts.split` (and fewer than MAX_GROUPS): open in a NEW group to the right of the target/active group;
 *   if already open in a multi-tab group, move it out to its own group; if it is already alone in a
 *   group, just focus that group;
 * - otherwise insert at the front of the target group (or focus it in place if already open) and set
 *   `priorityTabs` so `describeTab` marks it as a priority tab.
 */
export function openPriorityViewReducer(ws: WorkbenchState, key: string, opts: OpenViewOptions = {}): WorkbenchState {
  const priorityTabs = ws.priorityTabs.includes(key) ? [...ws.priorityTabs] : [...ws.priorityTabs, key];
  const existing = findTabGroup(ws.groups, key);
  if (existing) {
    if (opts.split && existing.tabs.length > 1 && ws.groups.length < MAX_GROUPS) {
      const idx = ws.groups.findIndex((g) => g.id === existing.id);
      const groups = cloneGroups(ws.groups);
      groups[idx] = { ...groups[idx], tabs: groups[idx].tabs.filter((t) => t !== key) };
      if (groups[idx].active === key) groups[idx].active = groups[idx].tabs[0] || null;
      const ng: Group = { id: nextGid(groups), size: 1, tabs: [key], active: key };
      groups.splice(idx + 1, 0, ng);
      return { ...ws, groups: normalizeGroups(groups), activeGid: ng.id, priorityTabs };
    }
    const groups = ws.groups.map((g) => (g.id === existing.id ? { ...g, active: key } : g));
    return { ...ws, groups, activeGid: existing.id, priorityTabs };
  }
  const groups = cloneGroups(ws.groups);
  let targetIdx = opts.gid ? groups.findIndex((g) => g.id === opts.gid) : groups.findIndex((g) => g.id === ws.activeGid);
  if (targetIdx < 0) targetIdx = 0;
  if (opts.split && groups.length < MAX_GROUPS) {
    const ng: Group = { id: nextGid(groups), size: 1, tabs: [key], active: key };
    groups.splice(targetIdx + 1, 0, ng);
    return { ...ws, groups: normalizeGroups(groups), activeGid: ng.id, priorityTabs };
  }
  const target = groups[targetIdx];
  target.tabs.unshift(key);
  target.active = key;
  return { ...ws, groups: normalizeGroups(groups), activeGid: target.id, priorityTabs };
}

/**
 * Graph / Timeline click (or openView with `defaultGroup:'right'`): open
 * `mail:<conv>` in the group right of `fromKey`'s group; create a new group on
 * the right when none exists (< 3 groups); at 3 groups use the rightmost group.
 * If the key already exists anywhere → just focus it. Clears its priority flag.
 */
export function openMailBesideReducer(ws: WorkbenchState, fromKey: string, conv: string): WorkbenchState {
  const key = mailKey(conv);
  const priorityTabs = ws.priorityTabs.filter((k) => k !== key);
  const existing = findTabGroup(ws.groups, key);
  if (existing) {
    const groups = ws.groups.map((g) => (g.id === existing.id ? { ...g, active: key } : g));
    return { ...ws, groups, activeGid: existing.id, priorityTabs };
  }
  const groups = cloneGroups(ws.groups);
  let anchorIdx = groups.findIndex((g) => g.tabs.includes(fromKey));
  if (anchorIdx < 0) anchorIdx = groups.findIndex((g) => g.id === ws.activeGid);
  if (anchorIdx < 0) anchorIdx = 0;
  const rightIdx = anchorIdx + 1 < groups.length ? anchorIdx + 1 : (groups.length < MAX_GROUPS ? -1 : groups.length - 1);
  if (rightIdx >= 0) {
    const g = groups[rightIdx];
    g.tabs.push(key);
    g.active = key;
    return { ...ws, groups: normalizeGroups(groups), activeGid: g.id, priorityTabs };
  }
  const ng: Group = { id: nextGid(groups), size: 1, tabs: [key], active: key };
  groups.splice(anchorIdx + 1, 0, ng);
  return { ...ws, groups: normalizeGroups(groups), activeGid: ng.id, priorityTabs };
}

/** Activate a tab that is already in group `gid`. */
export function activateTabReducer(ws: WorkbenchState, gid: string, key: string): WorkbenchState {
  const g = ws.groups.find((x) => x.id === gid);
  if (!g || !g.tabs.includes(key)) return ws;
  const groups = ws.groups.map((x) => (x.id === gid ? { ...x, active: key } : x));
  return { ...ws, groups, activeGid: gid };
}

/** Activate a group (focus its strip / current tab). */
export function setActiveGroupReducer(ws: WorkbenchState, gid: string): WorkbenchState {
  if (!ws.groups.some((g) => g.id === gid)) return ws;
  return { ...ws, activeGid: gid };
}

/* ------------------------------------------------------------------ */
/* Layout serialization                                                */
/* ------------------------------------------------------------------ */

export function serializeLayout(state: Pick<AppState, 'groups' | 'activeGid' | 'presetName' | 'sidebar'>): LayoutPersisted {
  const groups = cloneGroups(normalizeGroups(state.groups));
  const sidebar: SidebarState = {
    visible: Boolean(state.sidebar.visible),
    section: (SIDEBAR_SECTIONS as readonly string[]).includes(state.sidebar.section) ? state.sidebar.section : 'inbox',
    width: clampSidebarWidth(state.sidebar.width),
  };
  const presetName: PresetName = (PRESETS as readonly string[]).includes(state.presetName) ? state.presetName : 'Triage';
  const activeGid = groups.some((g) => g.id === state.activeGid) ? state.activeGid : groups[0].id;
  return {
    version: 1,
    groups,
    activeGid,
    preset: presetName,
    presetName,
    sideWidth: sidebar.width,
    sidebar,
  };
}

function readLayoutRaw(): LayoutPersisted | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const rawGroups = Array.isArray(o.groups) ? o.groups : [];
    const groups: Group[] = [];
    for (const item of rawGroups) {
      if (!item || typeof item !== 'object') continue;
      const g = item as Record<string, unknown>;
      if (typeof g.id !== 'string' || !g.id || groups.some((x) => x.id === g.id)) continue;
      const rawTabs = Array.isArray(g.tabs) ? g.tabs.filter((tk): tk is string => typeof tk === 'string' && tk.length > 0) : [];
      const tabs = rawTabs.filter((tk, i) => rawTabs.indexOf(tk) === i);
      groups.push({
        id: g.id,
        size: typeof g.size === 'number' && Number.isFinite(g.size) && g.size > 0 ? g.size : 1,
        tabs,
        active: typeof g.active === 'string' ? g.active : null,
      });
    }
    if (!groups.length) return null;
    const norm = normalizeGroups(groups);
    const activeGid = typeof o.activeGid === 'string' && norm.some((g) => g.id === o.activeGid) ? o.activeGid : norm[0].id;
    const presetRaw = (o.presetName ?? o.preset) as string | undefined;
    const presetName: PresetName = presetRaw === 'Explore' || presetRaw === 'Review' ? presetRaw : 'Triage';
    const sb = (o.sidebar && typeof o.sidebar === 'object' ? o.sidebar : {}) as Record<string, unknown>;
    const widthRaw = typeof sb.width === 'number' ? sb.width : (typeof o.sideWidth === 'number' ? o.sideWidth : DEFAULT_SIDEBAR_WIDTH);
    const section: SidebarSection = (SIDEBAR_SECTIONS as readonly string[]).includes(String(sb.section)) ? (sb.section as SidebarSection) : 'inbox';
    const visible = typeof sb.visible === 'boolean' ? sb.visible : true;
    const width = clampSidebarWidth(widthRaw);
    return { version: 1, groups: norm, activeGid, preset: presetName, presetName, sideWidth: width, sidebar: { width, section, visible } };
  } catch {
    return null;
  }
}

/** Read the persisted layout (`bridge.layout.v1`); null when absent/corrupt. */
export function loadLayout(): LayoutPersisted | null {
  return readLayoutRaw();
}

function writeLayout(layout: LayoutPersisted): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    /* ignore quota / privacy errors */
  }
}

/* ------------------------------------------------------------------ */
/* Tab descriptions                                                    */
/* ------------------------------------------------------------------ */

const BUILTIN_TAB_ICONS: Record<string, IconName> = {
  graph: 'graph',
  timeline: 'timeline',
  projects: 'folder',
  candidates: 'funnel',
  agents: 'people',
};

const BUILTIN_TAB_TITLES: Record<string, string> = {
  graph: 'tab.graph',
  timeline: 'tab.timeline',
  projects: 'tab.projects',
  candidates: 'tab.candidates',
  agents: 'tab.agents',
};

/**
 * Resolve a tab key → `{title, icon, priority}`:
 * - `mail:<conv>` → `Mail · <short>`, `edit:<conv>` → `Edit · <short>`, `edit:new` → `New message`,
 *   `details:<conv>` → `Details · <short>`; `graph|timeline|projects|candidates|agents` → localized titles;
 * - registered views (registry) win for `plugin:<id>:<key>` / other custom keys;
 * - unregistered `plugin:<id>:<key>` → `Plugin · <key>`, `custom:<id>` → saved view title or `View · <id>`.
 * `priority` reflects the Inbox priority-tab flag (from the live app state).
 */
export function describeTab(key: string, snapshot?: Snapshot | null): TabDescription {
  const priority = state.priorityTabs.includes(key);
  if (key === 'edit:new') return { key, title: t('tab.newMessage'), icon: 'edit', priority, kind: 'builtin' };
  if (key.startsWith('mail:')) {
    const id = key.slice(5);
    const snap = snapshot !== undefined ? snapshot : state.snapshot;
    const conv = snap?.conversations.find((c) => c.conv === id);
    const subj = conv?.subject ? conv.subject.trim() : '';
    if (subj) {
      const shortTitle = subj.length > 14 ? `${subj.slice(0, 13)}…` : subj;
      return { key, title: shortTitle, icon: 'mail', priority, kind: 'builtin' };
    }
    return { key, title: t('tab.mail', { short: shortConv(id) }), icon: 'mail', priority, kind: 'builtin' };
  }
  if (key.startsWith('edit:')) return { key, title: t('tab.edit', { short: shortConv(key.slice(5)) }), icon: 'edit', priority, kind: 'builtin' };
  if (key.startsWith('details:')) return { key, title: t('tab.details', { short: shortConv(key.slice(8)) }), icon: 'details', priority, kind: 'builtin' };
  if (key in BUILTIN_TAB_TITLES) return { key, title: t(BUILTIN_TAB_TITLES[key]), icon: BUILTIN_TAB_ICONS[key], priority, kind: 'builtin' };
  if (key.startsWith('custom:')) {
    const id = parseCustomViewKey(key);
    const view = id ? listViews().find((v) => v.id === id) : undefined;
    if (view) return { key, title: view.title, icon: view.icon, priority, kind: 'custom' };
    const reg = resolveView(key);
    if (reg) return { key, title: reg.title, icon: reg.icon, priority, kind: 'custom' };
    return { key, title: t('tab.custom', { id: id ?? '' }), icon: 'custom', priority, kind: 'custom' };
  }
  if (key.startsWith('plugin:')) {
    const reg = resolveView(key);
    if (reg) return { key, title: reg.title, icon: reg.icon, priority, kind: 'plugin' };
    const tail = key.slice('plugin:'.length);
    return { key, title: t('tab.plugin', { key: tail }), icon: 'plug', priority, kind: 'plugin' };
  }
  const reg = resolveView(key);
  if (reg) return { key, title: reg.title, icon: reg.icon, priority, kind: reg.kind ?? 'builtin' };
  return { key, title: t('tab.unknown', { key }), icon: 'custom', priority, kind: 'unknown' };
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

let toastSeq = 0;
let lastAppliedGeneratedAt: string | null = null;
let pollingTimer: ReturnType<typeof setInterval> | null = null;
let focusRefreshBound = false;
let lastFocusRefreshAt = 0;

/** Refresh immediately when the window regains focus or becomes visible again (polling pauses while hidden). */
function bindFocusCatchUpRefresh(): void {
  if (focusRefreshBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  focusRefreshBound = true;
  const onWake = () => {
    try { if (document.visibilityState === 'hidden') return; } catch { /* ignore */ }
    const now = Date.now();
    if (now - lastFocusRefreshAt < 800) return;
    lastFocusRefreshAt = now;
    void actions.refreshSnapshot();
  };
  window.addEventListener('focus', onWake);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onWake();
  });
}
/** preset waiting for the first snapshot (so Mail/Edit presets can use a real conversation) */
let pendingPreset: PresetName | null = null;
let initialized = false;

function initialState(): AppState {
  const s = getSettings();
  const ws = createInitialWorkbench(s.workspace.defaultPreset);
  return {
    ...ws,
    snapshot: null,
    ui: { loading: true, error: null, toast: null, ready: false },
    sidebar: { visible: true, section: 'inbox', width: DEFAULT_SIDEBAR_WIDTH },
    perspective: getActivePerspective(),
    refreshState: { lastRefreshAt: null, intervalMs: s.workspace.refreshInterval, polling: false, error: null, mock: isMockMode() },
  };
}

let state: AppState = initialState();
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  emit();
}

export function getAppState(): AppState {
  return state;
}

export function subscribeAppState(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Reactive app state hook. Pick fields inside components (the object identity changes on every action). */
export function useAppStore(): AppState {
  return useSyncExternalStore(subscribeAppState, getAppState, getAppState);
}

export function isPriorityTab(key: string): boolean {
  return state.priorityTabs.includes(key);
}

function ws(): WorkbenchState {
  return { groups: state.groups, activeGid: state.activeGid, presetName: state.presetName, priorityTabs: state.priorityTabs };
}

function persistLayout(): void {
  writeLayout(serializeLayout(state));
}

function applyWorkbench(next: WorkbenchState, opts: { persist?: boolean } = {}): void {
  const persist = opts.persist !== false;
  setState({ groups: next.groups, activeGid: next.activeGid, presetName: next.presetName, priorityTabs: next.priorityTabs });
  if (persist) persistLayout();
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export const actions = {
  /**
   * Boot the GUI: load layout (per `workspace.restoreTabs`), sync perspective,
   * fetch the snapshot, apply the default preset when there is no saved layout,
   * then start polling (skipped in test mode).
   */
  async init(): Promise<void> {
    initialized = true;
    const s = getSettings();
    const saved = loadLayout();
    if (saved && s.workspace.restoreTabs !== 'never') {
      pendingPreset = null;
      state = {
        ...state,
        groups: saved.groups,
        activeGid: saved.activeGid,
        presetName: saved.presetName,
        priorityTabs: [],
        sidebar: { ...saved.sidebar },
        perspective: getActivePerspective(),
        refreshState: { ...state.refreshState, intervalMs: s.workspace.refreshInterval },
      };
    } else {
      pendingPreset = s.workspace.defaultPreset;
      const blank = blankWorkbench(s.workspace.defaultPreset);
      state = {
        ...state,
        ...blank,
        sidebar: { visible: true, section: 'inbox', width: DEFAULT_SIDEBAR_WIDTH },
        perspective: getActivePerspective(),
        refreshState: { ...state.refreshState, intervalMs: s.workspace.refreshInterval },
      };
    }
    emit();
    await actions.refreshSnapshot();
    if (typeof import.meta !== 'undefined' && import.meta.env?.MODE !== 'test') {
      actions.startPolling(s.workspace.refreshInterval);
    }
  },

  /** Fetch `GET /api/snapshot`; never throws (errors land in `ui.error` / `refreshState.error`). */
  async refreshSnapshot(): Promise<Snapshot | null> {
    setState({ ui: { ...state.ui, loading: state.snapshot === null, error: null } });
    try {
      const snap = await api.snapshot();
      lastAppliedGeneratedAt = snap.generatedAt;
      const s = getSettings();
      setState({
        snapshot: snap,
        ui: { ...state.ui, loading: false, error: null, ready: true },
        refreshState: { ...state.refreshState, lastRefreshAt: Date.now(), error: null, mock: isMockMode(), intervalMs: s.workspace.refreshInterval },
      });
      if (pendingPreset) {
        const preset = pendingPreset;
        pendingPreset = null;
        applyWorkbench(applyPreset(preset, snap), { persist: true });
      }
      return snap;
    } catch (e) {
      const err = toBridgeApiError(e);
      setState({
        ui: { ...state.ui, loading: false, error: err.message, ready: true },
        refreshState: { ...state.refreshState, error: err.message, mock: isMockMode() },
      });
      return null;
    }
  },

  /** Open or focus a view tab (`openView`); clears the Inbox priority flag for that key. */
  openView(key: string, opts: OpenViewOptions = {}): void {
    applyWorkbench(openViewReducer(ws(), key, opts));
  },

  /** Open or focus a priority view tab (new-group or existing-group front placement). */
  openPriorityView(key: string, opts: OpenViewOptions = {}): void {
    applyWorkbench(openPriorityViewReducer(ws(), key, opts));
  },

  /** Activate an existing tab in group `gid` and focus that group. */
  activateTab(gid: string, key: string): void {
    applyWorkbench(activateTabReducer(ws(), gid, key));
  },

  /** Close a tab (`closeTab`) and persist. */
  closeTab(gid: string, key: string): void {
    applyWorkbench(closeTab(ws(), gid, key));
  },

  /** Graph / Timeline → open `mail:<conv>` in the group right of `fromKey`'s group. */
  openMailBeside(fromKey: string, conv: string): void {
    applyWorkbench(openMailBesideReducer(ws(), fromKey, conv));
  },

  /** Inbox card → priority tab `mail:<conv>` at the front of the active group (+ priority flag). */
  openInboxMail(conv: string): void {
    applyWorkbench(openInboxMailReducer(ws(), conv));
  },

  /** Remove the priority flag from a tab (it becomes a normal tab). */
  clearPriority(key: string): void {
    if (!state.priorityTabs.includes(key)) return;
    applyWorkbench({ ...ws(), priorityTabs: state.priorityTabs.filter((k) => k !== key) }, { persist: false });
  },

  /** Activity-bar click semantics: same section + visible → collapse; other section → switch (visible); no arg → toggle. */
  toggleSidebar(section?: SidebarSection): void {
    let next: SidebarState;
    if (section) {
      const same = state.sidebar.visible && state.sidebar.section === section;
      next = same ? { ...state.sidebar, visible: false } : { ...state.sidebar, section, visible: true };
    } else {
      next = { ...state.sidebar, visible: !state.sidebar.visible };
    }
    setState({ sidebar: next });
    persistLayout();
  },

  setSidebarVisible(visible: boolean): void {
    if (state.sidebar.visible === visible) return;
    setState({ sidebar: { ...state.sidebar, visible } });
    persistLayout();
  },

  /** Switch the sidebar section (and show the sidebar). */
  setSection(section: SidebarSection): void {
    setState({ sidebar: { ...state.sidebar, section, visible: true } });
    persistLayout();
  },

  /** Set the sidebar width (clamped to 220–480). */
  setSidebarWidth(width: number): void {
    setState({ sidebar: { ...state.sidebar, width: clampSidebarWidth(width) } });
    persistLayout();
  },

  setActiveGid(gid: string): void {
    applyWorkbench(setActiveGroupReducer(ws(), gid), { persist: true });
  },

  /**
   * Drag-reorder / move a tab (`moveTabToGroup`, workbench §6):
   * - same group + `index` → reorder to that index (final position after removal);
   * - other group → remove from `fromGid` and insert into `targetGid` at `index` (append when omitted), focusing it.
   */
  moveTab(tabKey: string, fromGid: string, targetGid: string, index?: number): void {
    const cur = ws();
    const next = moveTabToGroup(cur, tabKey, fromGid, targetGid, index);
    if (next !== cur) applyWorkbench(next);
  },

  /** Reorder a tab inside one group; `toIndex` is the final index within that group's tab list. */
  reorderTab(gid: string, tabKey: string, toIndex: number): void {
    const cur = ws();
    const groups = reorderTabInGroup(cur.groups, gid, tabKey, toIndex);
    if (groups === cur.groups) return;
    applyWorkbench({ ...cur, groups });
  },

  /**
   * Detach a tab out of the editor area into a new standalone group placed after its
   * source group (or at group position `index`); with 3 groups it degrades to merging
   * into the nearest group (right neighbour, else left).
   */
  detachTab(tabKey: string, fromGid: string, index?: number): void {
    const cur = ws();
    const next = detachTabToNewGroup(cur, tabKey, fromGid, index);
    if (next !== cur) applyWorkbench(next);
  },

  /** Drag to the left/right edge of `targetGid` → split the tab into a new group on that side (3 groups → merge). */
  splitTabWith(tabKey: string, fromGid: string, targetGid: string, side: 'left' | 'right'): void {
    const cur = ws();
    const next = splitTab(cur, tabKey, fromGid, targetGid, side);
    if (next !== cur) applyWorkbench(next);
  },

  /** Resize two adjacent groups by pixels (`resizeAdjacentGroups`): both keep ≥ 180px, sizes keep their sum. */
  resizeGroups(gidA: string, gidB: string, newLeftPx: number, totalPx: number): void {
    const cur = ws();
    const groups = resizeAdjacentGroups(cur.groups, gidA, gidB, newLeftPx, totalPx);
    if (groups === cur.groups) return;
    applyWorkbench({ ...cur, groups });
  },

  /** Double-click on a group splitter → both adjacent groups get the average size (equal widths). */
  equalizeGroups(gidA: string, gidB: string): void {
    const cur = ws();
    const groups = equalizeGroups(cur.groups, gidA, gidB);
    if (groups === cur.groups) return;
    applyWorkbench({ ...cur, groups });
  },

  /** Apply a workspace preset (Triage / Explore / Review) using the current snapshot. */
  applyPreset(name: PresetName | string): void {
    pendingPreset = null;
    const preset: PresetName = name === 'Explore' || name === 'Review' ? name : 'Triage';
    applyWorkbench(applyPreset(preset, state.snapshot, { conv: pickDefaultConv(state.snapshot) }));
  },

  /** Reset layout: default preset from settings, sidebar visible/inbox/304. */
  resetLayout(): void {
    pendingPreset = null;
    const s = getSettings();
    const preset: PresetName = (PRESETS as readonly string[]).includes(s.workspace.defaultPreset) ? s.workspace.defaultPreset : 'Triage';
    const next = applyPreset(preset, state.snapshot);
    setState({
      groups: next.groups,
      activeGid: next.activeGid,
      presetName: next.presetName,
      priorityTabs: [],
      sidebar: { visible: true, section: 'inbox', width: DEFAULT_SIDEBAR_WIDTH },
    });
    persistLayout();
  },

  /** Change the shared candidate perspective (persisted in settings → bridge.perspective.v1). */
  setPerspective(perspective: string): void {
    const p = setSettingsPerspective(perspective);
    setState({ perspective: p });
  },

  /** Show a toast (top/bottom of the UI); `null` clears it. */
  setToast(text: string, kind: ToastMessage['kind'] = 'info'): void {
    toastSeq += 1;
    setState({ ui: { ...state.ui, toast: { id: toastSeq, text, kind } } });
  },

  clearToast(): void {
    if (!state.ui.toast) return;
    setState({ ui: { ...state.ui, toast: null } });
  },

  /** Start polling `/api/snapshot` every `intervalMs` (0 = manual). Only refreshes while the window is focused/visible. */
  startPolling(intervalMs?: number): void {
    actions.stopPolling();
    bindFocusCatchUpRefresh();
    const interval = intervalMs ?? getSettings().workspace.refreshInterval;
    const ms = Number.isFinite(interval) && interval > 0 ? interval : 0;
    setState({ refreshState: { ...state.refreshState, intervalMs: ms, polling: ms > 0 } });
    if (ms <= 0 || typeof window === 'undefined') return;
    pollingTimer = setInterval(() => {
      try {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      } catch { /* ignore */ }
      void actions.refreshSnapshot();
    }, ms);
  },

  stopPolling(): void {
    if (pollingTimer !== null) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
    if (state.refreshState.polling) setState({ refreshState: { ...state.refreshState, polling: false } });
  },

  /** True once `init()` has run in this session. */
  isInitialized(): boolean {
    return initialized;
  },

  /** Last `generatedAt` applied to the store (debugging / polling). */
  lastGeneratedAt(): string | null {
    return lastAppliedGeneratedAt;
  },
};

export type AppActions = typeof actions;

/**
 * Reset the store to a clean boot state (tests / full reload): clears snapshot,
 * layout, pending preset, polling and re-reads settings perspective. Pass
 * `{ clearStorage: true }` to also remove the persisted layout key.
 */
export function resetAppStore(opts: { clearStorage?: boolean } = {}): void {
  actions.stopPolling();
  pendingPreset = null;
  initialized = false;
  lastAppliedGeneratedAt = null;
  try {
    if (opts.clearStorage && typeof localStorage !== 'undefined') localStorage.removeItem(LAYOUT_STORAGE_KEY);
  } catch { /* ignore */ }
  state = initialState();
  emit();
}
