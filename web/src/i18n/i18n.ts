/**
 * i18n runtime (docs/gui/spec.md §8.2).
 *
 * Detection order: manual override `localStorage['bridge.lang']` → first `zh*`
 * in `navigator.languages` → `zh-CN`, everything else → `en`.
 * Message bodies and conversation subjects are never translated.
 */

import { useCallback, useSyncExternalStore } from 'react';
import { en, type Dictionary, type I18nKey } from './en';
import { zhCN } from './zh-CN';
import { FALLBACK_FIELD_SCHEMA } from '../core/fieldSchema';
import type { FieldSchemaField } from '../api/types';

export type { Dictionary, I18nKey };
export { en, zhCN };

export type Locale = 'en' | 'zh-CN';
export type LocalePref = 'auto' | Locale;
export type TranslateParams = Record<string, string | number>;
export type TranslateFn = (key: I18nKey, params?: TranslateParams) => string;

export const LOCALES: Locale[] = ['en', 'zh-CN'];
export const LANG_STORAGE_KEY = 'bridge.lang';

const DICTS: Record<Locale, Dictionary> = { en, 'zh-CN': zhCN };

/** Normalize any BCP-47-ish tag to a supported locale, or null when not supported / 'auto'. */
export function normalizeLocale(value: string | null | undefined): Locale | null {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (!v || v === 'auto' || v === 'system') return null;
  if (v === 'zh' || v.startsWith('zh-') || v.startsWith('zh_')) return 'zh-CN';
  if (v === 'en' || v.startsWith('en-') || v.startsWith('en_')) return 'en';
  return null;
}

function readStored(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(LANG_STORAGE_KEY);
    else localStorage.setItem(LANG_STORAGE_KEY, value);
  } catch {
    /* storage unavailable — keep in-memory locale only */
  }
}

function navLangs(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  const list = (navigator as Navigator & { languages?: readonly string[] }).languages;
  if (Array.isArray(list) && list.length) return list;
  return navigator.language ? [navigator.language] : [];
}

export interface LocaleInputs {
  pref?: LocalePref | string | null;
  stored?: string | null;
  navLangs?: readonly string[] | null;
}

/**
 * Pure locale resolution (testable without DOM):
 * explicit pref wins → stored override → first zh* in navigator.languages → en.
 */
export function resolveLocale(input: LocaleInputs = {}): Locale {
  const pref = input.pref && input.pref !== 'auto' ? normalizeLocale(input.pref) : null;
  if (pref) return pref;
  const stored = normalizeLocale(input.stored);
  if (stored) return stored;
  const langs = input.navLangs ?? navLangs();
  // First recognised host language wins: zh* → zh-CN, en* → en; anything else falls through to English.
  for (const l of langs) {
    const lower = String(l || '').toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en';
  }
  return 'en';
}

/** Detect from persisted override + navigator.languages (alias of resolveLocale with auto pref). */
export function detectLocale(stored: string | null = readStored(), langs: readonly string[] | null = navLangs()): Locale {
  return resolveLocale({ pref: 'auto', stored, navLangs: langs });
}

let current: Locale | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* listener errors must not break others */ }
  }
}

export function getLocale(): Locale {
  if (current === null) current = detectLocale();
  return current;
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Set the interface language.
 * - `'auto'` clears the manual override (falls back to host detection).
 * - `'en'` / `'zh-CN'` writes `localStorage['bridge.lang']`.
 */
export function setLocale(pref: LocalePref | string): Locale {
  const norm = pref === 'auto' ? null : normalizeLocale(pref);
  if (pref === 'auto' || norm === null) writeStored(null);
  else writeStored(norm);
  const next = norm ?? resolveLocale({ pref: 'auto', stored: readStored(), navLangs: navLangs() });
  if (next !== current) {
    current = next;
    emit();
  }
  return next;
}

/** Re-read storage/navigator (e.g. after another tab changed bridge.lang). */
export function refreshLocale(): Locale {
  const next = detectLocale();
  if (next !== current) {
    current = next;
    emit();
  }
  return next;
}

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) => (params[name] === undefined || params[name] === null ? m : String(params[name])));
}

/** Translate `key` in `locale` (defaults to the current locale) with `{param}` interpolation. */
export function translateIn(locale: Locale, key: I18nKey | string, params?: TranslateParams): string {
  const dict = DICTS[locale] ?? en;
  const template = (dict as Record<string, string>)[key] ?? (en as Record<string, string>)[key] ?? key;
  return interpolate(template, params);
}

/** Standalone translate using the current locale. */
export function t(key: I18nKey | string, params?: TranslateParams): string {
  return translateIn(getLocale(), key, params);
}

/** Alias of `t` (explicit name for non-hook usage). */
export const translate: TranslateFn = (key, params) => t(key, params);

/** True when the key exists in both dictionaries (useful for dynamic/plugin keys). */
export function hasKey(key: string): key is I18nKey {
  return Object.prototype.hasOwnProperty.call(en, key) && Object.prototype.hasOwnProperty.call(zhCN, key);
}

