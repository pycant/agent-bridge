/**
 * Activity bar (46px, left edge): Inbox / Projects / Candidates / Agents / Views
 * section buttons + settings gear pinned to the bottom (docs/gui/spec.md §6).
 * Clicking the active section collapses the sidebar (`actions.toggleSidebar`);
 * clicking another section switches to it and shows the sidebar.
 */

import { actions, useAppStore, type SidebarSection } from '../core/appStore';
import { useLocale, type I18nKey } from '../i18n/i18n';
import { UiIcon, type UiIconName } from './icons';

const SECTIONS: { section: SidebarSection; icon: UiIconName; titleKey: I18nKey }[] = [
  { section: 'inbox', icon: 'inbox', titleKey: 'activity.inbox' },
  { section: 'projects', icon: 'projects', titleKey: 'activity.projects' },
  { section: 'candidates', icon: 'candidates', titleKey: 'activity.candidates' },
  { section: 'agents', icon: 'agents', titleKey: 'activity.agents' },
  { section: 'plugins', icon: 'plugins', titleKey: 'activity.plugins' },
  { section: 'views', icon: 'views', titleKey: 'activity.views' },
];

export interface ActivityBarProps {
  onOpenSettings: () => void;
}

export function ActivityBar({ onOpenSettings }: ActivityBarProps) {
  const state = useAppStore();
  const { t } = useLocale();
  const { visible, section } = state.sidebar;

  return (
    <nav className="activity-bar" aria-label={t('activity.label')}>
      {SECTIONS.map((s) => {
        const active = visible && section === s.section;
        return (
          <button
            key={s.section}
            type="button"
            className={`abtn${active ? ' on' : ''}`}
            data-section={s.section}
            title={t(s.titleKey)}
            aria-label={t(s.titleKey)}
            aria-pressed={active}
            onClick={() => actions.toggleSidebar(s.section)}
          >
            <UiIcon name={s.icon} />
          </button>
        );
      })}
      <div className="ab-spacer" />
      <button
        type="button"
        className="abtn"
        data-bridge-settings-btn="1"
        title={t('activity.settings')}
        aria-label={t('activity.settings')}
        onClick={onOpenSettings}
      >
        <UiIcon name="gear" />
      </button>
    </nav>
  );
}
