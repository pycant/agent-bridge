/**
 * AgentsView — expanded Agents tab view (§7.1d).
 *
 * Left: roster card (all snapshot agents incl. retired + virtual HUMAN;
 * initials + status dot, name + code, role / manager, unread pill; single
 * select). Right: detail card for the selected identity — big avatar, name /
 * code, role · status · manager, unread pill, meta grid (Runtime / model,
 * Scopes, Registered, Last seen, Sent, Received), Top peers bars normalized to
 * the largest count, actions `Filter Inbox` (switch sidebar to Inbox + agent
 * filter) and `Open latest mail` (open `mail:<conv>` in this group), plus the
 * unread / retired note.
 */

import { useMemo, useState } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { formatDateTime, formatTime, useLocale } from '../../i18n/i18n';
import { AgentAvatar } from '../sidebar/AgentAvatar';
import { buildAgentRows, groupAgentRowsByPlatform, peerBarPct, type AgentRow } from '../sidebar/agentsModel';
import { setAgentFilter } from '../sidebar/filterStore';
import { openMailInView } from './nav';

const STATUS_COLOR: Record<string, string> = {
  active: 'var(--ok)',
  idle: 'var(--warn)',
  blocked: 'var(--danger)',
  done: 'var(--faint)',
  retired: 'var(--faint)',
};

