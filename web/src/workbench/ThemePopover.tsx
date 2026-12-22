/**
 * Theme popover (docs/gui/spec.md §8.1, mockup `.theme-pop`):
 *  - horizontal card row: 3 built-in presets + custom themes (same 72px card style)
 *    + dashed `+ Custom` card; clicking a card applies it (`setActiveTheme`);
 *  - `+` opens the editor: name (≤ THEME_NAME_MAX), Base Dark|Light, 4 color inputs
 *    (Accent / Background / Surface / Text), Accent hue + Background tint sliders,
 *    live preview via `previewThemeDraft`; Cancel restores the active theme
 *    (`applyThemeState`); Save builds via `buildCustomTheme` + `applyCustomTheme`
 *    (new card appears before `+`); custom cards have a small `×` delete
 *    (`deleteCustomTheme`); Export copies the draft as `theme.json`.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { actions } from '../core/appStore';
import {
  BUILTIN_THEMES,
  THEME_NAME_MAX,
  applyCustomTheme,
  applyThemeState,
  buildCustomTheme,
  customThemeToDef,
  deleteCustomTheme,
  draftContrastReport,
  hexToHsl,
  isValidHex,
  previewThemeDraft,
  resolveThemeDraft,
  setActiveTheme,
  setHue,
  useThemeState,
  type CustomTheme,
  type ThemeDraft,
  type ThemeMode,
} from '../core/theme';
import { useLocale } from '../i18n/i18n';
import { UiIcon } from './icons';

const HEX6 = /^#[0-9a-fA-F]{6}$/;

function hex6(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && HEX6.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function hueOf(value: string | undefined, fallback: number): number {
  if (!isValidHex(value)) return fallback;
  try {
    return Math.round(hexToHsl(String(value).trim()).h);
  } catch {
    return fallback;
  }
}

export interface ThemePopoverProps {
  onClose: () => void;
}

export function ThemePopover({ onClose }: ThemePopoverProps) {
  const themeState = useThemeState();
  const { t } = useLocale();
  const popRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ThemeDraft>({ name: '', base: 'dark', accent: '#d97757', bg: '#111110', panel: '#161615', ink: '#f3eee7' });

  /* live preview while editing; restore the persisted theme on cancel/unmount */
  useEffect(() => {
    if (editing) previewThemeDraft(draft);
  }, [editing, draft]);
  useEffect(() => () => { applyThemeState(); }, []);

  /* outside click closes (the topbar theme button toggles itself) */
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (popRef.current && target && typeof target.closest === 'function' && popRef.current.contains(target)) return;
      if (target && typeof target.closest === 'function' && target.closest('[data-bridge-theme-btn]')) return;
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, []);

  const activeKey = themeState.activeKey;

  const pickPreset = (id: string) => {
    setEditing(false);
    setActiveTheme(`preset:${id}`);
  };

  const pickCustom = (ct: CustomTheme) => {
    setEditing(false);
    setActiveTheme(`custom:${ct.id}`);
  };

  const removeCustom = (ct: CustomTheme) => {
    setEditing(false);
    deleteCustomTheme(ct.id);
    actions.setToast(t('theme.deleted'), 'info');
  };

  const openEditor = () => {
    const theme = themeState.theme;
    setDraft({
      name: '',
      base: theme.mode,
      accent: hex6(theme.tokens.accent, '#d97757'),
      bg: hex6(theme.tokens.bg, '#111110'),
      panel: hex6(theme.tokens.panel, '#161615'),
      ink: hex6(theme.tokens.ink, '#f3eee7'),
    });
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    applyThemeState();
  };

  const saveTheme = () => {
    const fallbackName = `${t('theme.defaultName')} ${themeState.customs.length + 1}`;
    const named: ThemeDraft = { ...draft, name: draft.name.trim() ? draft.name : fallbackName };
    const ct = buildCustomTheme(named, { existingIds: themeState.customs.map((c) => c.id) });
    applyCustomTheme(ct);
    setEditing(false);
    actions.setToast(t('theme.saved'), 'ok');
  };

  const exportDraft = () => {
    try {
      const r = resolveThemeDraft(draft);
      const json = JSON.stringify({ name: r.name, mode: r.mode, base: r.mode, vars: r.vars }, null, 2);
      void navigator.clipboard?.writeText(json)?.catch(() => {});
      actions.setToast(t('common.copied'), 'ok');
    } catch {
      /* clipboard unavailable */
    }
  };

  const accentHueNow = draft.accentHue !== undefined ? draft.accentHue : hueOf(draft.accent, 18);
  const bgTintNow = draft.bgTint !== undefined ? draft.bgTint : hueOf(draft.bg, 30);

  const contrast = useMemo(() => {
    try {
      return draftContrastReport(draft);
    } catch {
      return null;
    }
  }, [draft]);

  const onCardKey = (e: ReactKeyboardEvent<HTMLDivElement>, fn: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  };

  return (
    <div className="theme-pop" ref={popRef} role="dialog" aria-label={t('theme.title')}>
      <div className="pop-title">
        <span>{t('theme.title')}</span>
        <span className="tiny">{t('theme.savedLocally')}</span>
      </div>

      <div className="theme-cards">
        {BUILTIN_THEMES.map((theme) => {
          const on = activeKey === `preset:${theme.id}`;
          const descKey = `theme.builtin.${theme.id}.desc`;
          const desc = t(descKey as 'theme.builtin.midnight.desc');
          const pick = () => pickPreset(theme.id);
          return (
            <div
              key={theme.id}
              className={`tcard${on ? ' on' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              data-pick={theme.id}
              title={`${theme.name} · ${desc}`}
              onClick={pick}
              onKeyDown={(e) => onCardKey(e, pick)}
            >
              <span className="swatch">
                <i style={{ background: theme.swatch[0] }} />
                <i style={{ background: theme.swatch[1] }} />
                <i style={{ background: theme.swatch[2] }} />
              </span>
              <span className="tname">{theme.name}</span>
              <span className="tmode">{desc}</span>
            </div>
          );
        })}

        {themeState.customs.map((ct) => {
          const def = customThemeToDef(ct);
          const on = activeKey === `custom:${ct.id}`;
          const pick = () => pickCustom(ct);
          return (
            <div
              key={ct.id}
              className={`tcard${on ? ' on' : ''}`}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              data-custom-id={ct.id}
              title={`${ct.name} · ${t('theme.mode.custom')} ${ct.mode}`}
              onClick={pick}
              onKeyDown={(e) => onCardKey(e, pick)}
            >
              <span className="swatch">
                <i style={{ background: def.swatch[0] }} />
                <i style={{ background: def.swatch[1] }} />
                <i style={{ background: def.swatch[2] }} />
              </span>
              <span className="tname">{ct.name}</span>
              <span className="tmode">{t('theme.mode.custom')} · {ct.mode}</span>
              <button
                type="button"
                className="tcard-del"
                data-delete-theme={ct.id}
                title={t('theme.delete')}
                aria-label={`${t('theme.delete')} ${ct.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeCustom(ct);
                }}
              >
                ×
              </button>
            </div>
          );
        })}

        <div
          className={`tcard addcard${editing ? ' on' : ''}`}
          role="button"
          tabIndex={0}
          data-add-theme="1"
          aria-label={t('theme.addTitle')}
          title={t('theme.addTitle')}
          onClick={openEditor}
          onKeyDown={(e) => onCardKey(e, openEditor)}
        >
          <UiIcon name="plus" />
          <span>{t('theme.addCard')}</span>
        </div>
      </div>

      {editing ? (
        <div className="theme-editor">
          <div className="te-head">
            <span>{t('theme.newTheme')}</span>
            <span className="tiny">{t('theme.previewLive')}</span>
          </div>

          <label className="te-row">
            <span>{t('theme.name')}</span>
            <input
              type="text"
              value={draft.name}
              maxLength={THEME_NAME_MAX}
              placeholder={t('theme.namePlaceholder')}
              spellCheck={false}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>

          <div className="te-row">
            <span>{t('theme.base')}</span>
            <div className="seg-mini" role="group" aria-label={t('theme.base')}>
              {(['dark', 'light'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={draft.base === mode ? 'on' : ''}
                  aria-pressed={draft.base === mode}
                  onClick={() => setDraft({ ...draft, base: mode })}
                >
                  {mode === 'dark' ? t('theme.baseDark') : t('theme.baseLight')}
                </button>
              ))}
            </div>
            <span className="tiny">{t('theme.colorsFollowMode')}</span>
          </div>

          <div className="custom-grid">
            <label className="cfield">
              <input
                type="color"
                value={hex6(draft.accent, '#d97757')}
                onChange={(e) => setDraft({ ...draft, accent: e.target.value, accentHue: undefined })}
              />
              {t('theme.accent')}
            </label>
            <label className="cfield">
              <input
                type="color"
                value={hex6(draft.bg, '#111110')}
                onChange={(e) => setDraft({ ...draft, bg: e.target.value, bgTint: undefined })}
              />
              {t('theme.background')}
            </label>
            <label className="cfield">
              <input
                type="color"
                value={hex6(draft.panel, '#161615')}
                onChange={(e) => setDraft({ ...draft, panel: e.target.value, bgTint: undefined })}
              />
              {t('theme.surface')}
            </label>
            <label className="cfield">
              <input
                type="color"
                value={hex6(draft.ink, '#f3eee7')}
                onChange={(e) => setDraft({ ...draft, ink: e.target.value })}
              />
              {t('theme.text')}
            </label>
          </div>

          <label className="te-slider">
            <span>{t('theme.accentHue')}</span>
            <input
              type="range"
              min={0}
              max={360}
              step={1}
              value={accentHueNow}
              onChange={(e) => {
                const h = Number(e.target.value);
                const base = hex6(draft.accent, '#d97757');
                setDraft({ ...draft, accentHue: h, accent: isValidHex(base) ? setHue(base, h) : base });
              }}
            />
            <em>{accentHueNow}°</em>
          </label>

          <label className="te-slider">
            <span>{t('theme.bgTint')}</span>
            <input
              type="range"
              min={0}
              max={360}
              step={1}
              value={bgTintNow}
              onChange={(e) => {
                const h = Number(e.target.value);
                setDraft({ ...draft, bgTint: h });
              }}
            />
            <em>{bgTintNow}°</em>
          </label>

          {contrast ? (
            <p className={`theme-contrast ${contrast.warn ? 'warn' : 'ok'}`}>
              {contrast.warn
                ? t('theme.contrastWarn', { ratio: contrast.textOnBg.toFixed(2) })
                : t('theme.contrastOk', { ratio: contrast.textOnBg.toFixed(2) })}
            </p>
          ) : null}

          <div className="pop-actions">
            <button type="button" className="ghost" title={t('theme.export')} onClick={exportDraft}>{t('theme.export')}</button>
            <span className="spacer" />
            <button type="button" className="ghost" data-cancel-theme="1" onClick={cancelEdit}>{t('theme.cancel')}</button>
            <button type="button" className="primary" data-save-theme="1" onClick={saveTheme}>{t('theme.save')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
