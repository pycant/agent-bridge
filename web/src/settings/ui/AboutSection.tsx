/**
 * Settings → About (mockup `[data-panel="about"]`): version, license, scope,
 * source of truth, data directory and mock-backend state.
 */

import type { HealthResponse } from '../../api/types';
import { useAppStore } from '../../core/appStore';
import { useLocale } from '../../i18n/i18n';

export interface AboutSectionProps {
  health: HealthResponse | null;
}

export function AboutSection({ health }: AboutSectionProps) {
  const { t } = useLocale();
  const state = useAppStore();
  const version = health?.version || '1.0.0';
  const dataDir = health?.dataDir || 'local';
  const mock = state.refreshState.mock;

  const rows: { label: string; value: string }[] = [
    { label: t('about.version'), value: version },
    { label: t('about.license'), value: 'MIT' },
    { label: t('about.scope'), value: t('about.scopeValue') },
    { label: t('about.source'), value: t('about.sourceValue') },
    { label: t('about.dataDir'), value: dataDir },
    { label: t('about.mock'), value: mock ? t('about.mockOn') : t('about.mockOff') },
  ];

  return (
    <section data-panel-inner="about">
      <h3 className="set-h">{t('about.title')}</h3>
      <p className="set-sub">{t('about.body', { version })}</p>

      {rows.map((r) => (
        <div className="set-row" key={r.label}>
          <div className="info">
            <b>{r.label}</b>
            <small className={/[/\\]/.test(r.value) ? 'mono' : undefined}>{r.value}</small>
          </div>
        </div>
      ))}

      {mock ? (
        <div className="banner warn" style={{ marginTop: 10 }}>
          <div className="grow">{t('mock.note')}</div>
        </div>
      ) : null}
    </section>
  );
}
