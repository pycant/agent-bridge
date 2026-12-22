/**
 * features/sidebar — five sidebar panels (Inbox / Projects / Candidates /
 * Agents / Views) rendered by the workbench inside `<aside className="sidebar">`.
 *
 *   import { SidebarContent, setAgentFilter } from './features/sidebar';
 *   <SidebarContent section={state.sidebar.section} />
 *
 * `section` is `SidebarSection` from core/appStore ('inbox' | 'projects' |
 * 'candidates' | 'agents' | 'views'). The component renders the full panel
 * for that section (no width / aside — the workbench owns the shell).
 *
 * Integration:
 *   - `setAgentFilter(code, toggle?)` shared with the expanded Agents view.
 *   - topbar search → `bridge:search` window event → shared filter `q`.
 *   - candidate gear / Edit ranking → `bridge:open-settings` `{section:'candidates'}`.
 *   - ⤢ expand buttons → `actions.openView('projects' | 'candidates' | 'agents')`.
 */

import { useEffect } from 'react';
import type { ComponentType } from 'react';
import type { SidebarSection } from '../../core/appStore';
import { installSearchBridge } from './filterStore';
import { AgentsPanel } from './AgentsPanel';
import { CandidatesPanel } from './CandidatesPanel';
import { InboxPanel } from './InboxPanel';
import { PluginsPanel } from './PluginsPanel';
import { ProjectsPanel } from './ProjectsPanel';
import { ViewsPanel } from './ViewsPanel';
import './sidebar.css';

export { InboxPanel, InboxRow } from './InboxPanel';
export { ProjectsPanel } from './ProjectsPanel';
export { CandidatesPanel, CandidateCard } from './CandidatesPanel';
export { AgentAvatar } from './AgentAvatar';
export { AgentsPanel, agentSubtitle } from './AgentsPanel';
export { PluginsPanel } from './PluginsPanel';
export { ViewsPanel, flattenPluginViews, loadPluginViews, resetPluginViewsCache, getPluginViewsState } from './ViewsPanel';
export {
  SEARCH_EVENT,
  INBOX_LIST_ATTR,
  getFilter,
  subscribeFilter,
  useSidebarFilter,
  setFilter,
  clearFilters,
  clearProjectFilter,
  setProjectFilter,
  setAgentFilter,
  setKindFilter,
  setQuery,
  setUnreadOnly,
  hasActiveFilters,
  resetFilterStore,
  applySearchEvent,
  installSearchBridge,
  uninstallSearchBridgeForTests,
} from './filterStore';
export type { SidebarFilter } from './filterStore';
export {
  useCandidateRanking,
  ensureCandidates,
  clearCandidatesCache,
  peekCandidates,
  rankCandidateResponse,
  rankForSettings,
  listedConvSet,
} from './candidatesStore';
export type { CandidateRanking } from './candidatesStore';
export {
  candidateWeights,
  formatCandidateFormula,
  candidateStatusLabel,
  candidateCardStatusLabel,
  candidateMeta,
  candidateCardMeta,
  candidateSnippet,
} from './candidateFormat';
export { openSettingsSection, OPEN_SETTINGS_EVENT } from './events';

export const SidebarPanels: Record<SidebarSection, ComponentType> = {
  inbox: InboxPanel,
  projects: ProjectsPanel,
  candidates: CandidatesPanel,
  agents: AgentsPanel,
  plugins: PluginsPanel,
  views: ViewsPanel,
};

export function SidebarContent({ section }: { section: SidebarSection }) {
  useEffect(() => installSearchBridge(), []);
  const Panel = SidebarPanels[section] ?? InboxPanel;
  return (
    <section className="side-panel sidebar-panel" data-section={section} data-testid={`side-${section}`}>
      <Panel />
    </section>
  );
}

export default SidebarContent;
