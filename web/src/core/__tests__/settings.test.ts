import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE } from '../candidates';
import { getLocale, setLocale } from '../../i18n/i18n';
import {
  CANDIDATE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  DEFAULT_CANDIDATES,
  DEFAULT_LANGUAGE,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE,
  PERSPECTIVE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  applyAppearance,
  clearCandidateProfile,
  effectiveLocale,
  getActivePerspective,
  getCandidateProfile,
  getSettings,
  loadSettings,
  reloadSettings,
  resetCandidateProfile,
  resetSettings,
  sanitizeAppearance,
  sanitizeCandidateSettings,
  sanitizeLanguage,
  sanitizeSettings,
  sanitizeWorkspace,
  setCandidateProfile,
  setPerspective,
  subscribeSettings,
  updateSettings,
} from '../../settings/settingsStore';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('data-ui-font');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.removeAttribute('data-reduce-motion');
  document.body.className = '';
  resetSettings();
  setLocale('en');
});

describe('defaults', () => {
  it('matches spec §8.3 defaults', () => {
    expect(DEFAULT_APPEARANCE).toEqual({ density: 'comfortable', uiFont: 'inter', uiFontSize: 13, bodyFont: 'mono', bodyFontSize: 13, lineHeight: 1.72, reduceMotion: 'system', tabOverflowButton: true });
    expect(DEFAULT_LANGUAGE).toEqual({ locale: 'auto', dateFormat: 'locale', timeZone: 'system' });
    expect(DEFAULT_CANDIDATES).toEqual({ defaults: { expr: '0.60 * context + 0.25 * mention + 0.15 * recency', floor: 0.3, topN: 3, halfLifeH: 72 }, profiles: {}, activePerspective: 'HUMAN' });
    expect(DEFAULT_WORKSPACE).toEqual({ defaultPreset: 'Triage', restoreTabs: 'always', defaultGroupBy: 'time', defaultSort: 'newest', digestLimit: 4, refreshInterval: 5000, showCandidates: 3, confirmDelete: 'always' });
    expect(DEFAULT_SETTINGS.candidates.defaults).toEqual(DEFAULT_PROFILE);
  });

  it('getSettings() returns the defaults after reset and persists all three keys', () => {
    const s = getSettings();
    expect(s.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(s.language).toEqual(DEFAULT_LANGUAGE);
    expect(s.workspace).toEqual(DEFAULT_WORKSPACE);
    expect(s.candidates.defaults).toEqual(DEFAULT_PROFILE);
    expect(s.candidates.activePerspective).toBe('HUMAN');
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!)).toEqual(s);
    expect(JSON.parse(localStorage.getItem(CANDIDATE_STORAGE_KEY)!)).toEqual(s.candidates);
    expect(localStorage.getItem(PERSPECTIVE_STORAGE_KEY)).toBe('HUMAN');
  });
});

