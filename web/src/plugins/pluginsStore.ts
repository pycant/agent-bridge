/**
 * Local plugin catalogue store + per-plugin KV state (docs/gui/plugin-spec.md §4, §8).
 *
 * - `refreshPlugins()`     → `GET /api/plugins` (module store; call on boot, Reload, enable/disable)
 * - `usePlugins()`         → reactive `{plugins, loading, loaded, error, states, reloadSeqs}`
 * - `loadPluginSettings()` → `GET /api/plugins/:id/state` (cached per plugin id)
 * - `savePluginSettings()` → `PUT /api/plugins/:id/state`
 * - `usePluginSettings(id)`→ reactive raw KV state for one plugin (shared by Settings UI + PluginHost)
 * - `findPlugin(id)`, `parsePluginViewKey(key)`, `pluginViewKey(id, viewKey)`, `getPluginView(key)`
 * - `effectivePluginSettings(plugin, raw)` → manifest field defaults overlaid with the stored KV
 */

import { useSyncExternalStore } from 'react';
import { api, toBridgeApiError } from '../api/client';
import type { PluginInfo, PluginSettingsContribution, PluginState, PluginViewContribution } from '../api/types';

export interface PluginsStoreState {
  plugins: PluginInfo[];
  loading: boolean;
  /** true once at least one catalogue request has settled (success or error) */
  loaded: boolean;
  error: string | null;
  /** raw KV state per plugin id, as returned by `GET /api/plugins/:id/state` */
  states: Record<string, PluginState>;
  /** bumped by `reload` so mounted plugin iframes remount on the new bundle */
  reloadSeqs: Record<string, number>;
}

const INITIAL: PluginsStoreState = {
  plugins: [],
  loading: false,
  loaded: false,
  error: null,
  states: {},
  reloadSeqs: {},
};

let state: PluginsStoreState = INITIAL;
const listeners = new Set<() => void>();
const pendingLoads = new Map<string, Promise<PluginState>>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

function setState(patch: Partial<PluginsStoreState>): void {
  state = { ...state, ...patch };
  emit();
}

