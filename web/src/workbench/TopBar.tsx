/**
 * Top bar (46px, docs/gui/spec.md §6 / mockup `.topbar`):
 * brand + data dir · Workspace preset cycler · search (`/`) · language toggle ·
 * theme picker button · settings gear · New message · HUMAN avatar.
 */

import { useState } from 'react';
import type { RefObject } from 'react';
import type { HealthResponse } from '../api/types';
import { actions, editNewKey, PRESETS, useAppStore } from '../core/appStore';
import { useLocale } from '../i18n/i18n';
import { BrandMark, UiIcon } from './icons';

export interface TopBarProps {
  health: HealthResponse | null;
  searchRef: RefObject<HTMLInputElement>;
  themeOpen: boolean;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export function TopBar({ health, searchRef, themeOpen, onToggleTheme, onOpenSettings }: TopBarProps) {
  const state = useAppStore();
  const { t, locale, setLocale } = useLocale();
  const [query, setQuery] = useState('');

  const cyclePreset = () => {
    const idx = (PRESETS as readonly string[]).indexOf(state.presetName);
    const next = PRESETS[(idx + 1 + PRESETS.length) % PRESETS.length];
    actions.applyPreset(next);
  };

  const submitSearch = () => {
    window.dispatchEvent(new CustomEvent('bridge:search', { detail: query.trim() }));
    actions.setSection('inbox');
  };

  const toggleLanguage = () => {
    setLocale(locale === 'en' ? 'zh-CN' : 'en');
  };

  const dataDir = health?.dataDir || 'local';

  return (
    <header className="topbar">
      <div className="brand">
        <div className="mark" aria-hidden="true">
          <BrandMark />
        </div>
        <span className="brand-name">{t('app.name')}</span>
        <span className="brand-path" title={`${t('topbar.dataDir')}: ${dataDir}`}>{dataDir}</span>
      </div>

      <button type="button" className="top-preset" title={t('topbar.presetTitle')} onClick={cyclePreset}>
        {t('topbar.workspace')} <b>{state.presetName}</b>
        <UiIcon name="chevron" />
      </button>

      <div className="spacer" />

      <div className="search" role="search">
        <UiIcon name="search" />
        <input
          ref={searchRef}
          type="text"
          enterKeyHint="search"
          value={query}
          placeholder={t('topbar.searchPlaceholder')}
          title={t('topbar.searchTitle')}
          aria-label={t('topbar.search')}
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitSearch();
            } else if (e.key === 'Escape') {
              setQuery('');
              e.currentTarget.blur();
            }
          }}
        />
        <kbd>/</kbd>
      </div>

      <button type="button" className="lang-btn" title={t('topbar.languageTitle')} aria-label={t('topbar.language')} onClick={toggleLanguage}>
        {locale === 'zh-CN' ? t('topbar.langZh') : t('topbar.langEn')}
        <UiIcon name="chevron" />
      </button>

      <button
        type="button"
        className={`icon-btn${themeOpen ? ' on' : ''}`}
        data-bridge-theme-btn="1"
        title={t('topbar.theme')}
        aria-label={t('topbar.theme')}
        aria-haspopup="dialog"
        aria-expanded={themeOpen}
        onClick={onToggleTheme}
      >
        <UiIcon name="theme" />
      </button>

      <button type="button" className="icon-btn" title={t('topbar.settings')} aria-label={t('topbar.settings')} onClick={onOpenSettings}>
        <UiIcon name="gear" />
      </button>

      <button type="button" className="primary" title={t('topbar.newMessageTitle')} onClick={() => actions.openView(editNewKey())}>
        <UiIcon name="plus" />
        {t('topbar.newMessage')}
      </button>

      <div className="avatar" title={t('topbar.humanTitle')}>{t('topbar.human').slice(0, 2)}</div>
    </header>
  );
}
