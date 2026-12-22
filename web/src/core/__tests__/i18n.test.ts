import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCALES,
  LANG_STORAGE_KEY,
  en,
  fieldHint,
  fieldLabel,
  formatDateTime,
  formatRelative,
  formatTime,
  getLocale,
  hasKey,
  intlLocaleOf,
  localizedFieldSchema,
  normalizeLocale,
  resolveLocale,
  setLocale,
  t,
  translate,
  translateIn,
  useLocale,
  zhCN,
  type I18nKey,
} from '../../i18n';

afterEach(() => {
  localStorage.removeItem(LANG_STORAGE_KEY);
  setLocale('en');
});

describe('dictionaries', () => {
  it('en and zh-CN have exactly the same keys', () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zhCN).sort();
    expect(zhKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(250);
    expect(LOCALES).toEqual(['en', 'zh-CN']);
  });

  it('no empty translations and placeholders match across locales', () => {
    const placeholders = (s: string) => (s.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort();
    for (const key of Object.keys(en) as I18nKey[]) {
      expect(en[key].trim(), `en ${key}`).not.toBe('');
      expect(zhCN[key].trim(), `zh ${key}`).not.toBe('');
      expect(placeholders(zhCN[key]), `placeholders of ${key}`).toEqual(placeholders(en[key]));
    }
  });

  it('covers the FIELD_SCHEMA label/hint keys for every field', () => {
    for (const f of localizedFieldSchema('en')) {
      expect(en[`field.${f.key}.label` as I18nKey], f.key).toBeTruthy();
      expect(en[`field.${f.key}.hint` as I18nKey], f.key).toBeTruthy();
      expect(zhCN[`field.${f.key}.label` as I18nKey], f.key).toBeTruthy();
      expect(zhCN[`field.${f.key}.hint` as I18nKey], f.key).toBeTruthy();
    }
  });
});

describe('locale detection', () => {
  it('normalizeLocale handles tags and auto', () => {
    expect(normalizeLocale('zh')).toBe('zh-CN');
    expect(normalizeLocale('zh-CN')).toBe('zh-CN');
    expect(normalizeLocale('zh-Hans-CN')).toBe('zh-CN');
    expect(normalizeLocale('zh-TW')).toBe('zh-CN');
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('EN-gb')).toBe('en');
    expect(normalizeLocale('fr-FR')).toBeNull();
    expect(normalizeLocale('auto')).toBeNull();
    expect(normalizeLocale('')).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
  });

  it('manual override (localStorage bridge.lang) wins over navigator.languages', () => {
    expect(resolveLocale({ stored: 'en', navLangs: ['zh-CN'] })).toBe('en');
    expect(resolveLocale({ stored: 'zh-CN', navLangs: ['en-US'] })).toBe('zh-CN');
    expect(resolveLocale({ pref: 'en', stored: 'zh-CN', navLangs: ['zh-CN'] })).toBe('en');
    expect(resolveLocale({ pref: 'zh-CN', stored: 'en', navLangs: ['en-US'] })).toBe('zh-CN');
  });

  it('navigator.languages: first recognised language wins, zh* → zh-CN, everything else → en', () => {
    expect(resolveLocale({ navLangs: ['zh-CN', 'en-US'] })).toBe('zh-CN');
    expect(resolveLocale({ navLangs: ['zh-TW'] })).toBe('zh-CN');
    expect(resolveLocale({ navLangs: ['en-US', 'zh-CN'] })).toBe('en');
    expect(resolveLocale({ navLangs: ['ja-JP', 'zh-CN'] })).toBe('zh-CN');
    expect(resolveLocale({ navLangs: ['fr-FR'] })).toBe('en');
    expect(resolveLocale({ navLangs: [] })).toBe('en');
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale()).toBe('en'); // jsdom navigator.language is en-US
  });

  it('setLocale persists the override; auto clears it and falls back to host detection', () => {
    expect(getLocale()).toBe('en');
    expect(setLocale('zh-CN')).toBe('zh-CN');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('zh-CN');
    expect(getLocale()).toBe('zh-CN');
    expect(setLocale('auto')).toBe('en');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBeNull();
    expect(getLocale()).toBe('en');
    setLocale('zh');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('zh-CN');
    setLocale('en-US');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
  });
});

