/**
 * Theme system (docs/gui/spec.md §8.1): 3 built-in themes + custom themes.
 *
 * Storage:
 *  - `localStorage['bridge.themes.v1']` → CustomTheme[] (`{id,name,mode,base,vars}`)
 *  - `localStorage['bridge.theme']`      → `preset:<id>` | `custom:<id>`
 *
 * Applying: `<html data-theme="midnight|paper|graphite">` + inline CSS vars for
 * custom themes. A custom dark theme falls back to midnight tokens, a custom
 * light theme to paper tokens (missing tokens resolve to the base of its mode).
 */

import { useSyncExternalStore } from 'react';
import type { CustomTheme, ThemeDef, ThemeMode, ThemeTokens } from '../api/types';

export type { CustomTheme, ThemeDef, ThemeMode, ThemeTokens };

export const THEME_STORAGE_KEY = 'bridge.theme';
export const THEMES_STORAGE_KEY = 'bridge.themes.v1';
export const DEFAULT_THEME_ID = 'midnight' as const;

export type PresetThemeId = 'midnight' | 'paper' | 'graphite';
export const PRESET_THEME_IDS: PresetThemeId[] = ['midnight', 'paper', 'graphite'];
/** Inline CSS vars for custom previews (kept in addition to 16 tokens: accent-soft + accent-ink). */
export const TOKEN_VAR: Record<keyof ThemeTokens, string> = {
  accent: '--accent',
  bg: '--bg',
  panel: '--panel',
  panel2: '--panel2',
  elev: '--elev',
  border: '--border',
  border2: '--border2',
  ink: '--ink',
  muted: '--muted',
  faint: '--faint',
  accentInk: '--accent-ink',
  accentSoft: '--accent-soft',
  ok: '--ok',
  warn: '--warn',
  danger: '--danger',
  info: '--info',
  pink: '--pink',
  teal: '--teal',
  blue: '--blue',
};
export const TOKEN_KEYS = Object.keys(TOKEN_VAR) as (keyof ThemeTokens)[];
export const CSS_TOKEN_VARS: string[] = TOKEN_KEYS.map((k) => TOKEN_VAR[k]);

/* ------------------------------------------------------------------ */
/* Built-in themes (tokens copied verbatim from docs/gui/mockup.html)  */
/* ------------------------------------------------------------------ */

const MIDNIGHT_TOKENS: ThemeTokens = {
  bg: '#111110', panel: '#161615', panel2: '#1b1a19', elev: '#201f1d',
  border: '#262422', border2: '#34312d',
  ink: '#f3eee7', muted: '#a19a90', faint: '#6f6a63',
  accent: '#d97757', accentInk: '#1c0f0a', accentSoft: 'rgba(217,119,87,.13)',
  ok: '#8fbf9a', warn: '#e0b25a', danger: '#e88282', info: '#aab4f5', pink: '#f27bbd', teal: '#6fc7bd', blue: '#86a8ea',
};

const PAPER_TOKENS: ThemeTokens = {
  bg: '#f2ede4', panel: '#faf7f1', panel2: '#f3ede3', elev: '#fffdf9',
  border: '#e4dbcd', border2: '#d5c9b6',
  ink: '#2b2722', muted: '#7c7469', faint: '#a49a8b',
  accent: '#2f6fed', accentInk: '#ffffff', accentSoft: 'rgba(47,111,237,.09)',
  ok: '#2f7d4f', warn: '#a2711a', danger: '#c04343', info: '#4457c8', pink: '#b44f8f', teal: '#1f8279', blue: '#2f6fed',
};

const GRAPHITE_TOKENS: ThemeTokens = {
  bg: '#0f1114', panel: '#14171b', panel2: '#191d22', elev: '#1e2329',
  border: '#242a31', border2: '#303841',
  ink: '#e9edf2', muted: '#939ca8', faint: '#67707c',
  accent: '#7aa2e3', accentInk: '#0a1322', accentSoft: 'rgba(122,162,227,.14)',
  ok: '#7fb98b', warn: '#d9b061', danger: '#e88585', info: '#b1b9f9', pink: '#e58ac0', teal: '#6fc7bd', blue: '#7aa2e3',
};

