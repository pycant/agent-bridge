/**
 * Settings store (docs/gui/spec.md §8.3).
 *
 * Persistence:
 *  - `localStorage['bridge.settings.v1']`   → {appearance, language, candidates, workspace}
 *  - `localStorage['bridge.candidate.v1']`  → {activePerspective, defaults, profiles}  (mirror + precedence for the candidates slice)
 *  - `localStorage['bridge.perspective.v1']`→ active candidate perspective (plain string)
 *
 * Appearance changes apply CSS vars (`--ui-fs`, `--body-fs`, `--body-lh`) and
 * body classes (`body-sans`, `density-compact`) live; language.locale keeps the
 * i18n locale in sync (`auto` clears `bridge.lang`).
 */

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_PROFILE,
  getProfileSettings,
  sanitizeProfile,
  type CandidateProfile,
  type CandidateSettingsLike,
} from '../core/candidates';
import { setLocale, getLocale, type LocalePref } from '../i18n/i18n';

export const SETTINGS_STORAGE_KEY = 'bridge.settings.v1';
export const CANDIDATE_STORAGE_KEY = 'bridge.candidate.v1';
export const PERSPECTIVE_STORAGE_KEY = 'bridge.perspective.v1';

export type Density = 'comfortable' | 'compact';
export type UiFont = 'inter' | 'segoe' | 'system';
export type BodyFont = 'mono' | 'sans';
export type ReduceMotion = 'system' | 'always';
export type DateFormatPref = 'locale' | 'h24';
export type TimeZonePref = 'system' | 'utc';
export type GroupBy = 'none' | 'time' | 'project' | 'platform' | 'role' | 'agent' | 'pair' | 'kind' | 'unread';
export type SortBy = 'newest' | 'oldest' | 'subject' | 'version' | 'chars' | 'pair';
export type PresetName = 'Triage' | 'Explore' | 'Review';
export type RestoreTabs = 'always' | 'last' | 'never';
export type ConfirmDelete = 'always' | 'nonempty';
export type RefreshInterval = 2000 | 5000 | 10000 | 0;
export type ShowCandidates = 3 | 1 | 0;

export const GROUP_BY_VALUES: GroupBy[] = ['none', 'time', 'project', 'platform', 'role', 'agent', 'pair', 'kind', 'unread'];
export const SORT_BY_VALUES: SortBy[] = ['newest', 'oldest', 'subject', 'version', 'chars', 'pair'];
export const PRESET_NAMES: PresetName[] = ['Triage', 'Explore', 'Review'];

export interface AppearanceSettings {
  density: Density;
  uiFont: UiFont;
  uiFontSize: number;
  bodyFont: BodyFont;
  bodyFontSize: number;
  lineHeight: number;
  reduceMotion: ReduceMotion;
  /** Show the » tab-list overflow button only when tabs exceed strip width (or never). */
  tabOverflowButton: boolean;
}

export interface LanguageSettings {
  locale: LocalePref;
  dateFormat: DateFormatPref;
  timeZone: TimeZonePref;
}

export interface CandidateSettings {
  defaults: CandidateProfile;
  /** per-perspective overrides layered on top of `defaults` */
  profiles: Record<string, Partial<CandidateProfile>>;
  activePerspective: string;
}

export interface WorkspaceSettings {
  defaultPreset: PresetName;
  restoreTabs: RestoreTabs;
  defaultGroupBy: GroupBy;
  defaultSort: SortBy;
  digestLimit: 4 | 8 | 12;
  refreshInterval: RefreshInterval;
  showCandidates: ShowCandidates;
  confirmDelete: ConfirmDelete;
}

export interface Settings {
  appearance: AppearanceSettings;
  language: LanguageSettings;
  candidates: CandidateSettings;
  workspace: WorkspaceSettings;
}

export type SettingsSection = keyof Settings;
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/* ------------------------------------------------------------------ */
/* Defaults                                                            */
/* ------------------------------------------------------------------ */

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  density: 'comfortable',
  uiFont: 'inter',
  uiFontSize: 13,
  bodyFont: 'mono',
  bodyFontSize: 13,
  lineHeight: 1.72,
  reduceMotion: 'system',
  tabOverflowButton: true,
};

export const DEFAULT_LANGUAGE: LanguageSettings = {
  locale: 'auto',
  dateFormat: 'locale',
  timeZone: 'system',
};

export const DEFAULT_CANDIDATES: CandidateSettings = {
  defaults: { ...DEFAULT_PROFILE },
  profiles: {},
  activePerspective: 'HUMAN',
};

