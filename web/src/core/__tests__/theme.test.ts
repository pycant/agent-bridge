import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_THEMES,
  BUILTIN_TOKENS,
  CSS_TOKEN_VARS,
  DEFAULT_THEME_ID,
  THEMES_STORAGE_KEY,
  THEME_STORAGE_KEY,
  TOKEN_KEYS,
  applyCustomTheme,
  applyThemeDraft,
  applyThemeState,
  baseTokensForMode,
  bestInkFor,
  buildCustomTheme,
  buildThemeVars,
  cleanThemeName,
  contrastRatio,
  createCustomTheme,
  customThemeToDef,
  cyclePresetTheme,
  deleteCustomTheme,
  draftContrastReport,
  exportThemeJson,
  getActiveThemeId,
  getBuiltinTheme,
  getThemeSnapshot,
  hexToHsl,
  hslToHex,
  importThemeJson,
  isValidHex,
  loadCustomThemes,
  loadThemeState,
  mixHex,
  parseHex,
  relativeLuminance,
  renameCustomTheme,
  resolveThemeDraft,
  rgbToHex,
  rgbaFromHex,
  selectPreset,
  setActiveTheme,
  setHue,
  themeContrastReport,
  themeDraftToDef,
  type CustomTheme,
  type ThemeDraft,
} from '../theme';

const DARK_DRAFT: ThemeDraft = { name: 'Ember', base: 'dark', accent: '#d97757', bg: '#111110', ink: '#f3eee7' };
const LIGHT_DRAFT: ThemeDraft = { name: 'Sand', base: 'light', accent: '#2f6fed', bg: '#f2ede4', ink: '#2b2722' };

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  applyThemeState(loadThemeState());
});

describe('built-in themes', () => {
  it('ships midnight / paper / graphite with the mockup tokens', () => {
    expect(BUILTIN_THEMES.map((t) => t.id)).toEqual(['midnight', 'paper', 'graphite']);
    expect(BUILTIN_THEMES.map((t) => t.mode)).toEqual(['dark', 'light', 'dark']);
    expect(DEFAULT_THEME_ID).toBe('midnight');
    expect(BUILTIN_TOKENS.midnight.bg).toBe('#111110');
    expect(BUILTIN_TOKENS.midnight.panel).toBe('#161615');
    expect(BUILTIN_TOKENS.midnight.panel2).toBe('#1b1a19');
    expect(BUILTIN_TOKENS.midnight.elev).toBe('#201f1d');
    expect(BUILTIN_TOKENS.midnight.border).toBe('#262422');
    expect(BUILTIN_TOKENS.midnight.border2).toBe('#34312d');
    expect(BUILTIN_TOKENS.midnight.ink).toBe('#f3eee7');
    expect(BUILTIN_TOKENS.midnight.accent).toBe('#d97757');
    expect(BUILTIN_TOKENS.midnight.accentInk).toBe('#1c0f0a');
    expect(BUILTIN_TOKENS.midnight.accentSoft).toBe('rgba(217,119,87,.13)');
    expect(BUILTIN_TOKENS.paper.bg).toBe('#f2ede4');
    expect(BUILTIN_TOKENS.paper.accent).toBe('#2f6fed');
    expect(BUILTIN_TOKENS.graphite.bg).toBe('#0f1114');
    expect(BUILTIN_TOKENS.graphite.accent).toBe('#7aa2e3');
    for (const t of BUILTIN_THEMES) {
      expect(t.builtin).toBe(true);
      expect(t.swatch).toEqual([t.tokens.bg, t.tokens.panel, t.tokens.accent]);
      for (const k of TOKEN_KEYS) expect(typeof t.tokens[k]).toBe('string');
    }
  });

  it('meets WCAG AA for body text and accent text on all built-in themes', () => {
    for (const t of BUILTIN_THEMES) {
      expect(contrastRatio(t.tokens.ink, t.tokens.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.tokens.accentInk, t.tokens.accent)).toBeGreaterThanOrEqual(4.5);
      const rep = themeContrastReport(t);
      expect(rep.textOk).toBe(true);
      expect(rep.accentOk).toBe(true);
      expect(rep.ok).toBe(true);
    }
  });

  it('exposes the same CSS vars for every token', () => {
    expect(CSS_TOKEN_VARS).toContain('--accent');
    expect(CSS_TOKEN_VARS).toContain('--accent-ink');
    expect(CSS_TOKEN_VARS).toContain('--accent-soft');
    expect(new Set(CSS_TOKEN_VARS).size).toBe(TOKEN_KEYS.length);
    expect(baseTokensForMode('light')).toBe(BUILTIN_TOKENS.paper);
    expect(getBuiltinTheme('graphite')!.name).toBe('Graphite');
  });
});