export const BUILTIN_TOKENS: Record<PresetThemeId, ThemeTokens> = {
  midnight: MIDNIGHT_TOKENS,
  paper: PAPER_TOKENS,
  graphite: GRAPHITE_TOKENS,
};

export const BUILTIN_THEMES: ThemeDef[] = [
  { id: 'midnight', name: 'Midnight', mode: 'dark', builtin: true, tokens: MIDNIGHT_TOKENS, swatch: ['#111110', '#161615', '#d97757'], description: 'dark · default' },
  { id: 'paper', name: 'Paper', mode: 'light', builtin: true, tokens: PAPER_TOKENS, swatch: ['#f2ede4', '#faf7f1', '#2f6fed'], description: 'light' },
  { id: 'graphite', name: 'Graphite', mode: 'dark', builtin: true, tokens: GRAPHITE_TOKENS, swatch: ['#0f1114', '#14171b', '#7aa2e3'], description: 'dark · neutral' },
];

export function getBuiltinTheme(id: string): ThemeDef | undefined {
  return BUILTIN_THEMES.find((t) => t.id === id);
}

export function baseTokensForMode(mode: ThemeMode): ThemeTokens {
  return mode === 'light' ? PAPER_TOKENS : MIDNIGHT_TOKENS;
}

/* ------------------------------------------------------------------ */
/* Color helpers                                                       */
/* ------------------------------------------------------------------ */

export interface Rgb { r: number; g: number; b: number }
export interface Hsl { h: number; s: number; l: number }

/** Parse `#rgb` or `#rrggbb` (also accepts 4/8-digit hex by ignoring alpha). Returns null when invalid. */
export function parseHex(input: string | null | undefined): Rgb | null {
  if (typeof input !== 'string') return null;
  let h = input.trim();
  if (!h.startsWith('#')) return null;
  h = h.slice(1);
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  else if (h.length === 6 || h.length === 8) h = h.slice(0, 6);
  else return null;
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

export function isValidHex(input: string | null | undefined): boolean {
  return parseHex(input) !== null;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (x: number) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** `#rrggbb` → HSL (`h` 0–360, `s`/`l` 0–100). Throws on invalid hex. */
export function hexToHsl(hex: string): Hsl {
  const rgb = parseHex(hex);
  if (!rgb) throw new Error(`Invalid hex color: ${String(hex)}`);
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h * 10) / 10, s: Math.round(s * 1000) / 10, l: Math.round(l * 1000) / 10 };
}

/** HSL (`h` 0–360, `s`/`l` 0–100) → `#rrggbb`. */
export function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(100, s)) / 100;
  const ll = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let r = 0; let g = 0; let b = 0;
  if (hh < 60) { r = c; g = x; b = 0; }
  else if (hh < 120) { r = x; g = c; b = 0; }
  else if (hh < 180) { r = 0; g = c; b = x; }
  else if (hh < 240) { r = 0; g = x; b = c; }
  else if (hh < 300) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** Replace the hue of a hex color, keeping saturation / lightness. */
export function setHue(hex: string, hue: number): string {
  const c = hexToHsl(hex);
  return hslToHex(hue, c.s, c.l);
}

/** Mix two hex colors: `weight` = share of `a` (0..1). */
export function mixHex(a: string, b: string, weight: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const w = Math.max(0, Math.min(1, weight));
  return rgbToHex(ca.r * w + cb.r * (1 - w), ca.g * w + cb.g * (1 - w), ca.b * w + cb.b * (1 - w));
}

/** `rgba(r,g,b,a)` from a hex color. */
export function rgbaFromHex(hex: string, alpha: number): string {
  const c = parseHex(hex);
  if (!c) return hex;
  const a = Math.max(0, Math.min(1, Math.round(alpha * 1000) / 1000));
  return `rgba(${c.r},${c.g},${c.b},${a})`;
}

