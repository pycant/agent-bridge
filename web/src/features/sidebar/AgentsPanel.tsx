/**
 * AgentsPanel — full roster (all snapshot agents incl. retired + virtual
 * HUMAN row) for the sidebar (§7.1b).
 *
 * Row click toggles the shared agent filter (Inbox list) AND opens (or focuses)
 * the agent's `agent:<code>` detail tab. Agent and project filters are mutually
 * exclusive (see filterStore).
 */

import { useMemo } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import { formatTime, useLocale, type Locale, type TranslateFn } from '../../i18n/i18n';
import { AgentAvatar } from './AgentAvatar';
import { buildAgentRows, groupAgentRowsByPlatform, type AgentRow } from './agentsModel';
import { setAgentFilter, useSidebarFilter } from './filterStore';
import { ExpandIcon } from './icons';
import { useTriggerSnapshot } from '../trigger/triggerStore';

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
  const triggerSnap = useTriggerSnapshot();
  const routeLabelByAgent = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of triggerSnap?.routes ?? []) if (r.label && r.label !== r.agent) m.set(r.agent, r.label);
    return m;
  }, [triggerSnap]);
  const rows = useMemo(() => buildAgentRows(snapshot), [snapshot]);
  const groups = useMemo(() => groupAgentRowsByPlatform(rows), [rows]);

  const activateAgent = (code: string) => {
    setAgentFilter(code, true);
    actions.openView(`agent:${encodeURIComponent(code)}`);
  };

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
          groups.map((group) => (
            <div
              key={group.platform || 'none'}
              className="ag-group"
              data-testid={`ag-group-${group.platform || 'none'}`}
              data-platform={group.platform}
            >
              <div className="ag-group-head">
                <span className={`pf-badge${group.platform ? '' : ' none'}`} title={t('agents.platform')}>
                  {group.platform || t('agents.platformNone')}
                </span>
                <span className="ag-group-count">{group.rows.length}</span>
                {group.unread > 0 ? <span className="ag-group-unread" title={t('agents.unreadCount', { n: group.unread })}>{group.unread}</span> : null}
              </div>
              {group.rows.map((row) => {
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
                    data-platform={row.platform}
                    data-testid={`ag-row-${row.code}`}
                    title={locale.startsWith('zh') ? '点击：打开该 Agent 详情标签并过滤 Inbox（再次点击取消过滤）' : 'Click: open agent detail tab and filter Inbox (click again to clear filter)'}
                    onClick={() => activateAgent(row.code)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        activateAgent(row.code);
                      }
                    }}
                  >
                    <AgentAvatar row={row} />
                    <div className="ag-info">
                      <div className="ag-name">{row.name}<code>{row.human ? t('agents.humanCode') : row.code}</code></div>
                      <div className="ag-sub">
                        {routeLabelByAgent.get(row.code) ? <span className="wt-label-badge" data-testid={`ag-label-${row.code}`} title="角色名称映射">{routeLabelByAgent.get(row.code)}</span> : null}
                        {!row.human ? (
                          <span className={`pf-badge sm${row.platform ? '' : ' none'}`} title={t('agents.platform')}>{row.platform || t('agents.platformNone')}</span>
                        ) : null}
                        {agentSubtitle(row, locale, t)}
                      </div>
                    </div>
                    <span className="ag-role">{role}</span>
                    {row.unread > 0 ? <span className="ag-unread" title={t('agents.unreadCount', { n: row.unread })}>{row.unread}</span> : null}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
      {filter.agent ? <div className="side-note tiny" data-testid="agents-filter-note">{`${t('sidebar.filtersInbox')} · ${filter.agent}`}</div> : null}
    </>
  );
}