export interface LocaleApi {
  locale: Locale;
  /** BCP-47 tag for Intl (`en-US` / `zh-CN`) */
  intlLocale: string;
  t: TranslateFn;
  setLocale: (pref: LocalePref | string) => Locale;
  fieldLabel: (key: string) => string;
  fieldHint: (key: string) => string;
}

/**
 * Reactive i18n hook — components re-render when the locale changes:
 * `const { t, locale, intlLocale, setLocale, fieldLabel, fieldHint } = useLocale();`
 */
export function useLocale(): LocaleApi {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  const translateFn = useCallback<TranslateFn>((key, params) => translateIn(locale, key, params), [locale]);
  const label = useCallback((key: string) => fieldLabel(key, locale), [locale]);
  const hint = useCallback((key: string) => fieldHint(key, locale), [locale]);
  return {
    locale,
    intlLocale: locale === 'zh-CN' ? 'zh-CN' : 'en-US',
    t: translateFn,
    setLocale,
    fieldLabel: label,
    fieldHint: hint,
  };
}

/* ------------------------------------------------------------------ */
/* FIELD_SCHEMA label / hint localization                              */
/* ------------------------------------------------------------------ */

/** Localized FIELD_SCHEMA label (dictionary `field.<key>.label`, zh falls back to bridge's Chinese label). */
export function fieldLabel(key: string, locale: Locale = getLocale()): string {
  const k = `field.${key}.label` as I18nKey;
  const dict = DICTS[locale] ?? en;
  if (k in dict) return (dict as Record<string, string>)[k];
  const f = FALLBACK_FIELD_SCHEMA.find((x) => x.key === key);
  if (!f) return key;
  return locale === 'en' ? (f.labelEn ?? f.label) : f.label;
}

/** Localized FIELD_SCHEMA hint. */
export function fieldHint(key: string, locale: Locale = getLocale()): string {
  const k = `field.${key}.hint` as I18nKey;
  const dict = DICTS[locale] ?? en;
  if (k in dict) return (dict as Record<string, string>)[k];
  const f = FALLBACK_FIELD_SCHEMA.find((x) => x.key === key);
  if (!f) return '';
  return locale === 'en' ? (f.hintEn ?? f.hint) : f.hint;
}

/** FIELD_SCHEMA with label/hint localized for `locale` (keys, max, required, enum unchanged). */
export function localizedFieldSchema(locale: Locale = getLocale()): FieldSchemaField[] {
  return FALLBACK_FIELD_SCHEMA.map((f) => ({ ...f, label: fieldLabel(f.key, locale), hint: fieldHint(f.key, locale) }));
}

/* ------------------------------------------------------------------ */
/* Intl helpers                                                        */
/* ------------------------------------------------------------------ */

export function intlLocaleOf(locale: Locale = getLocale()): string {
  return locale === 'zh-CN' ? 'zh-CN' : 'en-US';
}

function toDate(iso: string | number | Date): Date | null {
  const d = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Locale-aware short time `HH:mm` (24h). Returns '' for invalid input. */
export function formatTime(iso: string | number | Date, locale: Locale = getLocale(), timeZone?: string): string {
  const d = toDate(iso);
  if (!d) return '';
  try {
    return new Intl.DateTimeFormat(intlLocaleOf(locale), {
      hour: '2-digit', minute: '2-digit', hour12: false,
      ...(timeZone && timeZone !== 'system' ? { timeZone: timeZone === 'utc' ? 'UTC' : timeZone } : {}),
    }).format(d);
  } catch {
    return d.toTimeString().slice(0, 5);
  }
}

export interface DateFormatOptions {
  locale?: Locale;
  /** 'locale' (default) or 'h24' */
  dateFormat?: 'locale' | 'h24' | string;
  /** 'system' (default) or 'utc' */
  timeZone?: 'system' | 'utc' | string;
}

/** Locale-aware date (+ optional time). `dateFormat: 'h24'` forces 24-hour clock. */
export function formatDateTime(iso: string | number | Date, opts: DateFormatOptions = {}): string {
  const d = toDate(iso);
  if (!d) return '';
  const locale = opts.locale ?? getLocale();
  const tz = opts.timeZone && opts.timeZone !== 'system' ? { timeZone: opts.timeZone === 'utc' ? 'UTC' : opts.timeZone } : {};
  try {
    return new Intl.DateTimeFormat(intlLocaleOf(locale), {
      year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
      hour12: opts.dateFormat === 'h24' ? false : undefined,
      ...tz,
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** Compact relative label (`just now`, `5m ago`, `3h ago`, `2d ago`). */
export function formatRelative(iso: string | number | Date, nowMs: number = Date.now()): string {
  const d = toDate(iso);
  if (!d) return '';
  const diffSec = Math.max(0, Math.round((nowMs - d.getTime()) / 1000));
  if (diffSec < 60) return t('time.justNow');
  const min = Math.floor(diffSec / 60);
  if (min < 60) return t('time.minutesAgo', { n: min });
  const hours = Math.floor(min / 60);
  if (hours < 24) return t('time.hoursAgo', { n: hours });
  return t('time.daysAgo', { n: Math.floor(hours / 24) });
}