/** WCAG 2.x relative luminance (0..1). */
export function relativeLuminance(hex: string): number {
  const c = parseHex(hex);
  if (!c) return 0;
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** WCAG contrast ratio between two hex colors (1..21). Returns 1 when invalid. */
export function contrastRatio(fg: string, bg: string): number {
  if (!parseHex(fg) || !parseHex(bg)) return 1;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Pick black-ish or white-ish ink for text drawn on top of `bgHex` (whichever has the higher contrast). */
export function bestInkFor(bgHex: string, dark = '#15110e', light = '#ffffff'): string {
  return contrastRatio(dark, bgHex) >= contrastRatio(light, bgHex) ? dark : light;
}

/* ------------------------------------------------------------------ */
/* Custom theme construction                                           */
/* ------------------------------------------------------------------ */

export interface ThemeDraft {
  /** present when editing an existing custom theme */
  id?: string;
  name: string;
  /** mode / base: 'dark' | 'light' */
  base: ThemeMode;
  accent: string;
  bg: string;
  /** surface color; derived from bg when omitted */
  panel?: string;
  ink: string;
  /** 0–360 accent hue slider (optional; when set it overrides the accent color's hue) */
  accentHue?: number;
  /** 0–360 background tint slider (optional; when set it overrides bg/panel/border hue) */
  bgTint?: number;
}

export const THEME_NAME_MAX = 24;

function clampHue(h: number): number {
  if (!Number.isFinite(h)) return 0;
  return ((h % 360) + 360) % 360;
}

function pickColor(value: string | undefined, fallback: string): string {
  return value && isValidHex(value) ? value.trim().toLowerCase() : fallback;
}

/** Resolve the full token set for a draft (used for preview, saving and contrast checks). */
export function resolveThemeDraft(draft: ThemeDraft): { tokens: ThemeTokens; vars: Record<string, string>; name: string; mode: ThemeMode } {
  const mode: ThemeMode = draft.base === 'light' ? 'light' : 'dark';
  const baseT = baseTokensForMode(mode);
  const dark = mode === 'dark';

  let accent = pickColor(draft.accent, baseT.accent);
  if (draft.accentHue !== undefined && Number.isFinite(draft.accentHue)) accent = setHue(accent, clampHue(draft.accentHue));

  let bg = pickColor(draft.bg, baseT.bg);
  const bgHsl = hexToHsl(bg);
  if (draft.bgTint !== undefined && Number.isFinite(draft.bgTint)) {
    bg = hslToHex(clampHue(draft.bgTint), bgHsl.s, bgHsl.l);
  }
  const bgH2 = hexToHsl(bg);

  // panel: use the picked Surface when valid, otherwise derive from bg (same hue, lifted lightness).
  let panel: string;
  if (draft.panel && isValidHex(draft.panel)) {
    panel = draft.panel.trim().toLowerCase();
    if (draft.bgTint !== undefined && Number.isFinite(draft.bgTint)) {
      const ph = hexToHsl(panel);
      panel = hslToHex(clampHue(draft.bgTint), ph.s, ph.l);
    }
  } else {
    panel = hslToHex(bgH2.h, bgH2.s * 0.5, bgH2.l + (dark ? 2.0 : 3.2));
  }
  const pHsl = hexToHsl(panel);
  const lift = (dl: number) => hslToHex(pHsl.h, pHsl.s, Math.max(0, Math.min(100, pHsl.l + dl)));

  const ink = pickColor(draft.ink, baseT.ink);

  const tokens: ThemeTokens = {
    accent,
    accentInk: bestInkFor(accent),
    accentSoft: rgbaFromHex(accent, dark ? 0.13 : 0.09),
    bg,
    panel,
    panel2: lift(dark ? 2.0 : -2.6),
    elev: lift(dark ? 4.6 : 3.2),
    border: lift(dark ? 5.6 : -7.0),
    border2: lift(dark ? 11.0 : -11.5),
    ink,
    muted: mixHex(ink, panel, 0.58),
    faint: mixHex(ink, panel, 0.34),
    ok: baseT.ok,
    warn: baseT.warn,
    danger: baseT.danger,
    info: baseT.info,
    pink: baseT.pink,
    teal: baseT.teal,
    blue: baseT.blue,
  };
  return { tokens, vars: tokensToVars(tokens), name: cleanThemeName(draft.name), mode };
}

export function tokensToVars(tokens: ThemeTokens): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const k of TOKEN_KEYS) vars[TOKEN_VAR[k]] = tokens[k];
  return vars;
}

export function cleanThemeName(name: string | null | undefined): string {
  const s = Array.from(String(name ?? '').trim()).slice(0, THEME_NAME_MAX).join('');
  return s || 'Custom';
}