export function AgentsView({ viewKey }: ViewProps) {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const [showRetired, setShowRetired] = useState(true);
  const [selected, setSelected] = useState('studio-dev');

  const rows = useMemo(() => buildAgentRows(snapshot), [snapshot]);
  const shownRows = useMemo(() => (showRetired ? rows : rows.filter((r) => !r.retired)), [rows, showRetired]);
  const groups = useMemo(() => groupAgentRowsByPlatform(shownRows), [shownRows]);
  const current: AgentRow | null = shownRows.find((r) => r.code === selected) ?? shownRows[0] ?? rows[0] ?? null;

  const filterInbox = () => {
    if (!current) return;
    setAgentFilter(current.code, false);
    actions.setSidebarVisible(true);
    actions.setSection('inbox');
  };

  const statusOf = (r: AgentRow) => r.status || 'active';
  const roleOf = (r: AgentRow) => (r.human ? t('agents.humanRole') : (r.role || t('agents.roleNone')));
  const agvSub = (r: AgentRow) => {
    if (r.human) return `${t('agents.humanRole')} · ${t('agents.humanSub')}`;
    const role = r.role || t('agents.roleNone');
    if (r.retired) return `${role} · ${t('agents.retired')}`;
    return `${role} · ${r.manager ? t('agents.manager', { name: r.manager }) : t('agents.managerNone')}`;
  };

  const runtimeModel = current
    ? current.human
      ? t('agents.humanSub')
      : `${current.runtime || '—'} · ${current.model || '—'}`
    : '—';
  const scopesText = current ? (current.human ? 'all' : current.scopes.join(', ') || '—') : '—';
  const registeredText = current && !current.human && current.registeredAt ? formatDateTime(current.registeredAt, { locale }) : '—';
  const lastSeenText = current
    ? current.human
      ? t('time.justNow')
      : current.lastSeenAt
        ? formatTime(current.lastSeenAt, locale)
        : '—'
    : '—';
  const peers = current?.peers ?? [];
  const peerMax = peers[0]?.count ?? 0;

  return (
    <div className="sidebar-view" data-testid="agents-view">
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('views.kicker')}</div>
          <h2>{t('sidebar.agents')}</h2>
          <p>{t('agents.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className={`ghost${showRetired ? ' on' : ''}`}
            aria-pressed={showRetired}
            data-testid="agents-show-retired"
            onClick={() => setShowRetired((v) => !v)}
          >
            {t('agents.showRetired')}
          </button>
        </div>
      </div>

      <div className="xv-body">
        <div className="xv-col xv-col-agents">
          <div className="xcard tight">
            {!snapshot ? (
              <div className="tiny">{t('common.loading')}</div>
            ) : shownRows.length === 0 ? (
              <div className="side-empty">
                <div className="se-title">{t('agents.empty.title')}</div>
                <div className="se-sub">{t('agents.empty.body')}</div>
              </div>
            ) : (
              groups.map((group) => (
                <div
                  key={group.platform || 'none'}
                  className="ag-group"
                  data-testid={`agv-group-${group.platform || 'none'}`}
                  data-platform={group.platform}
                >
                  <div className="ag-group-head">
                    <span className={`pf-badge${group.platform ? '' : ' none'}`} title={t('agents.platform')}>
                      {group.platform || t('agents.platformNone')}
                    </span>
                    <span className="ag-group-count">{group.rows.length}</span>
                    {group.unread > 0 ? <span className="ag-group-unread" title={t('agents.unreadCount', { n: group.unread })}>{group.unread}</span> : null}
                  </div>
                  {group.rows.map((r) => {
                    const on = current?.code === r.code;
                    return (
                      <button
                        key={r.code}
                        type="button"
                        className={`agv-row${on ? ' on' : ''}${r.retired ? ' is-retired' : ''}`}
                        data-agent={r.code}
                        data-platform={r.platform}
                        data-testid={`agv-${r.code}`}
                        aria-pressed={on}
                        onClick={() => setSelected(r.code)}
                      >
                        <AgentAvatar row={r} />
                        <div className="ag-info">
                          <div className="ag-name">{r.name}<code>{r.human ? t('agents.humanCode') : r.code}</code></div>
                          <div className="ag-sub">
                            {!r.human ? (
                              <span className={`pf-badge sm${r.platform ? '' : ' none'}`} title={t('agents.platform')}>{r.platform || t('agents.platformNone')}</span>
                            ) : null}
                            {agvSub(r)}
                          </div>
                        </div>
                        {r.unread > 0 ? <span className="ag-unread">{r.unread}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="xv-col xv-col-main">
          {!current ? (
            <div className="xcard">
              <div className="side-empty">
                <div className="se-title">{t('agents.empty.title')}</div>
                <div className="se-sub">{t('agents.empty.body')}</div>
              </div>
            </div>
          ) : (
            <>
              <div className="xcard" data-testid="agent-detail" data-agent={current.code}>
                <div className="agent-head">
                  <AgentAvatar row={current} big />
                  <div className="agent-head-info">
                    <div className="ag-name detail-name">
                      {current.name}<code>{current.human ? t('agents.humanCode') : current.code}</code>
                    </div>
                    <div className="ag-sub detail-sub">
                      {roleOf(current)} · <span style={{ color: STATUS_COLOR[statusOf(current)] ?? 'var(--muted)' }}>{statusOf(current)}</span>
                      {!current.human && current.manager ? ` · ${t('agents.manager', { name: current.manager })}` : ''}
                    </div>
                  </div>
                  <span className="ag-unread" data-testid="agent-unread">{t('agents.unreadCount', { n: current.unread })}</span>
                </div>

                <dl className="dl-grid">
                  <div><dt>{t('agents.platform')}</dt><dd data-testid="agent-platform">{current.human ? '—' : (current.platform || t('agents.platformNone'))}</dd></div>
                  <div><dt>{t('agents.runtimeModel')}</dt><dd>{runtimeModel}</dd></div>
                  <div><dt>{t('agents.scopes')}</dt><dd>{scopesText}</dd></div>
                  <div><dt>{t('agents.registered')}</dt><dd>{registeredText}</dd></div>
                  <div><dt>{t('agents.lastSeenAt')}</dt><dd>{lastSeenText}</dd></div>
                  <div><dt>{t('agents.sent')}</dt><dd data-testid="agent-sent">{current.sent}</dd></div>
                  <div><dt>{t('agents.received')}</dt><dd data-testid="agent-received">{current.received}</dd></div>
                </dl>

                <div className="divider" style={{ margin: '12px 0 10px' }} />
                <div className="tiny" style={{ marginBottom: 6 }}>{t('agents.topPeersMessages')}</div>
                {peers.length === 0 ? (
                  <div className="tiny" data-testid="agent-no-peers">{t('agents.noPeers')}</div>
                ) : (
                  <div data-testid="agent-peers">
                    {peers.map((p) => (
                      <div className="peer-row" key={p.peer} data-peer={p.peer}>
                        <span className="pn" title={p.peer}>{p.peer}</span>
                        <span className="bar-track"><span className="bar-fill" style={{ width: `${peerBarPct(p.count, peerMax)}%` }} /></span>
                        <span className="pv">{p.count}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="divider" style={{ margin: '12px 0 10px' }} />
                <div className="agent-actions">
                  <button type="button" className="ghost" data-testid="agent-filter-inbox" onClick={filterInbox}>
                    {t('agents.filterInbox')}
                  </button>
                  {current.latestConv ? (
                    <button
                      type="button"
                      className="ghost"
                      data-testid="agent-open-latest"
                      onClick={() => openMailInView(current.latestConv as string, viewKey)}
                    >
                      {t('agents.openLatestMail')}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="xnote" data-testid="agent-note">{t('agents.note')}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
