/**
 * ProjectsView — expanded Projects tab view (§7.1d).
 *
 * Two columns: left scope tree (All projects / project / branch / task with
 * counts + coloured dots; local single-select) and right KPI row
 * (Conversations / Unread / Agents) + conversation table. Scope selection here
 * only changes the table (it does NOT touch the Inbox filter); clicking a table
 * row opens `mail:<conv>` in the same editor group.
 */

import { useMemo, useState } from 'react';
import type { ViewProps } from '../../core/registry';
import { useAppStore } from '../../core/appStore';
import { formatTime, useLocale } from '../../i18n/i18n';
import {
  buildProjectTree,
  kindDotClass,
  projectScopeStats,
  routeLabel,
  scopeKey,
  scopeLabel,
  type ProjectScope,
} from '../sidebar/inboxModel';
import { openMailInView } from './nav';

interface ScopeRow {
  scope: ProjectScope;
  depth: 0 | 1 | 2;
  dot: 'a' | 'b' | 'c';
  label: string;
  count: number;
}

export function ProjectsView({ viewKey }: ViewProps) {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const [scope, setScope] = useState<ProjectScope>({});
  const [collapsed, setCollapsed] = useState(false);
  const [byActivity, setByActivity] = useState(true);

  const convs = useMemo(() => snapshot?.conversations ?? [], [snapshot]);
  const tree = useMemo(() => buildProjectTree(convs), [convs]);
  const total = useMemo(() => tree.reduce((n, p) => n + p.count, 0), [tree]);

  const scopeRows = useMemo<ScopeRow[]>(() => {
    const rows: ScopeRow[] = [{ scope: {}, depth: 0, dot: 'a', label: t('projects.all'), count: total }];
    for (const p of tree) {
      rows.push({ scope: { project: p.project }, depth: 0, dot: 'b', label: p.project, count: p.count });
      if (collapsed) continue;
      for (const b of p.branches) {
        rows.push({ scope: { project: p.project, branch: b.branch }, depth: 1, dot: 'b', label: b.branch, count: b.count });
        for (const tk of b.tasks) {
          rows.push({ scope: { project: p.project, branch: b.branch, task: tk.task }, depth: 2, dot: 'c', label: tk.task, count: tk.count });
        }
      }
    }
    return rows;
  }, [tree, total, collapsed, t]);

  const stats = useMemo(
    () => projectScopeStats(convs, scope, { reads: snapshot?.reads, sort: byActivity ? 'activity' : 'subject' }),
    [convs, scope, snapshot, byActivity],
  );
  const currentKey = scopeKey(scope);
  const kindsText = stats.kinds.length ? stats.kinds.map((k) => `${k.kind} ${k.count}`).join(' · ') : '—';

  return (
    <div className="sidebar-view" data-testid="projects-view">
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('views.kicker')}</div>
          <h2>{t('sidebar.projects')}</h2>
          <p>{t('projects.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className={`ghost${collapsed ? ' on' : ''}`}
            aria-pressed={collapsed}
            data-testid="projects-collapse-all"
            onClick={() => setCollapsed((v) => !v)}
          >
            {t('projects.tool.collapseAll')}
          </button>
          <button
            type="button"
            className={`ghost${byActivity ? ' on' : ''}`}
            aria-pressed={byActivity}
            data-testid="projects-by-activity"
            onClick={() => setByActivity((v) => !v)}
          >
            {t('projects.tool.byActivity')}
          </button>
        </div>
      </div>

      <div className="xv-body">
        <div className="xv-col xv-col-tree">
          <div className="xcard tight">
            <div className="xcard-h">
              <b>{t('projects.tree')}</b>
              <span className="tiny">{t('projects.projectsCount', { n: tree.length })}</span>
            </div>
            <div className="scope-list">
              {scopeRows.map((r) => {
                const key = scopeKey(r.scope);
                const on = key === currentKey;
                const cls = ['scope-row', r.depth === 1 ? 'scope-i1' : '', r.depth === 2 ? 'scope-i2' : '', on ? 'on' : ''].filter(Boolean).join(' ');
                return (
                  <button
                    key={key}
                    type="button"
                    className={cls}
                    data-scope={key}
                    data-testid={`scope-${key}`}
                    aria-pressed={on}
                    onClick={() => setScope(r.scope)}
                  >
                    {r.depth === 0 ? <span className={`pj-dot${r.dot === 'b' ? ' b' : ''}`} /> : null}
                    <span className="sn">{r.label}</span>
                    <span className="n">{r.count}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="xnote">{t('projects.note')}</div>
        </div>

        <div className="xv-col xv-col-main">
          <div className="kpis">
            <div className="kpi">
              <div className="kl">{t('projects.kpi.conversations')}</div>
              <div className="kv" data-testid="kpi-conversations">{stats.conversations}</div>
            </div>
            <div className="kpi">
              <div className="kl">{t('projects.kpi.unread')}</div>
              <div className="kv" data-testid="kpi-unread">{stats.unread}</div>
            </div>
            <div className="kpi">
              <div className="kl">{t('projects.kpi.agents')}</div>
              <div className="kv" data-testid="kpi-agents">{stats.agents}</div>
            </div>
          </div>

          <div className="xcard">
            <div className="xcard-h">
              <b data-testid="projects-scope-label">{scopeLabel(scope)}</b>
              <span className="tiny" data-testid="projects-kinds">{kindsText}</span>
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
                  {!snapshot ? (
                    <tr><td colSpan={4} className="tiny cv-empty">{t('common.loading')}</td></tr>
                  ) : stats.rows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="tiny cv-empty" data-testid="projects-empty-row">
                        {convs.length === 0 ? `${t('projects.empty.title')} — ${t('projects.empty.body')}` : t('projects.emptyScope')}
                      </td>
                    </tr>
                  ) : (
                    stats.rows.map((c) => (
                      <tr
                        key={c.conv}
                        className="cv-row"
                        data-conv={c.conv}
                        data-testid={`cv-row-${c.conv}`}
                        tabIndex={0}
                        onClick={() => openMailInView(c.conv, viewKey)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openMailInView(c.conv, viewKey); } }}
                      >
                        <td className="cv-subj" title={c.subject}>{c.subject || t('edit.untitled')}</td>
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
    </div>
  );
}