/** Build the CSS vars for a draft (no persistence). */
export function buildThemeVars(draft: ThemeDraft): Record<string, string> {
  return resolveThemeDraft(draft).vars;
}

/** Pure: build a CustomTheme object from a draft (id = `custom-<ts>` unless editing an existing id). */
export function buildCustomTheme(draft: ThemeDraft, opts: { id?: string; existingIds?: string[]; now?: number } = {}): CustomTheme {
  const r = resolveThemeDraft(draft);
  const now = opts.now ?? Date.now();
  let id = opts.id ?? draft.id ?? `custom-${now.toString(36)}`;
  const taken = new Set(opts.existingIds ?? []);
  if (taken.has(id) && !opts.id && !draft.id) {
    let n = 1;
    while (taken.has(`${id}-${n}`)) n += 1;
    id = `${id}-${n}`;
  }
  return { id, name: r.name, mode: r.mode, base: r.mode, vars: r.vars, createdAt: now };
}

const VAR_VALUE_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)|hsla?\(\s*[\d.]+(deg)?\s*,\s*[\d.]+%\s*,\s*[\d.]+%\s*(,\s*[\d.]+\s*)?\))$/;

export function isSafeCssColorValue(v: unknown): v is string {
  return typeof v === 'string' && VAR_VALUE_RE.test(v.trim());
}

/** Resolve tokens for a stored CustomTheme (missing/invalid vars fall back to the base of its mode). */
export function customThemeToDef(ct: CustomTheme): ThemeDef {
  const base = baseTokensForMode(ct.mode === 'light' ? 'light' : 'dark');
  const tokens = { ...base } as ThemeTokens;
  const vars = ct.vars ?? {};
  for (const k of TOKEN_KEYS) {
    const v = vars[TOKEN_VAR[k]];
    if (isSafeCssColorValue(v)) (tokens as unknown as Record<string, string>)[k] = v.trim();
  }
  return {
    id: ct.id,
    name: ct.name,
    mode: ct.mode === 'light' ? 'light' : 'dark',
    builtin: false,
    tokens,
    swatch: [tokens.bg, tokens.panel, tokens.accent],
    description: `${ct.mode} · custom`,
  };
}

/** Built-in ThemeDef from a draft (for live preview cards / contrast checks). */
export function themeDraftToDef(draft: ThemeDraft): ThemeDef {
  const r = resolveThemeDraft(draft);
  return {
    id: draft.id ?? 'draft',
    name: r.name,
    mode: r.mode,
    builtin: false,
    tokens: r.tokens,
    swatch: [r.tokens.bg, r.tokens.panel, r.tokens.accent],
    description: `${r.mode} · custom`,
  };
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

function sanitizeCustomThemes(raw: unknown): CustomTheme[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomTheme[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim() : null;
    if (!id || seen.has(id)) continue;
    const mode: ThemeMode = o.mode === 'light' || o.base === 'light' ? 'light' : 'dark';
    const varsIn = (o.vars && typeof o.vars === 'object' ? o.vars : {}) as Record<string, unknown>;
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(varsIn)) {
      if (k.startsWith('--') && isSafeCssColorValue(v)) vars[k] = v.trim();
    }
    seen.add(id);
    out.push({ id, name: cleanThemeName(typeof o.name === 'string' ? o.name : 'Custom'), mode, base: mode, vars, createdAt: typeof o.createdAt === 'number' ? o.createdAt : undefined });
  }
  return out;
}