describe('updateSettings', () => {
  it('deep-merges a patch, persists it and keeps untouched fields', () => {
    const before = getSettings();
    const next = updateSettings({ appearance: { uiFontSize: 14.5 }, language: { locale: 'zh-CN' } });
    expect(next).toBe(getSettings());
    expect(next.appearance.uiFontSize).toBe(14.5);
    expect(next.appearance.density).toBe(before.appearance.density);
    expect(next.appearance.bodyFont).toBe('mono');
    expect(next.language.locale).toBe('zh-CN');
    expect(next.language.dateFormat).toBe('locale');
    expect(next.workspace).toEqual(before.workspace);
    const stored = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!);
    expect(stored.appearance.uiFontSize).toBe(14.5);
    expect(stored.language.locale).toBe('zh-CN');
    expect(stored.candidates.defaults.expr).toBe(DEFAULT_PROFILE.expr);
  });

  it('applies appearance live via CSS vars and body classes', () => {
    updateSettings({ appearance: { uiFontSize: 15, bodyFontSize: 14.5, lineHeight: 1.9, bodyFont: 'sans', density: 'compact', uiFont: 'segoe', reduceMotion: 'always' } });
    const el = document.documentElement;
    expect(el.style.getPropertyValue('--ui-fs')).toBe('15px');
    expect(el.style.getPropertyValue('--body-fs')).toBe('14.5px');
    expect(el.style.getPropertyValue('--body-lh')).toBe('1.9');
    expect(el.dataset.uiFont).toBe('segoe');
    expect(el.dataset.density).toBe('compact');
    expect(el.dataset.reduceMotion).toBe('always');
    expect(document.body.classList.contains('body-sans')).toBe(true);
    expect(document.body.classList.contains('density-compact')).toBe(true);
    updateSettings({ appearance: { bodyFont: 'mono', density: 'comfortable', reduceMotion: 'system' } });
    expect(document.body.classList.contains('body-sans')).toBe(false);
    expect(document.body.classList.contains('density-compact')).toBe(false);
    expect(el.dataset.reduceMotion).toBe('system');
  });

  it('keeps language.locale in sync with the i18n runtime', () => {
    updateSettings({ language: { locale: 'zh-CN' } });
    expect(getLocale()).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(localStorage.getItem('bridge.lang')).toBe('zh-CN');
    expect(getSettings().language.locale).toBe('zh-CN');
    updateSettings({ language: { locale: 'en' } });
    expect(getLocale()).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    updateSettings({ language: { locale: 'auto' } });
    expect(localStorage.getItem('bridge.lang')).toBeNull();
    expect(document.documentElement.lang).toBe(getLocale() === 'zh-CN' ? 'zh-CN' : 'en');
  });

  it('clamps numbers and rejects unknown enum values', () => {
    const s = updateSettings({
      appearance: { uiFontSize: 99, bodyFontSize: 2, lineHeight: 9, density: 'weird' as never, uiFont: 'comic' as never, bodyFont: 'serif' as never, reduceMotion: 'never' as never },
      workspace: { defaultPreset: 'Nope' as never, restoreTabs: 'sometimes' as never, defaultGroupBy: 'bogus' as never, defaultSort: 'bogus' as never, digestLimit: 7 as never, refreshInterval: 1234 as never, showCandidates: 2 as never, confirmDelete: 'sometimes' as never },
      language: { locale: 'fr' as never, dateFormat: 'iso' as never, timeZone: 'mars' as never },
    });
    expect(s.appearance).toEqual({ ...DEFAULT_APPEARANCE, uiFontSize: 16, bodyFontSize: 11, lineHeight: 2 });
    expect(s.workspace).toEqual(DEFAULT_WORKSPACE);
    expect(s.language).toEqual(DEFAULT_LANGUAGE);
    const s2 = updateSettings({ appearance: { uiFontSize: -5, bodyFontSize: 100, lineHeight: -1 }, workspace: { digestLimit: 12, refreshInterval: 0, showCandidates: 1 } });
    expect(s2.appearance.uiFontSize).toBe(12);
    expect(s2.appearance.bodyFontSize).toBe(16);
    expect(s2.appearance.lineHeight).toBe(1.4);
    expect(s2.workspace.digestLimit).toBe(12);
    expect(s2.workspace.refreshInterval).toBe(0);
    expect(s2.workspace.showCandidates).toBe(1);
  });

  it('ignores undefined patch values', () => {
    const before = updateSettings({ appearance: { uiFontSize: 14 } });
    const after = updateSettings({ appearance: { uiFontSize: undefined } });
    expect(after.appearance.uiFontSize).toBe(14);
    expect(after.appearance.density).toBe(before.appearance.density);
  });

  it('calls subscribers and unsubscribe stops notifications', () => {
    const fn = vi.fn();
    const off = subscribeSettings(fn);
    updateSettings({ workspace: { digestLimit: 8 } });
    expect(fn).toHaveBeenCalledTimes(1);
    setPerspective('main');
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    updateSettings({ workspace: { digestLimit: 4 } });
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('resetSettings', () => {
  it('resets a single section only', () => {
    updateSettings({ appearance: { uiFontSize: 15 }, workspace: { digestLimit: 12 }, language: { dateFormat: 'h24' } });
    resetSettings('appearance');
    let s = getSettings();
    expect(s.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(s.workspace.digestLimit).toBe(12);
    expect(s.language.dateFormat).toBe('h24');
    expect(document.documentElement.style.getPropertyValue('--ui-fs')).toBe('13px');
    resetSettings('workspace');
    s = getSettings();
    expect(s.workspace).toEqual(DEFAULT_WORKSPACE);
    expect(s.language.dateFormat).toBe('h24');
    resetSettings('language');
    s = getSettings();
    expect(s.language).toEqual(DEFAULT_LANGUAGE);
  });

  it('resets everything including candidate overrides and perspective', () => {
    updateSettings({ appearance: { density: 'compact' }, workspace: { digestLimit: 8 } });
    setCandidateProfile({ floor: 0.5 });
    setCandidateProfile({ topN: 1 }, 'studio-dev');
    setPerspective('studio-dev');
    resetSettings('candidates');
    let s = getSettings();
    expect(s.candidates.defaults).toEqual(DEFAULT_PROFILE);
    expect(s.candidates.profiles).toEqual({});
    expect(s.candidates.activePerspective).toBe('HUMAN');
    expect(s.appearance.density).toBe('compact');
    expect(s.workspace.digestLimit).toBe(8);
    expect(localStorage.getItem(CANDIDATE_STORAGE_KEY)).toBe(JSON.stringify(s.candidates));
    expect(localStorage.getItem(PERSPECTIVE_STORAGE_KEY)).toBe('HUMAN');
    resetSettings();
    s = getSettings();
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.candidates.activePerspective).toBe('HUMAN');
  });
});

describe('perspective + candidate profiles', () => {
  it('setPerspective writes bridge.perspective.v1 and mirrors into candidate + settings', () => {
    expect(getActivePerspective()).toBe('HUMAN');
    expect(setPerspective('studio-dev')).toBe('studio-dev');
    expect(getActivePerspective()).toBe('studio-dev');
    expect(localStorage.getItem(PERSPECTIVE_STORAGE_KEY)).toBe('studio-dev');
    expect(JSON.parse(localStorage.getItem(CANDIDATE_STORAGE_KEY)!).activePerspective).toBe('studio-dev');
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY)!).candidates.activePerspective).toBe('studio-dev');
    expect(setPerspective('   ')).toBe('HUMAN');
    expect(getActivePerspective()).toBe('HUMAN');
  });

  it('getCandidateProfile resolves the active perspective + overrides', () => {
    setCandidateProfile({ floor: 0.5, topN: 2 });
    expect(getCandidateProfile('HUMAN')).toMatchObject({ floor: 0.5, topN: 2, halfLifeH: 72, expr: DEFAULT_PROFILE.expr });
    setPerspective('studio-dev');
    setCandidateProfile({ expr: '0.5 * context + 0.5 * recency', floor: 0.4 }, 'studio-dev');
    const dev = getCandidateProfile();
    expect(dev.expr).toBe('0.5 * context + 0.5 * recency');
    expect(dev.floor).toBe(0.4);
    expect(dev.topN).toBe(2); // inherited from defaults at override time
    expect(getCandidateProfile('studio-dev').expr).toBe('0.5 * context + 0.5 * recency');
    expect(getCandidateProfile('HUMAN').expr).toBe(DEFAULT_PROFILE.expr);
    expect(getCandidateProfile('workbuddy')).toMatchObject({ floor: 0.5, topN: 2, expr: DEFAULT_PROFILE.expr });
    const persisted = JSON.parse(localStorage.getItem(CANDIDATE_STORAGE_KEY)!);
    expect(persisted.profiles['studio-dev'].expr).toBe('0.5 * context + 0.5 * recency');
  });

  it('later default changes do not rewrite an existing override until it is cleared', () => {
    setCandidateProfile({ topN: 2 });
    setCandidateProfile({ floor: 0.4 }, 'studio-dev');
    setCandidateProfile({ topN: 1 });
    expect(getCandidateProfile('HUMAN').topN).toBe(1);
    expect(getCandidateProfile('studio-dev').topN).toBe(2);
    resetCandidateProfile('studio-dev');
    expect(getCandidateProfile('studio-dev')).toMatchObject({ topN: 1, floor: 0.3 });
    expect(Object.keys(getSettings().candidates.profiles)).toEqual([]);
  });

  it('clearCandidateProfile removes only that override', () => {
    setCandidateProfile({ floor: 0.6 }, 'a');
    setCandidateProfile({ floor: 0.7 }, 'b');
    clearCandidateProfile('a');
    expect(Object.keys(getSettings().candidates.profiles)).toEqual(['b']);
    expect(getCandidateProfile('a').floor).toBe(0.3);
  });

  it('resetCandidateProfile() restores defaults and clears all overrides', () => {
    setCandidateProfile({ floor: 0.9, topN: 0, halfLifeH: 12 });
    setCandidateProfile({ floor: 0.1 }, 'main');
    resetCandidateProfile();
    expect(getSettings().candidates.defaults).toEqual(DEFAULT_PROFILE);
    expect(getSettings().candidates.profiles).toEqual({});
    expect(getCandidateProfile('main')).toEqual(DEFAULT_PROFILE);
  });

  it('sanitizes profile patches', () => {
    const p = setCandidateProfile({ floor: 9, topN: 999, halfLifeH: -5, expr: '   ' });
    expect(p.floor).toBe(1);
    expect(p.topN).toBe(50);
    expect(p.halfLifeH).toBe(6);
    expect(p.expr).toBe(DEFAULT_PROFILE.expr);
    const bad = setCandidateProfile({ expr: 'context + window' });
    expect(bad.expr).toBe('context + window'); // kept verbatim; the editor shows the inline error + scoring falls back
  });
});

