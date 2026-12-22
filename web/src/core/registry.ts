/**
 * View registry (docs/gui/plugin-spec.md §2) — every dockable tab view
 * (built-in Mail/Editor/Graph/Timeline/Details/Projects/Candidates/Agents,
 * plugin views, saved views) is rendered through one registry.
 *
 * Feature modules register components in `src/views/index.ts`:
 *
 *   registerView('graph', { key:'graph', title:'Graph', icon:'graph', render: GraphView });
 *   registerViewPattern('mail:', (key) => ({ key, title:`Mail · ${shortConv(key.slice(5))}`, icon:'mail', render: MailView }));
 *
 * The workbench resolves `resolveView(tabKey)` and renders `<entry.render viewKey={tabKey} />`.
 * Components read state/actions from `src/core/appStore.ts` hooks (see CONTRACTS.md).
 */

import { useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import type { IconName } from '../api/types';
import type { I18nKey } from '../i18n/i18n';

/** Props every registered view component receives. */
export interface ViewProps {
  viewKey: string;
}

export type ViewComponent = ComponentType<ViewProps>;

export interface ViewEntry {
  /** globally unique tab key: `mail:<conv>` | `edit:<conv>` | `edit:new` | `details:<conv>` | `graph` | `timeline` | `projects` | `candidates` | `agents` | `plugin:<id>:<key>` | `custom:<id>` */
  key: string;
  /** tab title (localized by the registrant; `describeTab` in appStore is the fallback) */
  title: string;
  icon: IconName;
  /** React component rendered for this tab; receives `{ viewKey }` */
  render: ViewComponent;
  /** optional short description for menus */
  description?: string;
  kind?: 'builtin' | 'plugin' | 'custom';
}

export type ViewResolver = (key: string) => ViewEntry | null;

export interface ViewPattern {
  prefix: string;
  resolve: ViewResolver;
}

const views = new Map<string, ViewEntry>();
const patterns: ViewPattern[] = [];
const listeners = new Set<() => void>();
let version = 0;

function bump(): void {
  version += 1;
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function normalizePrefix(prefix: string): string {
  const p = String(prefix ?? '').trim();
  if (!p) throw new Error('View pattern prefix must be a non-empty string');
  return p;
}

/**
 * Register a fixed-key view. Throws when the key is already registered
 * (use `unregisterView` first for plugin unload / tests).
 */
export function registerView(key: string, entry: ViewEntry): ViewEntry {
  const k = String(key ?? '').trim();
  if (!k) throw new Error('View key must be a non-empty string');
  if (!entry || typeof entry.render !== 'function' && typeof entry.render !== 'object') {
    throw new Error(`View "${k}" is missing a render component`);
  }
  if (views.has(k)) throw new Error(`View key already registered: ${k}`);
  const stored: ViewEntry = { ...entry, key: k };
  views.set(k, stored);
  bump();
  return stored;
}

/** Register several fixed-key views at once. */
export function registerViews(entries: ViewEntry[]): void {
  for (const e of entries) registerView(e.key, e);
}

/**
 * Register a dynamic-key resolver (e.g. prefix `mail:` → any `mail:<conv>`).
 * The longest matching prefix wins; exact registrations take precedence over
 * patterns. Throws when a pattern with the same prefix is already registered.
 */
export function registerViewPattern(prefix: string, resolver: ViewResolver): void {
  const p = normalizePrefix(prefix);
  if (patterns.some((x) => x.prefix === p)) throw new Error(`View pattern already registered: ${p}`);
  patterns.push({ prefix: p, resolve: resolver });
  patterns.sort((a, b) => b.prefix.length - a.prefix.length);
  bump();
}

export function unregisterView(key: string): boolean {
  const ok = views.delete(String(key ?? '').trim());
  if (ok) bump();
  return ok;
}

export function unregisterViewPattern(prefix: string): boolean {
  const p = normalizePrefix(prefix);
  const idx = patterns.findIndex((x) => x.prefix === p);
  if (idx < 0) return false;
  patterns.splice(idx, 1);
  bump();
  return true;
}

/** Resolve a tab key → view entry: exact registration first, then patterns (longest prefix first). */
export function resolveView(key: string): ViewEntry | null {
  const k = String(key ?? '');
  const exact = views.get(k);
  if (exact) return exact;
  for (const p of patterns) {
    if (!k.startsWith(p.prefix)) continue;
    try {
      const hit = p.resolve(k);
      if (hit) return hit.key === k ? hit : { ...hit, key: k };
    } catch {
      return null;
    }
  }
  return null;
}

/** All fixed-key registered views (insertion order) — for menus / settings lists. */
export function listRegisteredViews(): ViewEntry[] {
  return Array.from(views.values());
}

/** Registered dynamic prefixes (e.g. `mail:`, `edit:`, `details:`, `plugin:`, `custom:`). */
export function listViewPatterns(): string[] {
  return patterns.map((p) => p.prefix);
}

/** Remove every registration (tests / full reload). */
export function clearViewRegistry(): void {
  views.clear();
  patterns.length = 0;
  bump();
}

export function subscribeViewRegistry(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function getViewRegistryVersion(): number {
  return version;
}

/** Reactive registry version — workbench/menus re-render when views register/unregister. */
export function useViewRegistryVersion(): number {
  return useSyncExternalStore(subscribeViewRegistry, getViewRegistryVersion, getViewRegistryVersion);
}

/* ------------------------------------------------------------------ */
/* Built-in menu metadata (static; rendering lives in feature modules) */
/* ------------------------------------------------------------------ */

export interface BuiltinMenuView {
  /** base key; `mail` / `edit` / `details` need a conversation id appended (`<key>:<conv>`) */
  key: 'mail' | 'edit' | 'details' | 'graph' | 'timeline' | 'projects' | 'candidates' | 'agents' | 'plugins';
  /** English fallback title (prefer `t(titleKey)` for localized UI) */
  title: string;
  titleKey: I18nKey;
  descKey: I18nKey;
  icon: IconName;
  group: 'core' | 'expanded';
  /** true when the key must be suffixed with `:<conv>` (edit falls back to `edit:new`) */
  needsConv: boolean;
}

/** The eight built-in views in menu order: core (Mail/Editor/Graph/Timeline/Details) + expanded sidebar views. */
export const BUILTIN_MENU_VIEWS: BuiltinMenuView[] = [
  { key: 'mail', title: 'Mail reader', titleKey: 'views.menu.mail.title', descKey: 'views.menu.mail.desc', icon: 'mail', group: 'core', needsConv: true },
  { key: 'edit', title: 'Editor', titleKey: 'views.menu.edit.title', descKey: 'views.menu.edit.desc', icon: 'edit', group: 'core', needsConv: true },
  { key: 'graph', title: 'Graph', titleKey: 'views.menu.graph.title', descKey: 'views.menu.graph.desc', icon: 'graph', group: 'core', needsConv: false },
  { key: 'timeline', title: 'Timeline', titleKey: 'views.menu.timeline.title', descKey: 'views.menu.timeline.desc', icon: 'timeline', group: 'core', needsConv: false },
  { key: 'details', title: 'Details', titleKey: 'views.menu.details.title', descKey: 'views.menu.details.desc', icon: 'details', group: 'core', needsConv: true },
  { key: 'projects', title: 'Projects', titleKey: 'views.menu.projects.title', descKey: 'views.menu.projects.desc', icon: 'folder', group: 'expanded', needsConv: false },
  { key: 'candidates', title: 'Candidates', titleKey: 'views.menu.candidates.title', descKey: 'views.menu.candidates.desc', icon: 'funnel', group: 'expanded', needsConv: false },
  { key: 'agents', title: 'Agents', titleKey: 'views.menu.agents.title', descKey: 'views.menu.agents.desc', icon: 'people', group: 'expanded', needsConv: false },
  { key: 'plugins', title: 'Plugins', titleKey: 'views.menu.plugins.title', descKey: 'views.menu.plugins.desc', icon: 'plug', group: 'expanded', needsConv: false },
];

/**
 * Concrete tab key for a built-in menu descriptor:
 * `mail:<conv>` / `edit:<conv>` (or `edit:new` when no conversation) / `details:<conv>`;
 * returns null when a conversation is required but missing (mail/details), so menus can hide or disable the item.
 */
export function menuViewKey(base: BuiltinMenuView['key'], conv?: string | null): string | null {
  if (base === 'mail' || base === 'details') return conv ? `${base}:${conv}` : null;
  if (base === 'edit') return conv ? `edit:${conv}` : 'edit:new';
  return base;
}