export function loadCustomThemes(): CustomTheme[] {
  const raw = storageGet(THEMES_STORAGE_KEY);
  if (!raw) return [];
  try {
    return sanitizeCustomThemes(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveCustomThemes(list: CustomTheme[]): void {
  storageSet(THEMES_STORAGE_KEY, JSON.stringify(list));
}

/** Active theme key: `preset:<id>` or `custom:<id>`. */
export function getActiveThemeId(): string {
  const raw = storageGet(THEME_STORAGE_KEY);
  if (!raw) return `preset:${DEFAULT_THEME_ID}`;
  const s = raw.trim();
  if (s.startsWith('preset:') || s.startsWith('custom:')) return s;
  // legacy / bare preset id
  if ((PRESET_THEME_IDS as string[]).includes(s)) return `preset:${s}`;
  return `preset:${DEFAULT_THEME_ID}`;
}

function setActiveThemeKey(key: string): void {
  storageSet(THEME_STORAGE_KEY, key);
}

export interface ThemeState {
  /** `preset:<id>` or `custom:<id>` */
  activeKey: string;
  /** resolved active theme */
  theme: ThemeDef;
  /** active preset id, or null when a custom theme is active */
  preset: PresetThemeId | null;
  /** active custom theme, or null when a preset is active */
  custom: CustomTheme | null;
  /** all built-in themes */
  builtins: ThemeDef[];
  /** all custom themes (stored order) */
  customs: CustomTheme[];
}

export function loadThemeState(): ThemeState {
  const customs = loadCustomThemes();
  let key = getActiveThemeId();
  if (key.startsWith('custom:')) {
    const id = key.slice('custom:'.length);
    const ct = customs.find((c) => c.id === id);
    if (!ct) key = `preset:${DEFAULT_THEME_ID}`;
    else {
      return { activeKey: key, theme: customThemeToDef(ct), preset: null, custom: ct, builtins: BUILTIN_THEMES, customs };
    }
  }
  const pid = (key.startsWith('preset:') ? key.slice('preset:'.length) : DEFAULT_THEME_ID) as PresetThemeId;
  const builtin = getBuiltinTheme(pid) ?? getBuiltinTheme(DEFAULT_THEME_ID)!;
  return { activeKey: `preset:${builtin.id}`, theme: builtin, preset: builtin.id as PresetThemeId, custom: null, builtins: BUILTIN_THEMES, customs };
}

let cachedState: ThemeState | null = null;
const themeListeners = new Set<() => void>();

function emitTheme(): void {
  cachedState = null;
  for (const fn of Array.from(themeListeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function subscribeTheme(fn: () => void): () => void {
  themeListeners.add(fn);
  return () => { themeListeners.delete(fn); };
}

/** Stable snapshot for useSyncExternalStore (recomputed after each theme mutation). */
export function getThemeSnapshot(): ThemeState {
  if (!cachedState) cachedState = loadThemeState();
  return cachedState;
}

/** Reactive theme state hook for cards / panels / status bar. */
export function useThemeState(): ThemeState {
  return useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeSnapshot);
}

/* ------------------------------------------------------------------ */
/* Applying to the DOM                                                 */
/* ------------------------------------------------------------------ */

function clearInlineThemeVars(el: HTMLElement): void {
  for (const v of CSS_TOKEN_VARS) el.style.removeProperty(v);
}

function writeVars(el: HTMLElement, vars: Record<string, string>): void {
  for (const v of CSS_TOKEN_VARS) {
    const val = vars[v];
    if (isSafeCssColorValue(val)) el.style.setProperty(v, val.trim());
  }
}

/**
 * Apply a theme state to `<html>`: sets `data-theme` and inline CSS vars for
 * custom themes (presets use the stylesheet tokens only).
 */
export function applyThemeState(state: ThemeState = loadThemeState()): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  clearInlineThemeVars(el);
  if (state.custom) {
    el.dataset.theme = state.custom.mode === 'light' ? 'paper' : 'midnight';
    writeVars(el, state.custom.vars);
    el.style.colorScheme = state.custom.mode === 'light' ? 'light' : 'dark';
  } else {
    const pid = state.preset ?? DEFAULT_THEME_ID;
    el.dataset.theme = pid;
    el.style.colorScheme = pid === 'paper' ? 'light' : 'dark';
  }
}

/**
 * Live-preview a draft without persisting (theme editor): applies the draft's
 * vars inline to `<html>`. Call `applyThemeState()` (Cancel) to restore.
 */
export function applyThemeDraft(draft: ThemeDraft): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  const r = resolveThemeDraft(draft);
  clearInlineThemeVars(el);
  el.dataset.theme = r.mode === 'light' ? 'paper' : 'midnight';
  writeVars(el, r.vars);
  el.style.colorScheme = r.mode;
}

export const previewThemeDraft = applyThemeDraft;

/* ------------------------------------------------------------------ */
/* Theme mutations (persist + apply + notify)                          */
/* ------------------------------------------------------------------ */

/** Select a built-in preset (`midnight` | `paper` | `graphite`). */
export function selectPreset(id: PresetThemeId | string): ThemeState {
  const pid = (PRESET_THEME_IDS as string[]).includes(id) ? (id as PresetThemeId) : DEFAULT_THEME_ID;
  setActiveThemeKey(`preset:${pid}`);
  const st = loadThemeState();
  applyThemeState(st);
  emitTheme();
  return getThemeSnapshot();
}

/** Activate any stored theme key (`preset:<id>` or `custom:<id>`); falls back to midnight. */
export function setActiveTheme(key: string): ThemeState {
  const raw = String(key ?? '').trim();
  if (raw.startsWith('custom:')) {
    const id = raw.slice('custom:'.length);
    const ct = loadCustomThemes().find((c) => c.id === id);
    if (!ct) return selectPreset(DEFAULT_THEME_ID);
    setActiveThemeKey(raw);
  } else {
    const pid = raw.startsWith('preset:') ? raw.slice('preset:'.length) : raw;
    return selectPreset(pid);
  }
  const st = loadThemeState();
  applyThemeState(st);
  emitTheme();
  return getThemeSnapshot();
}

/** Save (or update) a custom theme and make it the active theme. */
export function applyCustomTheme(theme: CustomTheme): ThemeState {
  const list = loadCustomThemes();
  const clean: CustomTheme = {
    id: theme.id,
    name: cleanThemeName(theme.name),
    mode: theme.mode === 'light' ? 'light' : 'dark',
    base: theme.mode === 'light' ? 'light' : 'dark',
    vars: sanitizeVars(theme.vars),
    createdAt: theme.createdAt ?? Date.now(),
  };
  const idx = list.findIndex((c) => c.id === clean.id);
  if (idx >= 0) list[idx] = clean; else list.push(clean);
  saveCustomThemes(list);
  setActiveThemeKey(`custom:${clean.id}`);
  const st = loadThemeState();
  applyThemeState(st);
  emitTheme();
  return getThemeSnapshot();
}

function sanitizeVars(vars: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!vars) return out;
  for (const [k, v] of Object.entries(vars)) {
    if (k.startsWith('--') && isSafeCssColorValue(v)) out[k] = v.trim();
  }
  return out;
}

/** Create a custom theme from a draft (`custom-<ts>` id), save it and apply it. */
export function createCustomTheme(draft: ThemeDraft): CustomTheme {
  const existing = loadCustomThemes();
  const editing = Boolean(draft.id);
  const ct = buildCustomTheme(draft, { existingIds: existing.map((c) => c.id) });
  if (editing) ct.createdAt = existing.find((c) => c.id === ct.id)?.createdAt ?? ct.createdAt;
  applyCustomTheme(ct);
  return ct;
}

/** Rename a custom theme; returns the updated list. */
export function renameCustomTheme(id: string, name: string): CustomTheme[] {
  const list = loadCustomThemes();
  const idx = list.findIndex((c) => c.id === id);
  if (idx >= 0) {
    list[idx] = { ...list[idx], name: cleanThemeName(name) };
    saveCustomThemes(list);
    if (getActiveThemeId() === `custom:${id}`) applyThemeState();
    emitTheme();
  }
  return list;
}

/** Delete a custom theme; if it was active, fall back to the midnight preset. */
export function deleteCustomTheme(id: string): ThemeState {
  const list = loadCustomThemes().filter((c) => c.id !== id);
  saveCustomThemes(list);
  if (getActiveThemeId() === `custom:${id}`) setActiveThemeKey(`preset:${DEFAULT_THEME_ID}`);
  const st = loadThemeState();
  applyThemeState(st);
  emitTheme();
  return getThemeSnapshot();
}

/** Cycle through built-in presets (keyboard `t`). */
export function cyclePresetTheme(): ThemeState {
  const cur = getActiveThemeId();
  const idx = (PRESET_THEME_IDS as string[]).indexOf(cur.replace(/^preset:/, ''));
  const next = PRESET_THEME_IDS[(idx + 1) % PRESET_THEME_IDS.length];
  return selectPreset(next);
}

/* ------------------------------------------------------------------ */
/* Export / import / contrast report                                   */
/* ------------------------------------------------------------------ */

export interface ThemeJson {
  name: string;
  mode: ThemeMode;
  base: ThemeMode;
  vars: Record<string, string>;
}

/** Export the active theme (or a given theme id) as pretty `theme.json`. */
export function exportThemeJson(themeId?: string): string {
  const st = loadThemeState();
  const key = themeId ?? st.activeKey;
  let payload: ThemeJson;
  if (key.startsWith('custom:')) {
    const id = key.slice('custom:'.length);
    const ct = st.customs.find((c) => c.id === id) ?? st.custom;
    if (!ct) throw new Error(`Custom theme not found: ${id}`);
    payload = { name: ct.name, mode: ct.mode, base: ct.base, vars: { ...ct.vars } };
  } else {
    const pid = key.replace(/^preset:/, '');
    const b = getBuiltinTheme(pid);
    if (!b) throw new Error(`Theme not found: ${key}`);
    payload = { name: b.name, mode: b.mode, base: b.mode, vars: tokensToVars(b.tokens) };
  }
  return JSON.stringify(payload, null, 2);
}

/** Import a `theme.json` string as a new custom theme (selected + applied). Throws Error on invalid input. */
export function importThemeJson(json: string): CustomTheme {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expected a JSON object');
  const o = parsed as Record<string, unknown>;
  const mode: ThemeMode = o.mode === 'light' || o.base === 'light' ? 'light' : 'dark';
  const rawVars = (o.vars && typeof o.vars === 'object' ? o.vars : {}) as Record<string, unknown>;
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawVars)) {
    if (!k.startsWith('--')) continue;
    if (!isSafeCssColorValue(v)) throw new Error(`invalid color for ${k}: ${String(v)}`);
    vars[k] = v.trim();
  }
  // Also accept flat color keys without the `--` prefix (accent, bg, panel, ink) for hand-written files.
  const alias: Record<string, string> = { accent: '--accent', bg: '--bg', panel: '--panel', panel2: '--panel2', elev: '--elev', border: '--border', border2: '--border2', ink: '--ink' };
  for (const [k, varName] of Object.entries(alias)) {
    const v = o[k];
    if (vars[varName] === undefined && v !== undefined) {
      if (!isSafeCssColorValue(v)) throw new Error(`invalid color for ${k}: ${String(v)}`);
      vars[varName] = v.trim();
    }
  }
  if (!Object.keys(vars).length) throw new Error('no colors found (expected "vars" or accent/bg/panel/ink)');
  const existing = loadCustomThemes();
  const name = cleanThemeName(typeof o.name === 'string' ? o.name : 'Imported');
  const ct = buildCustomTheme({ name, base: mode, accent: vars['--accent'] ?? '', bg: vars['--bg'] ?? '', panel: vars['--panel'], ink: vars['--ink'] ?? '' }, { existingIds: existing.map((c) => c.id) });
  // keep the imported vars verbatim (they win over derived ones)
  const merged: CustomTheme = { ...ct, vars: { ...ct.vars, ...vars } };
  applyCustomTheme(merged);
  return merged;
}