describe('persistence / load precedence / sanitizing', () => {
  it('reloadSettings re-reads storage (values written by another tab)', () => {
    updateSettings({ appearance: { uiFontSize: 14 } });
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...getSettings(), appearance: { ...DEFAULT_APPEARANCE, uiFontSize: 16 } }));
    const s = reloadSettings();
    expect(s.appearance.uiFontSize).toBe(16);
    expect(document.documentElement.style.getPropertyValue('--ui-fs')).toBe('16px');
    expect(getSettings().appearance.uiFontSize).toBe(16);
  });

  it('candidate.v1 and perspective.v1 take precedence over settings.v1', () => {
    localStorage.removeItem(CANDIDATE_STORAGE_KEY);
    localStorage.removeItem(PERSPECTIVE_STORAGE_KEY);
    const base = { ...DEFAULT_SETTINGS, candidates: { defaults: { ...DEFAULT_PROFILE, floor: 0.1 }, profiles: {}, activePerspective: 'main' } };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(base));
    expect(loadSettings().candidates.defaults.floor).toBe(0.1);
    expect(loadSettings().candidates.activePerspective).toBe('main');
    localStorage.setItem(CANDIDATE_STORAGE_KEY, JSON.stringify({ defaults: { ...DEFAULT_PROFILE, floor: 0.2 }, profiles: { workbuddy: { topN: 1 } }, activePerspective: 'workbuddy' }));
    const s1 = loadSettings();
    expect(s1.candidates.defaults.floor).toBe(0.2);
    expect(s1.candidates.activePerspective).toBe('workbuddy');
    expect(s1.candidates.profiles.workbuddy.topN).toBe(1);
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, 'studio-dev');
    expect(loadSettings().candidates.activePerspective).toBe('studio-dev');
    // JSON-quoted perspective values are tolerated too
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, JSON.stringify('main'));
    expect(loadSettings().candidates.activePerspective).toBe('main');
  });

  it('survives corrupt storage with defaults', () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, '{broken');
    localStorage.setItem(CANDIDATE_STORAGE_KEY, '"oops"');
    localStorage.setItem(PERSPECTIVE_STORAGE_KEY, '');
    const s = loadSettings();
    expect(s.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(s.candidates.defaults).toEqual(DEFAULT_PROFILE);
    expect(s.candidates.activePerspective).toBe('HUMAN');
    expect(s.workspace).toEqual(DEFAULT_WORKSPACE);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings([1, 2, 3])).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nope')).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeAppearance({ uiFontSize: '15' }).uiFontSize).toBe(15);
    expect(sanitizeAppearance({ uiFontSize: 'abc' }).uiFontSize).toBe(13);
    expect(sanitizeWorkspace({ digestLimit: '8' }).digestLimit).toBe(8);
    expect(sanitizeLanguage({ locale: 'zh-CN' }).locale).toBe('zh-CN');
    expect(sanitizeCandidateSettings({ defaults: { expr: 'recency' }, profiles: { x: { topN: 2 } } })).toMatchObject({ defaults: { expr: 'recency' }, profiles: { x: { topN: 2 } }, activePerspective: 'HUMAN' });
    expect(sanitizeCandidateSettings({ profiles: { bad: 'nope' } }).profiles).toEqual({});
  });

  it('effectiveLocale reflects auto vs explicit', () => {
    updateSettings({ language: { locale: 'auto' } });
    expect(effectiveLocale()).toBe(getLocale());
    updateSettings({ language: { locale: 'zh-CN' } });
    expect(effectiveLocale()).toBe('zh-CN');
  });

  it('applyAppearance can be called standalone', () => {
    applyAppearance({ ...DEFAULT_APPEARANCE, uiFontSize: 12, bodyFontSize: 11, lineHeight: 1.4 });
    expect(document.documentElement.style.getPropertyValue('--ui-fs')).toBe('12px');
    expect(document.documentElement.style.getPropertyValue('--body-fs')).toBe('11px');
    expect(document.documentElement.style.getPropertyValue('--body-lh')).toBe('1.4');
    applyAppearance();
    expect(document.documentElement.style.getPropertyValue('--ui-fs')).toBe('13px');
  });
});
