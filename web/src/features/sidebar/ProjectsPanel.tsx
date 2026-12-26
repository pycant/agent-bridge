/**
 * ProjectsPanel — project → branch → task tree derived from
 * `snapshot.conversations` (§7.1c).
 *
 * Clicking a project / branch / task row writes the shared filterStore AND opens
 * (or focuses) the matching `project:<scope>` detail tab; "All projects" only
 * clears project/branch/task (so it stays a one-click filter reset). Project and
 * agent filters are mutually exclusive (see filterStore).
 */

import { useMemo, useState } from 'react';
import type { Conversation } from '../../api/types';
import { actions, useAppStore } from '../../core/appStore';
import { useLocale } from '../../i18n/i18n';
import { buildProjectTree, scopeKey, type ProjectScope } from './inboxModel';
import { projectViewKey } from '../sidebar-views/entityDetailModel';
import { clearProjectFilter, setProjectFilter, useSidebarFilter } from './filterStore';
import { ChevronIcon, ExpandIcon } from './icons';

function allConversations(convs: Conversation[] | undefined): Conversation[] {
  return convs ?? [];
}

export function ProjectsPanel() {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const filter = useSidebarFilter();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const tree = useMemo(() => buildProjectTree(allConversations(snapshot?.conversations)), [snapshot]);
  const total = useMemo(() => tree.reduce((n, p) => n + p.count, 0), [tree]);

  const activeKey = scopeKey(filter.agent ? {} : { project: filter.project, branch: filter.branch, task: filter.task });
  const scopeActive = !filter.agent && Boolean(filter.project);
  const allOn = !scopeActive && !filter.agent;

  const toggleProject = (project: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(project)) next.delete(project);
      else next.add(project);
      return next;
    });
  };

  const choose = (scope: ProjectScope) => {
    if (!scope.project) {
      clearProjectFilter();
      return;
    }
    setProjectFilter(scope.project, scope.branch ?? null, scope.task ?? null);
    actions.openView(projectViewKey(scope));
  };

  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('sidebar.projects')}</span>
        <span className="pill-count" data-testid="projects-count">{tree.length}</span>
        <div className="spacer" />
        <button
          type="button"
          className="icon-btn expand-btn"
          title={t('projects.expandTitle')}
          aria-label={t('projects.expandTitle')}
          data-testid="projects-expand"
          onClick={() => actions.openView('projects')}
        >
          <ExpandIcon />
        </button>
      </div>
      <p className="sv-sub">{t('projects.subtitle')}</p>
      <div className="sv-scroll" data-testid="projects-tree">
        {!snapshot ? (
          <div className="side-empty"><div className="se-title">{t('common.loading')}</div></div>
        ) : tree.length === 0 ? (
          <div className="side-empty" data-testid="projects-empty">
            <div className="se-title">{t('projects.empty.title')}</div>
            <div className="se-sub">{t('projects.empty.body')}</div>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`pj-row${allOn ? ' on' : ''}`}
              data-testid="pj-all"
              data-scope="all"
              aria-pressed={allOn}
              onClick={() => choose({})}
            >
              <span className="pj-dot" />
              <span className="pj-name">{t('projects.all')}</span>
              <span className="pj-count">{total}</span>
            </button>
            <div className="pj-group-label">{t('projects.byProject')}</div>
            {tree.map((p) => {
              const isCollapsed = collapsed.has(p.project);
              const pKey = scopeKey({ project: p.project });
              const pOn = scopeActive && activeKey === pKey;
              return (
                <div key={p.project} className="pj-node">
                  <button
                    type="button"
                    className={`pj-row${pOn ? ' on' : ''}`}
                    data-testid={`pj-${p.project}`}
                    data-scope={pKey}
                    aria-pressed={pOn}
                    title={locale.startsWith('zh') ? '点击：打开项目详情标签并过滤 Inbox（箭头只折叠分支）' : 'Click: open project detail tab and filter Inbox (chevron toggles branches)'}
                    onClick={() => choose({ project: p.project })}
                  >
                    <span
                      className="pj-caret"
                      role="button"
                      tabIndex={-1}
                      aria-label={p.project}
                      aria-expanded={!isCollapsed}
                      onClick={(e) => { e.stopPropagation(); toggleProject(p.project); }}
                    >
                      <ChevronIcon open={!isCollapsed} />
                    </span>
                    <span className="pj-name pj-mono">{p.project}</span>
                    <span className="pj-count">{p.count}</span>
                  </button>
                  {!isCollapsed
                    ? p.branches.map((b) => {
                      const bKey = scopeKey({ project: p.project, branch: b.branch });
                      const bOn = scopeActive && activeKey === bKey;
                      return (
                        <div key={bKey} className="pj-branch">
                          <button
                            type="button"
                            className={`pj-row pj-indent-1${bOn ? ' on' : ''}`}
                            data-testid={`pj-${p.project}-${b.branch}`}
                            data-scope={bKey}
                            aria-pressed={bOn}
                            onClick={() => choose({ project: p.project, branch: b.branch })}
                          >
                            <span className="pj-dot b" />
                            <span className="pj-name pj-mono">{b.branch}</span>
                            <span className="pj-count">{b.count}</span>
                          </button>
                          {b.tasks.map((tk) => {
                            const tkKey = scopeKey({ project: p.project, branch: b.branch, task: tk.task });
                            const tkOn = scopeActive && activeKey === tkKey;
                            return (
                              <button
                                key={tkKey}
                                type="button"
                                className={`pj-row pj-indent-2${tkOn ? ' on' : ''}`}
                                data-testid={`pj-${p.project}-${b.branch}-${tk.task}`}
                                data-scope={tkKey}
                                aria-pressed={tkOn}
                                onClick={() => choose({ project: p.project, branch: b.branch, task: tk.task })}
                              >
                                <span className="pj-dot c" />
                                <span className="pj-name pj-mono">{tk.task}</span>
                                <span className="pj-count">{tk.count}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })
                    : null}
                </div>
              );
            })}
          </>
        )}
      </div>
      <div className="side-note tiny" data-testid="projects-note">{t('sidebar.filtersInbox')}</div>
    </>
  );
}
