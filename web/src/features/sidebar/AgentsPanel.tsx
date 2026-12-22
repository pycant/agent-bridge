/**
 * AgentsPanel — full roster (all snapshot agents incl. retired + virtual
 * HUMAN row) for the sidebar (§7.1b).
 *
 * Row click toggles the shared agent filter (Inbox list); the selected row is
 * accent-highlighted while `filter.agent === code`. Agent and project filters
 * are mutually exclusive (see filterStore).
 */

import { useMemo } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import { formatTime, useLocale, type Locale, type TranslateFn } from '../../i18n/i18n';
import { AgentAvatar } from './AgentAvatar';
import { buildAgentRows, type AgentRow } from './agentsModel';
import { setAgentFilter, useSidebarFilter } from './filterStore';
import { ExpandIcon } from './icons';

export function agentSubtitle(row: AgentRow, locale: Locale, t: TranslateFn): string {
  if (row.human) return t('agents.humanSub');
  const parts: string[] = [];
  if (row.retired) parts.push(t('agents.retired'));
  else parts.push(row.manager ? t('agents.manager', { name: row.manager }) : t('agents.managerNone'));
  const seen = row.lastSeenAt ? formatTime(row.lastSeenAt, locale) : '';
  if (seen) parts.push(t('agents.lastSeen', { time: seen }));
  return parts.join(' · ');
}

export function AgentsPanel() {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const filter = useSidebarFilter();
  const rows = useMemo(() => buildAgentRows(snapshot), [snapshot]);

  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('sidebar.agents')}</span>
        <span className="pill-count" data-testid="agents-count">{rows.length}</span>
        <div className="spacer" />
        <button
          type="button"
          className="icon-btn expand-btn"
          title={t('agents.expandTitle')}
          aria-label={t('agents.expandTitle')}
          data-testid="agents-expand"
          onClick={() => actions.openView('agents')}
        >
          <ExpandIcon />
        </button>
      </div>
      <p className="sv-sub">{t('agents.subtitle')}</p>
      <div className="sv-scroll" data-testid="agents-list">
        {!snapshot ? (
          <div className="side-empty"><div className="se-title">{t('common.loading')}</div></div>
        ) : (
          rows.map((row) => {
            const active = filter.agent === row.code;
            const role = row.human ? t('agents.humanRole') : (row.role || t('agents.roleNone'));
            return (
              <div
                key={row.code}
                className={`ag-row${active ? ' on' : ''}${row.retired ? ' is-retired' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={active}
                data-agent={row.code}
                data-testid={`ag-row-${row.code}`}
                onClick={() => setAgentFilter(row.code, true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setAgentFilter(row.code, true);
                  }
                }}
              >
                <AgentAvatar row={row} />
                <div className="ag-info">
                  <div className="ag-name">{row.name}<code>{row.human ? t('agents.humanCode') : row.code}</code></div>
                  <div className="ag-sub">{agentSubtitle(row, locale, t)}</div>
                </div>
                <span className="ag-role">{role}</span>
                {row.unread > 0 ? <span className="ag-unread" title={t('agents.unreadCount', { n: row.unread })}>{row.unread}</span> : null}
              </div>
            );
          })
        )}
      </div>
      {filter.agent ? <div className="side-note tiny" data-testid="agents-filter-note">{`${t('sidebar.filtersInbox')} · ${filter.agent}`}</div> : null}
    </>
  );
}
