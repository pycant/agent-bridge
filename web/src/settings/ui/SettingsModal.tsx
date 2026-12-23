/**
 * Settings modal (docs/gui/spec.md §8.3, mockup `#settingsModal`): 744×524 centered
 * dialog with a 6-section left nav (Appearance & typography · Language & region ·
 * Candidate ranking · Views & plugins · Workspace & behavior · About), close X,
 * overlay click + Esc close. Each section persists through `settingsStore` /
 * `savedViews` / plugins APIs and previews live.
 */

import { useEffect, useRef, useState } from 'react';
import type { HealthResponse } from '../../api/types';
import { useLocale } from '../../i18n/i18n';
import { AppearanceSection } from './AppearanceSection';
import { LanguageSection } from './LanguageSection';
import { CandidatesSection } from './CandidatesSection';
import { PluginsSection } from './PluginsSection';
import { WorkspaceSection } from './WorkspaceSection';
import { DataSection } from './DataSection';
import { AboutSection } from './AboutSection';
import './settings.css';

/** The six Settings panels (the four persisted settings sections + Views & plugins + About). */
export type SettingsPanelId = 'appearance' | 'language' | 'candidates' | 'plugins' | 'workspace' | 'data' | 'about';

export const SETTINGS_SECTIONS: SettingsPanelId[] = ['appearance', 'language', 'candidates', 'plugins', 'workspace', 'data', 'about'];

export function isSettingsSection(value: unknown): value is SettingsPanelId {
  return typeof value === 'string' && (SETTINGS_SECTIONS as string[]).includes(value);
}

const NAV_KEYS = {
  appearance: 'settings.nav.appearance',
  language: 'settings.nav.language',
  candidates: 'settings.nav.candidates',
  plugins: 'settings.nav.plugins',
  workspace: 'settings.nav.workspace',
  data: 'settings.nav.data',
  about: 'settings.nav.about',
} as const;

export interface SettingsModalProps {
  initialSection: SettingsPanelId;
  onSectionChange: (section: SettingsPanelId) => void;
  onClose: () => void;
  /** close the modal and open the theme popover ("Open theme picker →") */
  onOpenTheme: () => void;
  health: HealthResponse | null;
}

export function SettingsModal({ initialSection, onSectionChange, onClose, onOpenTheme, health }: SettingsModalProps) {
  const { t } = useLocale();
  const [section, setSection] = useState<SettingsPanelId>(() => (isSettingsSection(initialSection) ? initialSection : 'appearance'));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /* Esc closes the modal (capture phase so it wins over other Esc handlers) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const select = (next: SettingsPanelId) => {
    setSection(next);
    onSectionChange(next);
  };

  return (
    <div
      className="modal"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-win" role="dialog" aria-modal="true" aria-label={t('settings.title')}>
        <div className="modal-head">
          <span>{t('settings.title')}</span>
          <button
            type="button"
            className="x"
            data-close-settings="1"
            title={t('settings.close')}
            aria-label={t('settings.close')}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="modal-body">
          <nav className="set-nav" aria-label={t('settings.title')}>
            {SETTINGS_SECTIONS.map((s) => (
              <button
                key={s}
                type="button"
                data-set={s}
                className={s === section ? 'on' : ''}
                aria-current={s === section ? 'page' : undefined}
                onClick={() => select(s)}
              >
                {t(NAV_KEYS[s])}
              </button>
            ))}
          </nav>
          <div className="set-content" data-panel={section}>
            {section === 'appearance' ? <AppearanceSection onOpenTheme={onOpenTheme} /> : null}
            {section === 'language' ? <LanguageSection /> : null}
            {section === 'candidates' ? <CandidatesSection /> : null}
            {section === 'plugins' ? <PluginsSection dataDir={health?.dataDir} /> : null}
            {section === 'workspace' ? <WorkspaceSection onClose={onClose} /> : null}
            {section === 'data' ? <DataSection health={health} /> : null}
            {section === 'about' ? <AboutSection health={health} /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
