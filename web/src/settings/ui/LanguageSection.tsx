/**
 * Settings → Language & region (mockup `[data-panel="language"]`).
 * `updateSettings({language})` persists the prefs and applies the locale
 * (`applySettingsEffects` → `setLocale`, `html[lang]`) immediately.
 */

import { useLocale } from '../../i18n/i18n';
import { Select } from '../../ui/Select';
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
        <Select
          ariaLabel={t('language.locale')}
          value={l.locale === 'zh-CN' ? 'zh-CN' : l.locale === 'en' ? 'en' : 'auto'}
          onChange={(v) => patch({ locale: v as LanguageSettings['locale'] })}
          options={[
            { value: 'auto', label: t('language.locale.auto') },
            { value: 'en', label: t('language.locale.en') },
            { value: 'zh-CN', label: t('language.locale.zhCN') },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('language.dateFormat')}</span>
        <Select
          ariaLabel={t('language.dateFormat')}
          value={l.dateFormat}
          onChange={(v) => patch({ dateFormat: v as DateFormatPref })}
          options={[
            { value: 'locale', label: t('language.dateFormat.locale') },
            { value: 'h24', label: t('language.dateFormat.h24') },
          ]}
        />
      </div>

      <div className="set-field">
        <span>{t('language.timeZone')}</span>
        <Select
          ariaLabel={t('language.timeZone')}
          value={l.timeZone}
          onChange={(v) => patch({ timeZone: v as TimeZonePref })}
          options={[
            { value: 'system', label: t('language.timeZone.system') },
            { value: 'utc', label: t('language.timeZone.utc') },
          ]}
        />
      </div>
    </section>
  );
}