describe('color helpers', () => {
  it('parses / validates hex colors', () => {
    expect(parseHex('#d97757')).toEqual({ r: 217, g: 119, b: 87 });
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex('d97757')).toBeNull();
    expect(parseHex('#12345')).toBeNull();
    expect(parseHex('#ggg')).toBeNull();
    expect(isValidHex('#ABCDEF')).toBe(true);
    expect(isValidHex('red')).toBe(false);
    expect(rgbToHex(217, 119, 87)).toBe('#d97757');
    expect(rgbToHex(300, -5, 16)).toBe('#ff0010');
  });

  it('converts hex <-> hsl round-trip', () => {
    expect(hexToHsl('#ff0000')).toEqual({ h: 0, s: 100, l: 50 });
    expect(hexToHsl('#00ff00')).toEqual({ h: 120, s: 100, l: 50 });
    expect(hexToHsl('#0000ff')).toEqual({ h: 240, s: 100, l: 50 });
    expect(hexToHsl('#ffffff')).toEqual({ h: 0, s: 0, l: 100 });
    expect(hexToHsl('#000000')).toEqual({ h: 0, s: 0, l: 0 });
    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(hslToHex(360, 100, 50)).toBe('#ff0000');
    expect(hslToHex(-120, 100, 50)).toBe('#0000ff');
    for (const hex of ['#d97757', '#111110', '#2f6fed', '#7aa2e3', '#f2ede4', '#161615']) {
      const hsl = hexToHsl(hex);
      expect(hslToHex(hsl.h, hsl.s, hsl.l)).toBe(hex);
    }
    expect(() => hexToHsl('nope')).toThrow(/Invalid hex/);
  });

  it('setHue replaces only the hue', () => {
    const c = setHue('#d97757', 200);
    const h = hexToHsl(c);
    expect(h.h).toBeCloseTo(200, 0);
    expect(h.s).toBeCloseTo(hexToHsl('#d97757').s, 0);
    expect(h.l).toBeCloseTo(hexToHsl('#d97757').l, 0);
    expect(setHue('#808080', 120)).toBe('#808080');
  });

  it('mixes / rgba / luminance / contrast', () => {
    expect(mixHex('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mixHex('#ffffff', '#000000', 1)).toBe('#ffffff');
    expect(mixHex('#ffffff', '#000000', 0)).toBe('#000000');
    expect(rgbaFromHex('#d97757', 0.13)).toBe('rgba(217,119,87,0.13)');
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeGreaterThan(4.4);
    expect(contrastRatio('#777777', '#ffffff')).toBeLessThan(4.6);
    expect(contrastRatio('bad', '#ffffff')).toBe(1);
  });

  it('bestInkFor picks the higher-contrast ink', () => {
    expect(bestInkFor('#d97757')).toBe('#15110e');
    expect(bestInkFor('#2f6fed')).toBe('#ffffff');
    expect(bestInkFor('#111110')).toBe('#ffffff');
    expect(contrastRatio(bestInkFor('#d97757'), '#d97757')).toBeGreaterThanOrEqual(contrastRatio('#ffffff', '#d97757'));
  });
});

describe('custom theme drafts', () => {
  it('derives panel shades, soft accent, ink and muted values', () => {
    const r = resolveThemeDraft(DARK_DRAFT);
    expect(r.mode).toBe('dark');
    expect(r.name).toBe('Ember');
    expect(r.tokens.accent).toBe('#d97757');
    expect(r.tokens.bg).toBe('#111110');
    // panel derives from bg (same hue family, lifted lightness — close to the midnight #161615)
    expect(r.tokens.panel).not.toBe('#111110');
    expect(hexToHsl(r.tokens.panel).l).toBeGreaterThan(hexToHsl('#111110').l);
    expect(hexToHsl(r.tokens.panel).l).toBeLessThan(12);
    expect(r.tokens.panel2).not.toBe(r.tokens.panel);
    expect(relativeLuminance(r.tokens.panel2)).toBeGreaterThan(relativeLuminance(r.tokens.panel));
    expect(relativeLuminance(r.tokens.elev)).toBeGreaterThan(relativeLuminance(r.tokens.panel2));
    expect(relativeLuminance(r.tokens.border)).toBeGreaterThan(relativeLuminance(r.tokens.panel));
    expect(relativeLuminance(r.tokens.border2)).toBeGreaterThan(relativeLuminance(r.tokens.border));
    expect(r.tokens.accentSoft).toMatch(/^rgba\(217,119,87,0\.13\)$/);
    expect(r.tokens.accentInk).toBe('#15110e');
    expect(r.vars['--accent']).toBe('#d97757');
    expect(r.vars['--accent-ink']).toBe('#15110e');
    expect(r.vars['--accent-soft']).toMatch(/^rgba\(/);
    for (const v of CSS_TOKEN_VARS) expect(typeof r.vars[v]).toBe('string');
    // semantic colors follow the base mode
    expect(r.tokens.ok).toBe(BUILTIN_TOKENS.midnight.ok);
  });

  it('light drafts fall back to paper tokens', () => {
    const r = resolveThemeDraft(LIGHT_DRAFT);
    expect(r.mode).toBe('light');
    expect(r.tokens.ok).toBe(BUILTIN_TOKENS.paper.ok);
    expect(r.tokens.accentInk).toBe('#ffffff');
    expect(r.tokens.accentSoft).toMatch(/^rgba\(47,111,237,0\.09\)$/);
    expect(relativeLuminance(r.tokens.panel)).toBeGreaterThan(relativeLuminance(r.tokens.bg));
    expect(relativeLuminance(r.tokens.elev)).toBeGreaterThan(relativeLuminance(r.tokens.panel));
    expect(relativeLuminance(r.tokens.border)).toBeLessThan(relativeLuminance(r.tokens.panel));
  });

  it('uses the picked surface color and the hue sliders', () => {
    const withPanel = resolveThemeDraft({ ...DARK_DRAFT, panel: '#1f1e1c' });
    expect(withPanel.tokens.panel).toBe('#1f1e1c');

    const hued = resolveThemeDraft({ ...DARK_DRAFT, accentHue: 200 });
    expect(hexToHsl(hued.tokens.accent).h).toBeCloseTo(200, 0);
    expect(hued.tokens.accent).not.toBe('#d97757');
    // bg tint: needs a bg with some saturation for its hue to be stable after rounding
    const tinted = resolveThemeDraft({ name: 'Tinted', base: 'dark', accent: '#d97757', bg: '#101a2a', ink: '#f3eee7', bgTint: 140 });
    // 8-bit rounding makes the read-back hue drift by ~1 degree
    expect(Math.abs(hexToHsl(tinted.tokens.bg).h - 140)).toBeLessThan(2);
    expect(Math.abs(hexToHsl(tinted.tokens.panel).h - 140)).toBeLessThan(2);
    expect(tinted.tokens.bg).not.toBe('#101a2a');
  });

  it('cleans names to 24 chars and falls back to Custom', () => {
    expect(cleanThemeName('  Ember  ')).toBe('Ember');
    expect(cleanThemeName('')).toBe('Custom');
    expect(cleanThemeName('x'.repeat(40))).toHaveLength(24);
    const ct = buildCustomTheme({ ...DARK_DRAFT, name: 'abcdefghijklmnopqrstuvwxyz0123456789' });
    expect(ct.name).toHaveLength(24);
    expect(ct.id).toMatch(/^custom-/);
    expect(ct.mode).toBe('dark');
    expect(ct.base).toBe('dark');
  });

  it('buildCustomTheme avoids id collisions and supports explicit ids when editing', () => {
    const a = buildCustomTheme(DARK_DRAFT, { existingIds: ['custom-abc'] });
    const b = buildCustomTheme(DARK_DRAFT, { id: 'custom-abc' });
    expect(b.id).toBe('custom-abc');
    expect(a.id).not.toBe('custom-abc');
    const already = buildCustomTheme(DARK_DRAFT, { existingIds: ['custom-abc'] });
    const again = buildCustomTheme(DARK_DRAFT, { id: already.id, existingIds: [already.id] });
    expect(again.id).toBe(already.id);
  });

  it('builds a ThemeDef from a draft for previews', () => {
    const def = themeDraftToDef({ ...DARK_DRAFT, accentHue: 30 });
    expect(def.builtin).toBe(false);
    expect(def.swatch).toEqual([def.tokens.bg, def.tokens.panel, def.tokens.accent]);
    expect(def.description).toContain('custom');
    expect(buildThemeVars(DARK_DRAFT)['--bg']).toBe('#111110');
  });

  it('reports low body-text contrast as a warning (does not block saving)', () => {
    const bad = draftContrastReport({ name: 'Bad', base: 'dark', accent: '#d97757', bg: '#222222', ink: '#333333' });
    expect(bad.warn).toBe(true);
    expect(bad.textOk).toBe(false);
    const good = draftContrastReport(DARK_DRAFT);
    expect(good.warn).toBe(false);
    expect(good.textOk).toBe(true);
  });
});

describe('theme persistence + DOM application', () => {
  it('defaults to midnight when nothing is stored', () => {
    expect(getActiveThemeId()).toBe('preset:midnight');
    const st = loadThemeState();
    expect(st.preset).toBe('midnight');
    expect(st.theme.id).toBe('midnight');
    expect(st.custom).toBeNull();
    expect(st.customs).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe('midnight');
  });

  it('selectPreset applies data-theme, persists preset:<id> and clears inline vars', () => {
    const st = selectPreset('paper');
    expect(st.preset).toBe('paper');
    expect(st.activeKey).toBe('preset:paper');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('preset:paper');
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
    expect(getThemeSnapshot().theme.id).toBe('paper');
    selectPreset('graphite');
    expect(document.documentElement.dataset.theme).toBe('graphite');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('preset:graphite');
    // unknown preset id falls back to midnight
    selectPreset('bogus');
    expect(document.documentElement.dataset.theme).toBe('midnight');
  });

  it('createCustomTheme stores, applies and selects the custom theme', () => {
    const ct = createCustomTheme(DARK_DRAFT);
    expect(ct.id).toMatch(/^custom-/);
    expect(ct.name).toBe('Ember');
    const stored = JSON.parse(localStorage.getItem(THEMES_STORAGE_KEY)!) as CustomTheme[];
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(ct.id);
    expect(stored[0].vars['--accent']).toBe('#d97757');
    expect(stored[0].vars['--accent-soft']).toMatch(/^rgba\(217,119,87,0\.13\)$/);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(`custom:${ct.id}`);
    const el = document.documentElement;
    expect(el.dataset.theme).toBe('midnight'); // dark custom sits on top of the midnight base
    expect(el.style.getPropertyValue('--accent')).toBe('#d97757');
    expect(el.style.getPropertyValue('--bg')).toBe('#111110');
    expect(el.style.getPropertyValue('--panel')).toBe(buildThemeVars(DARK_DRAFT)['--panel']);
    const st = getThemeSnapshot();
    expect(st.custom?.id).toBe(ct.id);
    expect(st.preset).toBeNull();
    expect(st.theme.id).toBe(ct.id);
    expect(st.theme.builtin).toBe(false);
    expect(st.theme.tokens.bg).toBe('#111110');
  });

  it('light custom themes sit on the paper base', () => {
    const ct = createCustomTheme(LIGHT_DRAFT);
    expect(ct.mode).toBe('light');
    const el = document.documentElement;
    expect(el.dataset.theme).toBe('paper');
    expect(el.style.colorScheme).toBe('light');
    expect(el.style.getPropertyValue('--accent')).toBe('#2f6fed');
    expect(el.style.getPropertyValue('--bg')).toBe('#f2ede4');
    expect(loadThemeState().theme.mode).toBe('light');
  });

  it('supports multiple custom themes; switching back to a preset clears inline vars', () => {
    const a = createCustomTheme(DARK_DRAFT);
    const b = createCustomTheme({ name: 'Ocean', base: 'dark', accent: '#2f6fed', bg: '#0d1420', ink: '#e6eefc' });
    expect(loadCustomThemes().map((c) => c.id)).toEqual([a.id, b.id]);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#0d1420');
    selectPreset('graphite');
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('');
    expect(document.documentElement.dataset.theme).toBe('graphite');
    setActiveTheme(`custom:${a.id}`);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#111110');
    expect(getThemeSnapshot().custom?.id).toBe(a.id);
    // unknown custom key falls back to midnight preset
    setActiveTheme('custom:missing');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('preset:midnight');
  });

  it('editing an existing custom theme updates it in place', () => {
    const a = createCustomTheme(DARK_DRAFT);
    const edited = createCustomTheme({ ...DARK_DRAFT, id: a.id, name: 'Ember II', accent: '#e07a5f' });
    expect(edited.id).toBe(a.id);
    expect(loadCustomThemes()).toHaveLength(1);
    expect(loadCustomThemes()[0].name).toBe('Ember II');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#e07a5f');
  });

  it('renameCustomTheme and deleteCustomTheme (active → fallback to midnight)', () => {
    const a = createCustomTheme(DARK_DRAFT);
    renameCustomTheme(a.id, 'Renamed');
    expect(loadCustomThemes()[0].name).toBe('Renamed');
    createCustomTheme(LIGHT_DRAFT);
    deleteCustomTheme(a.id);
    expect(loadCustomThemes().map((c) => c.name)).toEqual(['Sand']);
    expect(getActiveThemeId()).toBe(`custom:${loadCustomThemes()[0].id}`);
    const last = loadCustomThemes()[0];
    const st = deleteCustomTheme(last.id);
    expect(st.preset).toBe('midnight');
    expect(loadCustomThemes()).toEqual([]);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('preset:midnight');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('');
  });

  it('applyThemeDraft previews live without persisting; applyThemeState restores', () => {
    createCustomTheme(DARK_DRAFT);
    const savedKey = getActiveThemeId();
    const savedAccent = document.documentElement.style.getPropertyValue('--accent');
    applyThemeDraft({ name: 'Preview', base: 'light', accent: '#ff0000', bg: '#ffffff', ink: '#111111' });
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#ff0000');
    expect(getActiveThemeId()).toBe(savedKey); // nothing persisted
    expect(loadCustomThemes()).toHaveLength(1);
    applyThemeState(loadThemeState());
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(savedAccent);
    expect(document.documentElement.dataset.theme).toBe('midnight');
  });

  it('missing custom theme in storage falls back to midnight', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'custom:ghost');
    const st = loadThemeState();
    expect(st.activeKey).toBe('preset:midnight');
    expect(st.preset).toBe('midnight');
    expect(st.theme.id).toBe('midnight');
  });

  it('sanitizes corrupt storage and unsafe var values', () => {
    localStorage.setItem(THEMES_STORAGE_KEY, JSON.stringify([
      { id: 'custom-1', name: 'Ok', mode: 'dark', base: 'dark', vars: { '--accent': '#ff0000', '--bg': 'url(javascript:alert(1))', 'color': '#fff' } },
      { id: 'custom-1', name: 'Duplicate', mode: 'dark', base: 'dark', vars: {} },
      { name: 'No id', vars: {} },
      'garbage',
    ]));
    const list = loadCustomThemes();
    expect(list).toHaveLength(1);
    expect(list[0].vars).toEqual({ '--accent': '#ff0000' });
    const def = customThemeToDef(list[0]);
    expect(def.tokens.accent).toBe('#ff0000');
    expect(def.tokens.bg).toBe(BUILTIN_TOKENS.midnight.bg); // missing/invalid token falls back to base
    localStorage.setItem(THEMES_STORAGE_KEY, '{broken');
    expect(loadCustomThemes()).toEqual([]);
  });

  it('legacy bare preset id in bridge.theme is accepted', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'paper');
    expect(getActiveThemeId()).toBe('preset:paper');
  });

  it('cyclePresetTheme rotates midnight → paper → graphite → midnight', () => {
    selectPreset('midnight');
    expect(cyclePresetTheme().preset).toBe('paper');
    expect(cyclePresetTheme().preset).toBe('graphite');
    expect(cyclePresetTheme().preset).toBe('midnight');
  });
});

