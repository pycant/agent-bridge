/**
 * Status bar (26px, mockup `.statusbar`): host address · data dir · agents /
 * conversations / groups counts · active theme · mock badge when in demo mode.
 */

import type { HealthResponse } from '../api/types';
import { useAppStore } from '../core/appStore';
import { useThemeState } from '../core/theme';
import { useLocale } from '../i18n/i18n';
import { TriggerStatusPill } from './TriggerStatusPill';
import { TriggerAutoOpenWatcher } from '../features/trigger/TriggerAutoOpenWatcher';
import '../features/trigger/trigger.css';

export interface StatusBarProps {
  health: HealthResponse | null;
}

export function StatusBar({ health }: StatusBarProps) {
  const state = useAppStore();
  const theme = useThemeState();
  const { t } = useLocale();

  const host = typeof location !== 'undefined' && location.host ? location.host : '127.0.0.1';
  const agents = state.snapshot?.agents.length ?? 0;
  const conversations = state.snapshot?.conversations.length ?? 0;
  const dataDir = health?.dataDir || 'local';
  const themeName = String(theme.theme.name || theme.theme.id || '').toLowerCase();

  return (
    <footer className="statusbar">
      <span className="live" title={t('statusbar.live')}>● {host}</span>
      <span className="sb-item" title={`${t('topbar.dataDir')}: ${dataDir}`}>data {dataDir}</span>
      <span className="sb-item">{t('statusbar.agents', { n: agents })} · {t('statusbar.conversations', { n: conversations })}</span>
      <span>{t('statusbar.groups', { n: state.groups.length })}</span>
      <span className="sb-item" title={t('topbar.theme')}>{t('statusbar.theme', { name: themeName })}</span>
      {state.refreshState.mock ? <span className="badge sb-mock">{t('mock.badge')}</span> : null}
      <TriggerStatusPill />
      <TriggerAutoOpenWatcher />
      <span className="spacer" />
      {state.refreshState.lastRefreshAt ? (
        <span className="sb-item">{t('statusbar.updated', { time: new Date(state.refreshState.lastRefreshAt).toTimeString().slice(0, 5) })}</span>
      ) : null}
    </footer>
  );
}