export function subscribePlugins(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Stable snapshot for `useSyncExternalStore` / non-React callers. */
export function getPluginsState(): PluginsStoreState {
  return state;
}

/** Reactive plugin catalogue (re-renders on load / reload / enable / disable). */
export function usePlugins(): PluginsStoreState {
  return useSyncExternalStore(subscribePlugins, getPluginsState, getPluginsState);
}

/** Reactive raw KV state for one plugin (`undefined` until loaded). */
export function usePluginSettings(id: string): PluginState | undefined {
  const get = () => getPluginsState().states[id];
  return useSyncExternalStore(subscribePlugins, get, get);
}

/** Reactive reload counter for one plugin (bump on `reload` → remount iframe). */
export function usePluginReloadSeq(id: string): number {
  const get = () => getPluginsState().reloadSeqs[id] ?? 0;
  return useSyncExternalStore(subscribePlugins, get, get);
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

/** Fetch `GET /api/plugins` into the store. Never rejects (errors land in `error`). */
export async function refreshPlugins(): Promise<PluginInfo[]> {
  setState({ loading: true, error: null });
  try {
    const list = await api.plugins();
    const plugins = Array.isArray(list) ? list : [];
    setState({ plugins, loading: false, loaded: true, error: null });
    return plugins;
  } catch (e) {
    const err = toBridgeApiError(e);
    setState({ loading: false, loaded: true, error: err.message });
    return state.plugins;
  }
}

/** Current plugin entry by id (reads the live store). */
export function findPlugin(id: string): PluginInfo | undefined {
  return state.plugins.find((p) => p.id === id);
}

/** Bump the reload counter for a plugin (after `POST /api/plugins/:id/reload`). */
export function bumpPluginReload(id: string): void {
  const cur = state.reloadSeqs[id] ?? 0;
  setState({ reloadSeqs: { ...state.reloadSeqs, [id]: cur + 1 } });
}

/* ------------------------------------------------------------------ */
/* Per-plugin KV state                                                 */
/* ------------------------------------------------------------------ */

/**
 * Read `GET /api/plugins/:id/state` (cached). Pass `{force:true}` to bypass the cache.
 * Returns `{}` when the request fails (the error is surfaced by the caller if needed).
 */
export async function loadPluginSettings(id: string, opts: { force?: boolean } = {}): Promise<PluginState> {
  if (!id) return {};
  const cached = state.states[id];
  if (cached && !opts.force) return cached;
  const inflight = pendingLoads.get(id);
  if (inflight && !opts.force) return inflight;
  let p: Promise<PluginState>;
  const run = async (): Promise<PluginState> => {
    try {
      const st = await api.pluginState(id);
      const safe: PluginState = st && typeof st === 'object' && !Array.isArray(st) ? st : {};
      setState({ states: { ...state.states, [id]: safe } });
      return safe;
    } catch {
      return cached ?? {};
    } finally {
      if (pendingLoads.get(id) === p) pendingLoads.delete(id);
    }
  };
  p = run();
  pendingLoads.set(id, p);
  return p;
}

/** Persist the full KV object for a plugin (`PUT /api/plugins/:id/state`); rejects with BridgeApiError. */
export async function savePluginSettings(id: string, values: PluginState): Promise<PluginState> {
  const res = await api.savePluginState(id, values);
  const saved: PluginState = res && typeof res.state === 'object' && res.state && !Array.isArray(res.state) ? res.state : values;
  setState({ states: { ...state.states, [id]: saved } });
  return saved;
}

/** Merge one key into the plugin's KV state and persist (`storage.set`). */
export async function setPluginStorage(id: string, key: string, value: unknown): Promise<PluginState> {
  const cur = state.states[id] ?? (await loadPluginSettings(id));
  return savePluginSettings(id, { ...cur, [key]: value });
}

/* ------------------------------------------------------------------ */
/* Settings helpers                                                    */
/* ------------------------------------------------------------------ */

/** Defaults declared by the manifest `contributes.settings[].fields[].default`. */
export function pluginSettingsDefaults(plugin: PluginInfo | undefined): PluginState {
  const out: PluginState = {};
  const groups: PluginSettingsContribution[] = plugin && Array.isArray(plugin.settings) ? plugin.settings : [];
  for (const g of groups) {
    const fields = g && Array.isArray(g.fields) ? g.fields : [];
    for (const f of fields) {
      if (f && typeof f.key === 'string' && f.key && f.default !== undefined) out[f.key] = f.default;
    }
  }
  return out;
}

/** Effective plugin settings = manifest defaults overlaid with the stored KV (storage keys included). */
export function effectivePluginSettings(plugin: PluginInfo | undefined, raw: PluginState | undefined): PluginState {
  return { ...pluginSettingsDefaults(plugin), ...(raw ?? {}) };
}

/* ------------------------------------------------------------------ */
/* View keys                                                           */
/* ------------------------------------------------------------------ */

export interface ParsedPluginViewKey {
  pluginId: string;
  /** view key within the plugin ('' when the key omits it: `plugin:<id>`) */
  viewKey: string;
}

/** `plugin:<id>:<key>` → `{pluginId, viewKey}`; accepts `plugin:<id>` (single view) and `plugin:<key>` legacy shorthand. */
export function parsePluginViewKey(key: string): ParsedPluginViewKey | null {
  if (typeof key !== 'string' || !key.startsWith('plugin:')) return null;
  const rest = key.slice('plugin:'.length).trim();
  if (!rest) return null;
  const i = rest.indexOf(':');
  if (i < 0) return { pluginId: rest, viewKey: '' };
  const pluginId = rest.slice(0, i);
  const viewKey = rest.slice(i + 1);
  if (!pluginId) return null;
  return { pluginId, viewKey };
}

export function pluginViewKey(pluginId: string, viewKey: string): string {
  return `plugin:${pluginId}:${viewKey}`;
}

/**
 * Resolve a `plugin:` view key against the loaded catalogue → `{plugin, view}`.
 * View contribution keys always come from the plugin's `views` list.
 */
export function getPluginView(key: string): { plugin: PluginInfo; view: PluginViewContribution } | null {
  const parsed = parsePluginViewKey(key);
  if (!parsed) return null;
  let plugin = state.plugins.find((p) => p.id === parsed.pluginId);
  let viewKey = parsed.viewKey;
  if (!plugin && !viewKey) {
    // legacy shorthand `plugin:<viewKey>` → first plugin that declares that view key
    for (const p of state.plugins) {
      const hit = (p.views ?? []).find((v) => v && v.key === parsed.pluginId);
      if (hit) { plugin = p; viewKey = hit.key; break; }
    }
  }
  if (!plugin) return null;
  const views = Array.isArray(plugin.views) ? plugin.views : [];
  let view = viewKey ? views.find((v) => v && v.key === viewKey) : (views.length === 1 ? views[0] : undefined);
  if (!view && !viewKey && views.length > 1) view = undefined;
  if (!view) return null;
  return { plugin, view };
}

/* ------------------------------------------------------------------ */
/* Test helper                                                         */
/* ------------------------------------------------------------------ */

/** Reset the module store (tests / full reload). */
export function resetPluginsStore(): void {
  pendingLoads.clear();
  state = { ...INITIAL, states: {}, reloadSeqs: {} };
  emit();
}
