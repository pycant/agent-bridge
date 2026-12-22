/**
 * features/sidebar-views — expanded tab views for the sidebar features:
 *   registerSidebarViews() → `projects`, `candidates`, `agents`
 * (idempotent; also called from src/views/index.ts at boot).
 *
 * Each view fills its editor-group body (height 100%, own scroll) and wraps
 * its columns when the group is narrow (≥180px groups still usable; the conv
 * table scrolls horizontally inside .table-scroll).
 */

import { registerView, resolveView } from '../../core/registry';
import { t } from '../../i18n/i18n';
import { AgentsView } from './AgentsView';
import { CandidatesView } from './CandidatesView';
import { PluginsView } from './PluginsView';
import { ProjectsView } from './ProjectsView';
import './sidebar-views.css';

export { ProjectsView } from './ProjectsView';
export { CandidatesView } from './CandidatesView';
export { AgentsView } from './AgentsView';
export { PluginsView } from './PluginsView';
export { openMailInView } from './nav';

/**
 * Register `projects`, `candidates` and `agents` in the view registry.
 * Idempotent: skips keys that already resolve, and swallows duplicate-key
 * errors from concurrent registration.
 */
export function registerSidebarViews(): void {
  const entries = [
    { key: 'projects', titleKey: 'views.menu.projects.title', descKey: 'views.menu.projects.desc', icon: 'folder', render: ProjectsView },
    { key: 'candidates', titleKey: 'views.menu.candidates.title', descKey: 'views.menu.candidates.desc', icon: 'funnel', render: CandidatesView },
    { key: 'agents', titleKey: 'views.menu.agents.title', descKey: 'views.menu.agents.desc', icon: 'people', render: AgentsView },
    { key: 'plugins', titleKey: 'views.menu.plugins.title', descKey: 'views.menu.plugins.desc', icon: 'plug', render: PluginsView },
  ] as const;
  for (const e of entries) {
    if (resolveView(e.key)) continue;
    try {
      registerView(e.key, {
        key: e.key,
        title: t(e.titleKey),
        icon: e.icon,
        description: t(e.descKey),
        render: e.render,
        kind: 'builtin',
      });
    } catch {
      /* already registered — idempotent */
    }
  }
}
