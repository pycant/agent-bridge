/**
 * Settings → Appearance & typography (mockup `[data-panel="appearance"]`).
 * Every control writes through `updateSettings({appearance})`; the store applies
 * `--ui-fs` / `--body-fs` / `--body-lh`, `data-ui-font`, `data-density`,
 * `data-reduce-motion` + body classes live, so the workspace behind previews it.
 */

import { useLocale } from '../../i18n/i18n';
import {
  APPEARANCE_RANGES,
  resetSettings,
  updateSettings,
  useSettings,
  type AppearanceSettings,
  type BodyFont,
  type Density,
  type ReduceMotion,
  type UiFont,
} from '../settingsStore';

export interface AppearanceSectionProps {
  onOpenTheme: () => void;
}

export function AppearanceSection({ onOpenTheme }: AppearanceSectionProps) {
  const { t } = useLocale();
  const settings = useSettings();
  const a = settings.appearance;
  const patch = (p: Partial<AppearanceSettings>) => updateSettings({ appearance: p });

  return (
    <section data-panel-inner="appearance">
      <h3 className="set-h">{t('appearance.title')}</h3>
      <p className="set-sub">{t('appearance.sub')}</p>

      <div className="set-field">
        <span>{t('appearance.density')}</span>
        <select
          aria-label={t('appearance.density')}
          value={a.density}
          onChange={(e) => patch({ density: e.target.value as Density })}
        >
          <option value="comfortable">{t('appearance.density.comfortable')}</option>
          <option value="compact">{t('appearance.density.compact')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('appearance.uiFont')}</span>
        <select
          aria-label={t('appearance.uiFont')}
          value={a.uiFont}
          onChange={(e) => patch({ uiFont: e.target.value as UiFont })}
        >
          <option value="inter">{t('appearance.uiFont.inter')}</option>
          <option value="segoe">{t('appearance.uiFont.segoe')}</option>
          <option value="system">{t('appearance.uiFont.system')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('appearance.uiFontSize')}</span>
        <span className="set-range">
          <input
            type="range"
            aria-label={t('appearance.uiFontSize')}
            min={APPEARANCE_RANGES.uiFontSize.min}
            max={APPEARANCE_RANGES.uiFontSize.max}
            step={APPEARANCE_RANGES.uiFontSize.step}
            value={a.uiFontSize}
            onChange={(e) => patch({ uiFontSize: Number(e.target.value) })}
          />
          <em>{a.uiFontSize}px</em>
        </span>
      </div>

      <div className="set-field">
        <span>{t('appearance.bodyFont')}</span>
        <select
          aria-label={t('appearance.bodyFont')}
          value={a.bodyFont}
          onChange={(e) => patch({ bodyFont: e.target.value as BodyFont })}
        >
          <option value="mono">{t('appearance.bodyFont.mono')}</option>
          <option value="sans">{t('appearance.bodyFont.sans')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('appearance.bodyFontSize')}</span>
        <span className="set-range">
          <input
            type="range"
            aria-label={t('appearance.bodyFontSize')}
            min={APPEARANCE_RANGES.bodyFontSize.min}
            max={APPEARANCE_RANGES.bodyFontSize.max}
            step={APPEARANCE_RANGES.bodyFontSize.step}
            value={a.bodyFontSize}
            onChange={(e) => patch({ bodyFontSize: Number(e.target.value) })}
          />
          <em>{a.bodyFontSize}px</em>
        </span>
      </div>

      <div className="set-field">
        <span>{t('appearance.lineHeight')}</span>
        <span className="set-range">
          <input
            type="range"
            aria-label={t('appearance.lineHeight')}
            min={APPEARANCE_RANGES.lineHeight.min}
            max={APPEARANCE_RANGES.lineHeight.max}
            step={APPEARANCE_RANGES.lineHeight.step}
            value={a.lineHeight}
            onChange={(e) => patch({ lineHeight: Math.round(Number(e.target.value) * 100) / 100 })}
          />
          <em>{a.lineHeight.toFixed(2)}</em>
        </span>
      </div>

      <div className="set-field">
        <span>{t('appearance.reduceMotion')}</span>
        <select
          aria-label={t('appearance.reduceMotion')}
          value={a.reduceMotion}
          onChange={(e) => patch({ reduceMotion: e.target.value as ReduceMotion })}
        >
          <option value="system">{t('appearance.reduceMotion.system')}</option>
          <option value="always">{t('appearance.reduceMotion.always')}</option>
        </select>
      </div>

      <div className="set-actions">
        <button type="button" className="ghost" data-open-theme="1" onClick={onOpenTheme}>
          {t('appearance.themeOpen')}
        </button>
        <button type="button" className="ghost" data-reset-typography="1" onClick={() => resetSettings('appearance')}>
          {t('appearance.resetTypography')}
        </button>
      </div>
    </section>
  );
}