export const DEFAULT_WORKSPACE: WorkspaceSettings = {
  defaultPreset: 'Triage',
  restoreTabs: 'always',
  defaultGroupBy: 'time',
  defaultSort: 'newest',
  digestLimit: 4,
  refreshInterval: 5000,
  showCandidates: 3,
  confirmDelete: 'always',
};

export const DEFAULT_SETTINGS: Settings = {
  appearance: { ...DEFAULT_APPEARANCE },
  language: { ...DEFAULT_LANGUAGE },
  candidates: { defaults: { ...DEFAULT_PROFILE }, profiles: {}, activePerspective: 'HUMAN' },
  workspace: { ...DEFAULT_WORKSPACE },
};

export const APPEARANCE_RANGES = {
  uiFontSize: { min: 12, max: 16, step: 0.5 },
  bodyFontSize: { min: 11, max: 16, step: 0.5 },
  lineHeight: { min: 1.4, max: 2.0, step: 0.04 },
} as const;

/* ------------------------------------------------------------------ */
/* Storage helpers                                                     */
/* ------------------------------------------------------------------ */

function readRaw(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

function removeRaw(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function readJson(key: string): unknown {
  const raw = readRaw(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function roundTo(n: number, step: number): number {
  return Math.round(n / step) * step;
}

/* ------------------------------------------------------------------ */
/* Sanitizing                                                          */
/* ------------------------------------------------------------------ */

export function sanitizeAppearance(raw: unknown): AppearanceSettings {
  const o = isObj(raw) ? raw : {};
  const d = DEFAULT_APPEARANCE;
  return {
    density: oneOf(o.density, ['comfortable', 'compact'] as const, d.density),
    uiFont: oneOf(o.uiFont, ['inter', 'segoe', 'system'] as const, d.uiFont),
    uiFontSize: roundTo(num(o.uiFontSize, d.uiFontSize, 12, 16), 0.5),
    bodyFont: oneOf(o.bodyFont, ['mono', 'sans'] as const, d.bodyFont),
    bodyFontSize: roundTo(num(o.bodyFontSize, d.bodyFontSize, 11, 16), 0.5),
    lineHeight: Math.round(num(o.lineHeight, d.lineHeight, 1.4, 2.0) * 100) / 100,
    reduceMotion: oneOf(o.reduceMotion, ['system', 'always'] as const, d.reduceMotion),
    tabOverflowButton: typeof o.tabOverflowButton === 'boolean' ? o.tabOverflowButton : d.tabOverflowButton,
  };
}

export function sanitizeLanguage(raw: unknown): LanguageSettings {
  const o = isObj(raw) ? raw : {};
  const d = DEFAULT_LANGUAGE;
  return {
    locale: oneOf(o.locale, ['auto', 'en', 'zh-CN'] as const, d.locale),
    dateFormat: oneOf(o.dateFormat, ['locale', 'h24'] as const, d.dateFormat),
    timeZone: oneOf(o.timeZone, ['system', 'utc'] as const, d.timeZone),
  };
}

export function sanitizeCandidateSettings(raw: unknown, fallback: CandidateSettings = DEFAULT_CANDIDATES): CandidateSettings {
  const o = isObj(raw) ? raw : {};
  const d = fallback;
  const defaults = sanitizeProfile({ ...d.defaults, ...(isObj(o.defaults) ? (o.defaults as Partial<CandidateProfile>) : {}) }, d.defaults);
  const profiles: Record<string, Partial<CandidateProfile>> = { ...(d.profiles ?? {}) };
  if (isObj(o.profiles)) {
    const out: Record<string, Partial<CandidateProfile>> = {};
    for (const [k, v] of Object.entries(o.profiles)) {
      if (!k || !isObj(v)) continue;
      const clean = sanitizeProfile(v as Partial<CandidateProfile>, defaults);
      out[k] = clean;
    }
    return { defaults, profiles: out, activePerspective: typeof o.activePerspective === 'string' && o.activePerspective.trim() ? o.activePerspective.trim() : d.activePerspective };
  }
  return {
    defaults,
    profiles,
    activePerspective: typeof o.activePerspective === 'string' && o.activePerspective.trim() ? o.activePerspective.trim() : d.activePerspective,
  };
}

export function sanitizeWorkspace(raw: unknown): WorkspaceSettings {
  const o = isObj(raw) ? raw : {};
  const d = DEFAULT_WORKSPACE;
  const digest = Number(o.digestLimit);
  const refresh = Number(o.refreshInterval);
  const show = Number(o.showCandidates);
  return {
    defaultPreset: oneOf(o.defaultPreset, PRESET_NAMES, d.defaultPreset),
    restoreTabs: oneOf(o.restoreTabs, ['always', 'last', 'never'] as const, d.restoreTabs),
    defaultGroupBy: oneOf(o.defaultGroupBy, GROUP_BY_VALUES, d.defaultGroupBy),
    defaultSort: oneOf(o.defaultSort, SORT_BY_VALUES, d.defaultSort),
    digestLimit: digest === 8 || digest === 12 ? digest : 4,
    refreshInterval: refresh === 2000 || refresh === 10000 || refresh === 0 ? refresh : 5000,
    showCandidates: show === 1 || show === 0 ? show : 3,
    confirmDelete: oneOf(o.confirmDelete, ['always', 'nonempty'] as const, d.confirmDelete),
  };
}

export function sanitizeSettings(raw: unknown): Settings {
  const o = isObj(raw) ? raw : {};
  return {
    appearance: sanitizeAppearance(o.appearance),
    language: sanitizeLanguage(o.language),
    candidates: sanitizeCandidateSettings(o.candidates),
    workspace: sanitizeWorkspace(o.workspace),
  };
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

function readPerspectiveRaw(): string | null {
  const raw = readRaw(PERSPECTIVE_STORAGE_KEY);
  if (!raw) return null;
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try { s = JSON.parse(s) as string; } catch { s = s.replace(/^"|"$/g, ''); }
  }
  return s && s !== 'auto' ? s : null;
}

export function loadSettings(): Settings {
  const s = sanitizeSettings(readJson(SETTINGS_STORAGE_KEY));
  // Candidate slice: bridge.candidate.v1 takes precedence over settings.v1.candidates.
  const cand = readJson(CANDIDATE_STORAGE_KEY);
  if (isObj(cand)) {
    s.candidates = sanitizeCandidateSettings(cand, s.candidates);
  }
  const persp = readPerspectiveRaw();
  if (persp) s.candidates.activePerspective = persp;
  return s;
}

function persistSettings(s: Settings): void {
  writeRaw(SETTINGS_STORAGE_KEY, JSON.stringify(s));
  writeRaw(CANDIDATE_STORAGE_KEY, JSON.stringify(s.candidates));
  writeRaw(PERSPECTIVE_STORAGE_KEY, s.candidates.activePerspective);
}

/* ------------------------------------------------------------------ */
/* Applying side effects (CSS vars, body classes, locale)              */
/* ------------------------------------------------------------------ */

export function applyAppearance(a: AppearanceSettings = getSettings().appearance): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  el.style.setProperty('--ui-fs', `${a.uiFontSize}px`);
  el.style.setProperty('--body-fs', `${a.bodyFontSize}px`);
  el.style.setProperty('--body-lh', String(a.lineHeight));
  el.dataset.uiFont = a.uiFont;
  el.dataset.density = a.density;
  el.dataset.reduceMotion = a.reduceMotion;
  if (document.body) {
    document.body.classList.toggle('body-sans', a.bodyFont === 'sans');
    document.body.classList.toggle('density-compact', a.density === 'compact');
  }
}

function applySettingsEffects(s: Settings): void {
  applyAppearance(s.appearance);
  const loc = setLocale(s.language.locale);
  if (typeof document !== 'undefined') document.documentElement.lang = loc === 'zh-CN' ? 'zh-CN' : 'en';
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

let cached: Settings | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function ensureInit(): Settings {
  if (!initialized) {
    initialized = true;
    cached = loadSettings();
    applySettingsEffects(cached);
  }
  if (!cached) cached = loadSettings();
  return cached;
}

/** Current settings snapshot (stable reference until the next change). */
export function getSettings(): Settings {
  return ensureInit();
}

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Reactive settings hook: `const settings = useSettings();` */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}

function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObj(patch)) return base;
  if (!isObj(base)) return { ...(patch as object) } as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (isObj(v) && isObj(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out as T;
}

/** Deep-merge `patch` into the settings, sanitize, persist, apply and notify. */
export function updateSettings(patch: DeepPartial<Settings>): Settings {
  const cur = ensureInit();
  const merged = sanitizeSettings(deepMerge(cur, patch));
  cached = merged;
  persistSettings(merged);
  applySettingsEffects(merged);
  emit();
  return merged;
}

/**
 * Reset one section (or everything when called without arguments) to defaults.
 * `candidates` also clears per-perspective overrides and resets the perspective to HUMAN.
 */
export function resetSettings(section?: SettingsSection): Settings {
  const cur = ensureInit();
  let next: Settings;
  if (!section) {
    next = sanitizeSettings(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
    // reset all: clean candidate keys so stale overrides can't linger
    removeRaw(CANDIDATE_STORAGE_KEY);
    removeRaw(PERSPECTIVE_STORAGE_KEY);
  } else if (section === 'candidates') {
    next = {
      ...cur,
      candidates: { defaults: { ...DEFAULT_PROFILE }, profiles: {}, activePerspective: DEFAULT_CANDIDATES.activePerspective },
    };
  } else if (section === 'appearance') {
    next = { ...cur, appearance: { ...DEFAULT_APPEARANCE } };
  } else if (section === 'language') {
    next = { ...cur, language: { ...DEFAULT_LANGUAGE } };
  } else {
    next = { ...cur, workspace: { ...DEFAULT_WORKSPACE } };
  }
  cached = next;
  persistSettings(next);
  applySettingsEffects(next);
  emit();
  return next;
}

/** Re-read from localStorage (e.g. after another tab changed settings). */
export function reloadSettings(): Settings {
  cached = loadSettings();
  initialized = true;
  persistSettings(cached);
  applySettingsEffects(cached);
  emit();
  return cached;
}

/* ------------------------------------------------------------------ */
/* Candidate perspective + profile helpers                             */
/* ------------------------------------------------------------------ */

export function getActivePerspective(): string {
  return getSettings().candidates.activePerspective;
}

/** Set the shared candidate perspective (`bridge.perspective.v1` + candidate/settings mirrors). */
export function setPerspective(perspective: string): string {
  const p = String(perspective ?? '').trim() || 'HUMAN';
  const cur = ensureInit();
  if (cur.candidates.activePerspective === p) {
    // still make sure the dedicated key exists
    writeRaw(PERSPECTIVE_STORAGE_KEY, p);
    return p;
  }
  const next: Settings = { ...cur, candidates: { ...cur.candidates, activePerspective: p } };
  cached = next;
  persistSettings(next);
  emit();
  return p;
}

/**
 * Resolve the effective candidate profile for a perspective:
 * `{...DEFAULT_PROFILE, ...defaults, ...profiles[perspective]}`.
 */
export function getCandidateProfile(perspective?: string): CandidateProfile {
  const s = getSettings();
  const p = perspective ?? s.candidates.activePerspective;
  return getProfileSettings({ ...s.candidates } as CandidateSettingsLike, p);
}

/**
 * Update the candidate profile.
 * - `perspective` omitted / `'defaults'` → edit the global defaults.
 * - otherwise → save a per-perspective override (the effective profile after the patch).
 */
export function setCandidateProfile(patch: Partial<CandidateProfile>, perspective?: string): CandidateProfile {
  const cur = ensureInit();
  const target = !perspective || perspective === 'defaults' ? null : perspective;
  let candidates: CandidateSettings;
  if (!target) {
    candidates = { ...cur.candidates, defaults: sanitizeProfile({ ...cur.candidates.defaults, ...patch }, cur.candidates.defaults) };
  } else {
    const base = getProfileSettings({ ...cur.candidates }, target);
    const resolved = sanitizeProfile({ ...base, ...patch }, base);
    candidates = { ...cur.candidates, profiles: { ...cur.candidates.profiles, [target]: resolved } };
  }
  const next: Settings = { ...cur, candidates };
  cached = next;
  persistSettings(next);
  emit();
  return target ? getProfileSettings({ ...candidates }, target) : candidates.defaults;
}

/**
 * Reset candidate ranking:
 * - without a perspective → reset the global defaults to DEFAULT_PROFILE and clear all overrides.
 * - with a perspective → remove that perspective's override only.
 */
export function resetCandidateProfile(perspective?: string): Settings {
  const cur = ensureInit();
  let candidates: CandidateSettings;
  if (perspective) {
    const profiles = { ...cur.candidates.profiles };
    delete profiles[perspective];
    candidates = { ...cur.candidates, profiles };
  } else {
    candidates = { ...cur.candidates, defaults: { ...DEFAULT_PROFILE }, profiles: {} };
  }
  const next: Settings = { ...cur, candidates };
  cached = next;
  persistSettings(next);
  emit();
  return next;
}

/** Remove a per-perspective override (alias of resetCandidateProfile(perspective)). */
export function clearCandidateProfile(perspective: string): Settings {
  return resetCandidateProfile(perspective);
}

/** Current interface locale derived from settings + host detection. */
export function effectiveLocale(): 'en' | 'zh-CN' {
  const pref = getSettings().language.locale;
  return pref === 'auto' ? getLocale() : pref;
}