describe('export / import theme.json', () => {
  it('exports the active custom theme and imports it as a new custom theme', () => {
    const a = createCustomTheme(DARK_DRAFT);
    const json = exportThemeJson();
    const parsed = JSON.parse(json);
    expect(parsed.name).toBe('Ember');
    expect(parsed.mode).toBe('dark');
    expect(parsed.vars['--accent']).toBe('#d97757');
    renameCustomTheme(a.id, 'Ember'); // no-op, keeps compiler honest about exports
    const imported = importThemeJson(json);
    expect(imported.id).not.toBe(a.id);
    expect(imported.id).toMatch(/^custom-/);
    expect(imported.vars['--accent']).toBe('#d97757');
    expect(loadCustomThemes()).toHaveLength(2);
    expect(getActiveThemeId()).toBe(`custom:${imported.id}`);
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#d97757');
  });

  it('exports a built-in preset with its full tokens', () => {
    selectPreset('paper');
    const parsed = JSON.parse(exportThemeJson());
    expect(parsed.name).toBe('Paper');
    expect(parsed.mode).toBe('light');
    expect(parsed.vars['--bg']).toBe('#f2ede4');
    expect(parsed.vars['--accent']).toBe('#2f6fed');
    const imp = importThemeJson(exportThemeJson());
    expect(imp.name).toBe('Paper');
    expect(imp.mode).toBe('light');
  });

  it('accepts flat alias keys and rejects invalid files', () => {
    const imp = importThemeJson(JSON.stringify({ name: 'Flat', mode: 'light', accent: '#ff0000', bg: '#ffffff', ink: '#111111' }));
    expect(imp.mode).toBe('light');
    expect(imp.vars['--accent']).toBe('#ff0000');
    expect(imp.vars['--bg']).toBe('#ffffff');
    expect(() => importThemeJson('{not json')).toThrow(/not valid JSON/);
    expect(() => importThemeJson('[]')).toThrow(/JSON object/);
    expect(() => importThemeJson(JSON.stringify({ name: 'No colors' }))).toThrow(/no colors/);
    expect(() => importThemeJson(JSON.stringify({ name: 'Bad', vars: { '--accent': 'red' } }))).toThrow(/invalid color/);
    expect(() => importThemeJson(JSON.stringify({ name: 'Bad', vars: { '--accent': 'expression(1)' } }))).toThrow(/invalid color/);
  });

  it('applyCustomTheme stores verbatim vars and resolves missing tokens from the base', () => {
    const st = applyCustomTheme({ id: 'custom-x', name: 'Half', mode: 'light', base: 'light', vars: { '--accent': '#ff0000' } });
    expect(st.custom?.id).toBe('custom-x');
    expect(st.theme.tokens.accent).toBe('#ff0000');
    expect(st.theme.tokens.bg).toBe(BUILTIN_TOKENS.paper.bg);
    expect(st.theme.tokens.ink).toBe(BUILTIN_TOKENS.paper.ink);
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.style.getPropertyValue('--accent-soft')).toBe('');
  });
});
