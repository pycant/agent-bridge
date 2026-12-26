/**
 * ProjectDetailView (`project:<encoded project|branch|task>` tab) — opened by
 * clicking a project / branch / task row in the sidebar project tree.
 *
 * Shows: scope header + KPI cards, action buttons that open pre-filtered Graph /
 * Timeline tabs (`graph:...` / `timeline:...`) or apply the Inbox filter, branch /
 * task breakdown chips (click to drill down into a sub-scope tab), participant
 * agent chips (click to open `agent:<code>`), and the conversations table.
 */

import { useMemo } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { formatTime, useLocale } from '../../i18n/i18n';
import { canvasViewKey } from '../center/helpers';
import { kindDotClass, projectScopeStats, routeLabel, scopeKey, scopeLabel, scopeConversations, type ProjectScope } from '../sidebar/inboxModel';
import { setProjectFilter } from '../sidebar/filterStore';
import { openMailInView } from './nav';
import { agentViewKey, projectParticipantStats, projectScopeFromViewKey, projectViewKey } from './entityDetailModel';

export function ProjectDetailView({ viewKey }: ViewProps) {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const scope: ProjectScope = useMemo(() => projectScopeFromViewKey(viewKey), [viewKey]);

  const convs = useMemo(() => snapshot?.conversations ?? [], [snapshot]);
  const stats = useMemo(() => projectScopeStats(convs, scope, { reads: snapshot?.reads, sort: 'activity' }), [convs, scope, snapshot]);
  const participants = useMemo(() => projectParticipantStats(convs, scope), [convs, scope]);
  const label = scopeLabel(scope);

  // task breakdown inside a selected branch
  const breakdown = useMemo(() => {
    if (!scope.branch || scope.task) return [];
    const rows = scopeConversations(convs, scope);
    const counts = new Map<string, { scope: ProjectScope; label: string; count: number }>();
    for (const c of rows) {
      const task = c.task || '-';
      const key = `${scope.project}|${scope.branch}|${task}`;
      const cur = counts.get(key);
      if (cur) cur.count += 1;
      else counts.set(key, { scope: { project: scope.project, branch: scope.branch, task: c.task || undefined }, label: task, count: 1 });
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [convs, scope]);

  const branchOnlyRows = useMemo(() => {
    if (scope.branch || !scope.project) return [];
    const branches = new Set<string>();
    for (const c of scopeConversations(convs, scope)) branches.add(c.branch || '-');
    return Array.from(branches).map((b) => ({
      scope: { project: scope.project, branch: b } as ProjectScope,
      label: b,
      count: scopeConversations(convs, { project: scope.project, branch: b }).length,
    })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [convs, scope]);

  const filterInbox = () => {
    setProjectFilter(scope.project ?? null, scope.branch ?? null, scope.task ?? null);
    actions.setSidebarVisible(true);
    actions.setSection('inbox');
  };

  const graphScope = {
    range: 'all' as const,
    project: scope.project ?? '',
    branch: scope.branch,
    task: scope.task,
  };

  const chipList = branchOnlyRows.length ? branchOnlyRows : scope.task ? [] : breakdown;

  return (
    <div className="sidebar-view ed-view" data-testid="project-detail-view" data-scope={scopeKey(scope)}>
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('sidebar.projects')}</div>
          <h2 data-testid="project-detail-title">{label}</h2>
          <p>{t('projects.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className="ghost"
            data-testid="project-detail-graph"
            onClick={() => actions.openView(canvasViewKey('graph', graphScope))}
          >
            {locale.startsWith('zh') ? '查看项目关系图' : 'Project graph'}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="project-detail-timeline"
            onClick={() => actions.openView(canvasViewKey('timeline', graphScope))}
          >
            {locale.startsWith('zh') ? '查看项目时间线' : 'Project timeline'}
          </button>
          <button type="button" className="ghost" data-testid="project-detail-filter-inbox" onClick={filterInbox}>
            {t('agents.filterInbox')}
          </button>
        </div>
      </div>

      <div className="ed-body">
        <div className="kpis">
          <div className="kpi"><div className="kl">{t('projects.kpi.conversations')}</div><div className="kv" data-testid="project-kpi-conversations">{stats.conversations}</div></div>
          <div className="kpi"><div className="kl">{t('projects.kpi.unread')}</div><div className="kv">{stats.unread}</div></div>
          <div className="kpi"><div className="kl">{t('projects.kpi.agents')}</div><div className="kv">{stats.agents}</div></div>
          <div className="kpi"><div className="kl">{locale.startsWith('zh') ? '分支数' : 'Branches'}</div><div className="kv">{branchOnlyRows.length}</div></div>
        </div>

        <div className="ed-grid">
          <div className="xcard">
            <div className="xcard-h">
              <b>{locale.startsWith('zh') ? '分支 / 任务子范围' : 'Branches / tasks'}</b>
              <span className="tiny">{locale.startsWith('zh') ? '点击打开对应详情标签' : 'Click to open a detail tab'}</span>
            </div>
            {chipList.length === 0 ? (
              <div className="tiny">{t('projects.emptyScope')}</div>
            ) : (
              <div className="ed-chips">
                {chipList.map((item) => (
                  <button
                    key={scopeKey(item.scope)}
                    type="button"
                    className="ed-chip"
                    data-testid={`project-sub-${item.label}`}
                    onClick={() => actions.openView(projectViewKey(item.scope))}
                  >
                    <span className="pj-dot b" />
                    <span className="ed-chip-label">{item.label}</span>
                    <span className="ed-chip-count">{item.count}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="divider" style={{ margin: '12px 0 10px' }} />
            <div className="tiny" style={{ marginBottom: 6 }}>{locale.startsWith('zh') ? '类型分布' : 'Kinds'}</div>
            <div className="ed-chips">
              {stats.kinds.map((k) => (
                <span key={k.kind} className="badge"><i className={`kdot ${kindDotClass(k.kind)}`} />{k.kind} {k.count}</span>
              ))}
            </div>
          </div>

          <div className="xcard">
            <div className="xcard-h"><b>{locale.startsWith('zh') ? '项目成员 / 参与 Agent' : 'Participants'}</b><span className="tiny">{participants.length}</span></div>
            <div className="ed-chips">
              {participants.map((p) => (
                <button
                  key={p.code}
                  type="button"
                  className="ed-chip"
                  data-testid={`project-member-${p.code}`}
                  onClick={() => actions.openView(agentViewKey(p.code))}
                >
                  <span>{p.code}</span>
                  <span className="ed-chip-count">{p.count}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="xcard">
          <div className="xcard-h">
            <b data-testid="project-detail-scope-label">{label}</b>
            <span className="tiny">{stats.conversations}</span>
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
                {stats.rows.length === 0 ? (
                  <tr><td colSpan={4} className="tiny cv-empty">{t('projects.emptyScope')}</td></tr>
                ) : (
                  stats.rows.slice(0, 100).map((c) => (
                    <tr
                      key={c.conv}
                      className="cv-row"
                      data-conv={c.conv}
                      data-testid={`project-cv-${c.conv}`}
                      tabIndex={0}
                      onClick={() => openMailInView(c.conv, viewKey)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openMailInView(c.conv, viewKey); } }}
                    >
                      <td className="cv-subj" title={c.subject}>{c.subject || c.conv}</td>
                      <td className="cv-mono">{routeLabel(c)}</td>
                      <td className="cv-kind"><span className="badge"><i className={`kdot ${kindDotClass(c.kind)}`} />{c.kind}</span></td>
                      <td className="cv-mono">{formatTime(c.updatedAt || c.createdAt, locale)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ProjectDetailView;
