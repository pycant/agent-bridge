/**
 * Settings → Language & region (mockup `[data-panel="language"]`).
 * `updateSettings({language})` persists the prefs and applies the locale
 * (`applySettingsEffects` → `setLocale`, `html[lang]`) immediately.
 */

import { useLocale } from '../../i18n/i18n';
import {
  updateSettings,
  useSettings,
  type DateFormatPref,
  type LanguageSettings,
  type TimeZonePref,
} from '../settingsStore';

export function LanguageSection() {
  const { t } = useLocale();
  const settings = useSettings();
  const l = settings.language;
  const patch = (p: Partial<LanguageSettings>) => updateSettings({ language: p });

  return (
    <section data-panel-inner="language">
      <h3 className="set-h">{t('language.title')}</h3>
      <p className="set-sub">{t('language.sub')}</p>

      <div className="set-field">
        <span>{t('language.locale')}</span>
        <select
          aria-label={t('language.locale')}
          value={l.locale === 'zh-CN' ? 'zh-CN' : l.locale === 'en' ? 'en' : 'auto'}
          onChange={(e) => patch({ locale: e.target.value as LanguageSettings['locale'] })}
        >
          <option value="auto">{t('language.locale.auto')}</option>
          <option value="en">{t('language.locale.en')}</option>
          <option value="zh-CN">{t('language.locale.zhCN')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('language.dateFormat')}</span>
        <select
          aria-label={t('language.dateFormat')}
          value={l.dateFormat}
          onChange={(e) => patch({ dateFormat: e.target.value as DateFormatPref })}
        >
          <option value="locale">{t('language.dateFormat.locale')}</option>
          <option value="h24">{t('language.dateFormat.h24')}</option>
        </select>
      </div>

      <div className="set-field">
        <span>{t('language.timeZone')}</span>
        <select
          aria-label={t('language.timeZone')}
          value={l.timeZone}
          onChange={(e) => patch({ timeZone: e.target.value as TimeZonePref })}
        >
          <option value="system">{t('language.timeZone.system')}</option>
          <option value="utc">{t('language.timeZone.utc')}</option>
        </select>
      </div>
    </section>
  );
}