describe('t / translate', () => {
  it('translates in the current locale and interpolates params', () => {
    expect(t('common.ok')).toBe('OK');
    expect(t('tab.mail', { short: 'c164' })).toBe('Mail · c164');
    expect(t('statusbar.agents', { n: 3 })).toBe('3 agents');
    setLocale('zh-CN');
    expect(t('common.ok')).toBe('确定');
    expect(t('tab.mail', { short: 'c164' })).toBe('邮件 · c164');
    expect(t('statusbar.agents', { n: 3 })).toBe('3 个 Agent');
    expect(translate('topbar.settings')).toBe('设置');
  });

  it('falls back to the key for unknown keys and keeps unknown placeholders', () => {
    expect(t('no.such.key' as I18nKey)).toBe('no.such.key');
    expect(t('tab.mail', {})).toBe('Mail · {short}');
    expect(translateIn('en', 'statusbar.agents', { n: 5 })).toBe('5 agents');
    expect(translateIn('zh-CN', 'statusbar.agents', { n: 5 })).toBe('5 个 Agent');
    expect(hasKey('common.ok')).toBe(true);
    expect(hasKey('common.nope')).toBe(false);
  });
});

describe('FIELD_SCHEMA localization', () => {
  it('maps field labels and hints per locale', () => {
    expect(fieldLabel('subject', 'en')).toBe('Subject');
    expect(fieldLabel('subject', 'zh-CN')).toBe('标题');
    expect(fieldLabel('toDesc', 'en')).toBe('Target description');
    expect(fieldLabel('toDesc', 'zh-CN')).toBe('对象描述');
    expect(fieldLabel('unknownField', 'en')).toBe('unknownField');
    expect(fieldHint('body', 'en')).toMatch(/First line/);
    expect(fieldHint('body', 'zh-CN')).toMatch(/第一行写结论/);
    expect(fieldHint('nope', 'en')).toBe('');
    const enSchema = localizedFieldSchema('en');
    const zhSchema = localizedFieldSchema('zh-CN');
    expect(enSchema).toHaveLength(11);
    expect(enSchema.find((f) => f.key === 'kind')!.enum).toEqual(['info', 'question', 'report', 'task', 'decision_request', 'ack']);
    expect(enSchema.find((f) => f.key === 'subject')!.max).toBe(30);
    expect(enSchema.find((f) => f.key === 'body')!.max).toBe(8000);
    expect(zhSchema.find((f) => f.key === 'project')!.label).toBe('项目');
    expect(zhSchema.find((f) => f.key === 'subject')!.label).toBe('标题');
    expect(enSchema.find((f) => f.key === 'subject')!.label).toBe('Subject');
  });
});

describe('Intl helpers', () => {
  it('intlLocaleOf', () => {
    expect(intlLocaleOf('en')).toBe('en-US');
    expect(intlLocaleOf('zh-CN')).toBe('zh-CN');
  });

  it('formatTime / formatDateTime', () => {
    expect(formatTime('2026-12-22T04:40:00.000Z', 'en', 'utc')).toBe('04:40');
    expect(formatTime('2026-12-22T14:05:00.000Z', 'en', 'utc')).toBe('14:05');
    expect(formatTime('not a date')).toBe('');
    expect(formatDateTime('2026-12-22T04:40:00.000Z', { locale: 'en', timeZone: 'utc', dateFormat: 'h24' })).toContain('2026');
    expect(formatDateTime('bad')).toBe('');
  });

  it('formatRelative', () => {
    const now = Date.parse('2026-12-22T05:00:00.000Z');
    setLocale('en');
    expect(formatRelative('2026-12-22T04:59:40.000Z', now)).toBe('just now');
    expect(formatRelative('2026-12-22T04:55:00.000Z', now)).toBe('5m ago');
    expect(formatRelative('2026-12-22T02:00:00.000Z', now)).toBe('3h ago');
    expect(formatRelative('2026-12-20T05:00:00.000Z', now)).toBe('2d ago');
    setLocale('zh-CN');
    expect(formatRelative('2026-12-22T04:55:00.000Z', now)).toBe('5 分钟前');
    expect(formatRelative('bad', now)).toBe('');
  });
});

describe('useLocale', () => {
  it('is a hook function', () => {
    expect(typeof useLocale).toBe('function');
  });
});
