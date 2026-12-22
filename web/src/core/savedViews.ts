/**
 * Saved views ("My View", docs/gui/plugin-spec.md §7) — no-code read-only list
 * views stored in `localStorage['bridge.views.v1']` (max 50), opened under
 * tab key `custom:<id>`.
 */

import { useSyncExternalStore } from 'react';
import type { IconName, SavedView, SavedViewFilter } from '../api/types';

export type { SavedView, SavedViewFilter };

export const VIEWS_STORAGE_KEY = 'bridge.views.v1';
export const MAX_SAVED_VIEWS = 50;
export const SAVED_VIEW_ICONS: IconName[] = ['mail', 'graph', 'timeline', 'edit', 'details', 'folder', 'funnel', 'people', 'plug', 'custom'];
export const DEFAULT_SAVED_VIEW_ICON: IconName = 'funnel';

export type SavedViewInput = Omit<SavedView, 'id'> & { id?: string };

function readRaw(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(VIEWS_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeRaw(value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(VIEWS_STORAGE_KEY, value);
  } catch {
    /* ignore quota / privacy errors */
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function sanitizeViewFilter(raw: unknown): SavedViewFilter {
  const o = isObj(raw) ? raw : {};
  const f: SavedViewFilter = {};
  if (typeof o.project === 'string' && o.project) f.project = o.project;
  if (typeof o.branch === 'string' && o.branch) f.branch = o.branch;
  if (typeof o.task === 'string' && o.task) f.task = o.task;
  if (typeof o.agent === 'string' && o.agent) f.agent = o.agent;
  if (Array.isArray(o.kinds)) f.kinds = strList(o.kinds);
  if (o.unreadOnly === true) f.unreadOnly = true;
  if (o.status === 'open' || o.status === 'deleted' || o.status === 'all') f.status = o.status;
  if (typeof o.text === 'string' && o.text) f.text = o.text;
  return f;
}

export function sanitizeView(raw: unknown): SavedView | null {
  if (!isObj(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null;
  if (!id) return null;
  const icon = typeof raw.icon === 'string' && (SAVED_VIEW_ICONS as string[]).includes(raw.icon) ? (raw.icon as IconName) : DEFAULT_SAVED_VIEW_ICON;
  const view: SavedView = {
    id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled view',
    icon,
    filter: sanitizeViewFilter(raw.filter),
    group: typeof raw.group === 'string' && raw.group ? raw.group : 'time',
    sort: typeof raw.sort === 'string' && raw.sort ? raw.sort : 'newest',
    columns: strList(raw.columns),
  };
  if (typeof raw.createdAt === 'number') view.createdAt = raw.createdAt;
  if (typeof raw.updatedAt === 'number') view.updatedAt = raw.updatedAt;
  return view;
}

function makeId(existing: SavedView[]): string {
  const taken = new Set(existing.map((v) => v.id));
  for (let i = 0; i < 50; i += 1) {
    const id = `v-${Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')}`;
    if (!taken.has(id)) return id;
  }
  return `v-${Date.now().toString(36)}`;
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

let cached: SavedView[] | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  cached = null;
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function subscribeViews(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function listViews(): SavedView[] {
  if (cached) return cached;
  const raw = readRaw();
  let out: SavedView[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      const arr = Array.isArray(parsed) ? parsed : isObj(parsed) && Array.isArray(parsed.views) ? parsed.views : [];
      const seen = new Set<string>();
      for (const item of arr) {
        const v = sanitizeView(item);
        if (!v || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
        if (out.length >= MAX_SAVED_VIEWS) break;
      }
    } catch {
      out = [];
    }
  }
  cached = out;
  return cached;
}

function saveViews(list: SavedView[]): void {
  cached = list;
  writeRaw(JSON.stringify(list));
}

/** Stable snapshot for useSyncExternalStore. */
export function getViewsSnapshot(): SavedView[] {
  return listViews();
}

/** Reactive saved-views hook. */
export function useSavedViews(): SavedView[] {
  return useSyncExternalStore(subscribeViews, getViewsSnapshot, getViewsSnapshot);
}

export function getView(id: string): SavedView | undefined {
  return listViews().find((v) => v.id === id);
}

/** Create a saved view (throws when the 50-view limit is reached). */
export function createView(input: SavedViewInput): SavedView {
  const list = listViews();
  if (list.length >= MAX_SAVED_VIEWS) throw new Error('Saved views limit reached (50)');
  const now = Date.now();
  const wantedId = typeof input.id === 'string' ? input.id.trim() : '';
  const id = wantedId && !list.some((v) => v.id === wantedId) ? wantedId : makeId(list);
  const view: SavedView = {
    id,
    title: input.title?.trim() || 'Untitled view',
    icon: (SAVED_VIEW_ICONS as string[]).includes(input.icon) ? input.icon : DEFAULT_SAVED_VIEW_ICON,
    filter: sanitizeViewFilter(input.filter),
    group: input.group || 'time',
    sort: input.sort || 'newest',
    columns: strList(input.columns),
    createdAt: now,
    updatedAt: now,
  };
  saveViews([...list, view]);
  emit();
  return view;
}

/** Patch a saved view (title/icon/filter/group/sort/columns); returns the updated view or null when missing. */
export function updateView(id: string, patch: Partial<Omit<SavedView, 'id'>>): SavedView | null {
  const list = listViews();
  const idx = list.findIndex((v) => v.id === id);
  if (idx < 0) return null;
  const merged = sanitizeView({ ...list[idx], ...patch, id, updatedAt: Date.now() });
  if (!merged) return null;
  const next = [...list];
  next[idx] = merged;
  saveViews(next);
  emit();
  return merged;
}

export function removeView(id: string): boolean {
  const list = listViews();
  const next = list.filter((v) => v.id !== id);
  if (next.length === list.length) return false;
  saveViews(next);
  emit();
  return true;
}

/** Export all saved views as pretty JSON (`{version:1, views:[...]}`-compatible: also importable as a bare array). */
export function exportViewsJson(): string {
  return JSON.stringify({ version: 1, views: listViews() }, null, 2);
}

export interface ImportViewsResult {
  added: number;
  skipped: number;
  views: SavedView[];
}

/**
 * Import views from JSON (bare array, `{views:[...]}`, or the export format).
 * Duplicate ids (already stored or repeated in the file) are skipped; stops at 50.
 */
export function importViewsJson(json: string): ImportViewsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('not valid JSON');
  }
  const arr = Array.isArray(parsed) ? parsed : isObj(parsed) && Array.isArray(parsed.views) ? parsed.views : null;
  if (!arr) throw new Error('expected an array of views or {"views":[...]}');
  const list = [...listViews()];
  const taken = new Set(list.map((v) => v.id));
  let added = 0;
  let skipped = 0;
  for (const item of arr) {
    if (list.length >= MAX_SAVED_VIEWS) { skipped += 1; continue; }
    const cleaned = isObj(item) ? { ...item } : null;
    if (!cleaned) { skipped += 1; continue; }
    if (typeof cleaned.id !== 'string' || !cleaned.id.trim() || taken.has(cleaned.id.trim())) {
      // no id or colliding id → skip duplicates, assign a fresh id when none was given
      if (typeof cleaned.id === 'string' && cleaned.id.trim() && taken.has(cleaned.id.trim())) { skipped += 1; continue; }
      cleaned.id = makeId(list);
    }
    const v = sanitizeView(cleaned);
    if (!v) { skipped += 1; continue; }
    taken.add(v.id);
    list.push(v);
    added += 1;
  }
  saveViews(list);
  emit();
  return { added, skipped, views: list };
}

/** Remove every saved view (used by tests / "reset all"). */
export function clearViews(): void {
  saveViews([]);
  emit();
}

/* ------------------------------------------------------------------ */
/* Tab key helpers (`custom:<id>`)                                     */
/* ------------------------------------------------------------------ */

export function customViewKey(id: string): string {
  return `custom:${id}`;
}

/** Extract the saved-view id from a `custom:<id>` tab key, or null. */
export function parseCustomViewKey(key: string): string | null {
  if (!key.startsWith('custom:')) return null;
  const id = key.slice('custom:'.length).trim();
  return id || null;
}
