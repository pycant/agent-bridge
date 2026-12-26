/**
 * AgentDetailView (`agent:<code>` tab) — opened by clicking an Agent row in the
 * sidebar or a node action in the relationship graph.
 *
 * Shows: identity header + KPI cards, an ego-network mini relationship graph
 * (click a neighbour node to jump to its profile tab), top partners with bars,
 * project distribution, action buttons (`查看关系图` / `查看时间线` open scoped
 * Graph / Timeline tabs, `过滤 Inbox` filters the Inbox list) and recent mail.
 */

import { useMemo } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { formatDateTime, formatTime, useLocale } from '../../i18n/i18n';
import { buildGraphData, canvasViewKey, egoGraphData, layoutGraph } from '../center/helpers';
import { AgentAvatar } from '../sidebar/AgentAvatar';
import { buildAgentRows, peerBarPct } from '../sidebar/agentsModel';
import { kindDotClass, routeLabel } from '../sidebar/inboxModel';
import { setAgentFilter } from '../sidebar/filterStore';
import { openMailInView } from './nav';
import { agentRelationSummary, agentViewKey } from './entityDetailModel';

export function AgentDetailView({ viewKey }: ViewProps) {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const code = useMemo(() => {
    const raw = viewKey.startsWith('agent:') ? viewKey.slice(6) : viewKey;
    try { return decodeURIComponent(raw).trim(); } catch { return raw.trim(); }
  }, [viewKey]);

  const rows = useMemo(() => buildAgentRows(snapshot), [snapshot]);
  const row = rows.find((r) => r.code === code) ?? null;
  const summary = useMemo(() => agentRelationSummary(snapshot?.conversations, code), [snapshot, code]);
  const knownAgent = row !== null;
  const existsAtAll = knownAgent || summary.total > 0;

  // ego-network mini graph (this agent centred with direct neighbours)
  const miniLayout = useMemo(() => {
    const base = buildGraphData(snapshot);
    const ego = egoGraphData(base, code);
    return layoutGraph(ego, { mode: 'force', width: 520, height: 280 });
  }, [snapshot, code]);

  const filterInbox = () => {
    setAgentFilter(code, false);
    actions.setSidebarVisible(true);
    actions.setSection('inbox');
  };

  if (!snapshot) {
    return <div className="sidebar-view ed-view" data-testid="agent-detail-view"><div className="pane-pad tiny">{t('common.loading')}</div></div>;
  }

  if (!existsAtAll) {
    return (
      <div className="sidebar-view ed-view" data-testid="agent-detail-view" data-agent={code}>
        <div className="xv-head"><h2>{code}</h2></div>
        <div className="pane-pad">
          <div className="xcard tiny" data-testid="agent-detail-notfound">
            {locale.startsWith('zh') ? `没有找到 Agent「${code}」（未注册且无往来会话）。` : `No agent "${code}" (not registered and no conversations).`}
          </div>
        </div>
      </div>
    );
  }

  const avatarRow = row ?? buildAgentRows(snapshot).find((r) => r.code === 'HUMAN')!;
  const peerMax = summary.partners[0]?.total ?? 0;
  const projectMax = summary.projects[0]?.count ?? 0;
  const posById = new Map(miniLayout.nodes.map((n) => [n.id, n]));

  return (
    <div className="sidebar-view ed-view" data-testid="agent-detail-view" data-agent={code}>
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('sidebar.agents')}</div>
          <h2 data-testid="agent-detail-title">{code}</h2>
          <p>
            {row ? `${row.role || 'agent'} · ${row.status}${row.platform ? ` · ${row.platform}` : ''}` : 'external actor'}
            {row?.model ? ` · ${row.model}` : ''}
          </p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className="ghost"
            data-testid="agent-detail-graph"
            onClick={() => actions.openView(canvasViewKey('graph', { range: 'all', agent: code }))}
          >
            {locale.startsWith('zh') ? '查看关系图' : 'Open graph'}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="agent-detail-timeline"
            onClick={() => actions.openView(canvasViewKey('timeline', { range: 'all', agent: code }))}
          >
            {locale.startsWith('zh') ? '查看时间线' : 'Open timeline'}
          </button>
          <button type="button" className="ghost" data-testid="agent-detail-filter-inbox" onClick={filterInbox}>
            {t('agents.filterInbox')}
          </button>
        </div>
      </div>

      <div className="ed-body">
        <div className="kpis">
          <div className="kpi"><div className="kl">{locale.startsWith('zh') ? '参与会话' : 'Conversations'}</div><div className="kv" data-testid="agent-kpi-total">{summary.total}</div></div>
          <div className="kpi"><div className="kl">{t('agents.sent')}</div><div className="kv">{summary.sent}</div></div>
          <div className="kpi"><div className="kl">{t('agents.received')}</div><div className="kv">{summary.received}</div></div>
          <div className="kpi"><div className="kl">{locale.startsWith('zh') ? '往来对象' : 'Partners'}</div><div className="kv">{summary.partners.length}</div></div>
          <div className="kpi"><div className="kl">{locale.startsWith('zh') ? '未回执' : 'Unread'}</div><div className="kv">{row?.unread ?? 0}</div></div>
        </div>

        <div className="ed-grid">
          <div className="xcard">
            <div className="xcard-h">
              <b>{locale.startsWith('zh') ? 'Agent 之间的关系（1 跳关系网）' : 'Relationship network (1-hop)'}</b>
              <span className="tiny">{locale.startsWith('zh') ? '点击其他节点打开其详情标签' : 'Click a node to open its profile'}</span>
            </div>
            <svg className="ego-mini-svg" viewBox="0 0 520 280" role="img" aria-label="agent ego network">
              <g fill="none" strokeLinecap="round">
                {miniLayout.edges.map((e) => (
                  <path key={e.id} d={e.d} stroke={e.color} strokeWidth={Math.min(4, e.width)} opacity={e.strong ? 0.95 : 0.5} />
                ))}
              </g>
              {miniLayout.nodes.map((n) => (
                <g
                  key={n.id}
                  transform={`translate(${n.x},${n.y})`}
                  className="ego-node"
                  role="button"
                  tabIndex={0}
                  data-testid={`ego-node-${n.id}`}
                  onClick={() => { if (n.id !== code) actions.openView(agentViewKey(n.id)); }}
                  onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && n.id !== code) { e.preventDefault(); actions.openView(agentViewKey(n.id)); } }}
                >
                  <circle r={n.id === code ? n.radius + 3 : Math.min(26, n.radius)} fill={n.id === code ? 'var(--accent-soft)' : 'var(--panel2)'} stroke={n.color} strokeWidth={n.id === code ? 2.5 : 1.6} />
                  <text className="svg-init" textAnchor="middle" y="4" fontSize="11">{n.initials}</text>
                  <text textAnchor="middle" y={Math.min(26, n.radius) + 15} fontSize="11" fill="var(--ink)" fontFamily="var(--font-mono)">{n.code.length > 18 ? `${n.code.slice(0, 17)}…` : n.code}</text>
                </g>
              ))}
            </svg>

            <div className="agent-head" style={{ marginTop: 10 }}>
              <AgentAvatar row={avatarRow} />
              <div className="agent-head-info">
                <div className="ag-name detail-name">{row?.name || code}<code>{code}</code></div>
                <div className="ag-sub detail-sub">
                  {row && !row.human ? `${t('agents.lastSeen', { time: row.lastSeenAt ? formatTime(row.lastSeenAt, locale) : '—' })}` : t('agents.humanSub')}
                  {row && row.registeredAt && !row.human ? ` · ${formatDateTime(row.registeredAt, { locale })}` : ''}
                </div>
              </div>
            </div>
            {row?.model || row?.runtime || row?.scopes?.length ? (
              <dl className="dl-grid" style={{ marginTop: 8 }}>
                {row.model ? <div><dt>model</dt><dd>{row.model}</dd></div> : null}
                {row.runtime ? <div><dt>runtime</dt><dd>{row.runtime}</dd></div> : null}
                {row.scopes?.length ? <div><dt>{t('agents.scopes')}</dt><dd>{row.scopes.join(', ')}</dd></div> : null}
                {posById.size ? <div><dt>{locale.startsWith('zh') ? '直接往来方' : 'Direct peers'}</dt><dd>{posById.size - 1}</dd></div> : null}
              </dl>
            ) : null}
          </div>

          <div className="xcard">
            <div className="xcard-h"><b>{t('agents.topPeersMessages')}</b><span className="tiny">{summary.partners.length}</span></div>
            {summary.partners.length === 0 ? (
              <div className="tiny" data-testid="agent-detail-no-peers">{t('agents.noPeers')}</div>
            ) : (
              <div>
                {summary.partners.slice(0, 10).map((p) => (
                  <div
                    key={p.code}
                    className="peer-row peer-row-link"
                    data-peer={p.code}
                    role="button"
                    tabIndex={0}
                    onClick={() => actions.openView(agentViewKey(p.code))}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); actions.openView(agentViewKey(p.code)); } }}
                  >
                    <span className="pn" title={p.code}>{p.code}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ width: `${peerBarPct(p.total, peerMax)}%` }} /></span>
                    <span className="pv">{p.total}</span>
                  </div>
                ))}
              </div>
            )}

            {summary.projects.length > 0 ? (
              <>
                <div className="divider" style={{ margin: '12px 0 10px' }} />
                <div className="tiny" style={{ marginBottom: 6 }}>{t('sidebar.projects')}</div>
                {summary.projects.map((p) => (
                  <div key={p.project} className="peer-row peer-row-link" role="button" tabIndex={0} onClick={() => actions.openView(`project:${encodeURIComponent(p.project)}`)}>
                    <span className="pn" title={p.project}>{p.project}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ width: `${peerBarPct(p.count, projectMax)}%` }} /></span>
                    <span className="pv">{p.count}</span>
                  </div>
                ))}
              </>
            ) : null}
          </div>
        </div>

        <div className="xcard">
          <div className="xcard-h">
            <b>{locale.startsWith('zh') ? '最近往来会话' : 'Recent conversations'}</b>
            <span className="tiny">{summary.convs.length}</span>
          </div>
          <div className="table-scroll">
            <table className="conv-table">
              <thead>
                <tr>
                  <th>{t('projects.col.conversation')}</th>
                  <th>{t('projects.col.route')}</th>
                  <th>{t('projects.col.kind')}</th>
                  <th>{t('projects.col.time')}</th>
                </tr>
              </thead>
              <tbody>
                {summary.convs.slice(0, 60).map((c) => (
                  <tr key={c.conv} className="cv-row" data-conv={c.conv} tabIndex={0} onClick={() => openMailInView(c.conv, viewKey)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openMailInView(c.conv, viewKey); } }}>
                    <td className="cv-subj" title={c.subject}>{c.subject || c.conv}</td>
                    <td className="cv-mono">{routeLabel(c)}</td>
                    <td className="cv-kind"><span className="badge"><i className={`kdot ${kindDotClass(c.kind)}`} />{c.kind}</span></td>
                    <td className="cv-mono">{formatTime(c.updatedAt || c.createdAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AgentDetailView;