export interface ContrastReport {
  /** ink on bg */
  textOnBg: number;
  /** accent-ink on accent */
  accentInkOnAccent: number;
  /** accent on bg (informational; accent is used for highlights, not body text) */
  accentOnBg: number;
  textOk: boolean;
  accentOk: boolean;
  ok: boolean;
}

/** WCAG contrast report for a resolved theme (body text needs ≥ 4.5:1). */
export function themeContrastReport(theme: ThemeDef): ContrastReport {
  const t = theme.tokens;
  const textOnBg = contrastRatio(t.ink, t.bg);
  const accentInkOnAccent = contrastRatio(t.accentInk, t.accent);
  const accentOnBg = contrastRatio(t.accent, t.bg);
  const textOk = textOnBg >= 4.5;
  const accentOk = accentInkOnAccent >= 4.5;
  return { textOnBg, accentInkOnAccent, accentOnBg, textOk, accentOk, ok: textOk && accentOk };
}

/** Contrast report for an unsaved draft (editor warning: body text < 4.5:1 → yellow warning, save still allowed). */
export function draftContrastReport(draft: ThemeDraft): ContrastReport & { warn: boolean } {
  const rep = themeContrastReport(themeDraftToDef(draft));
  return { ...rep, warn: !rep.textOk };
}
