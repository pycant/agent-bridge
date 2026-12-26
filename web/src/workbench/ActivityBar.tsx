/**
 * Activity bar (46px, left edge): Inbox / Projects / Candidates / Agents / Views
 * section buttons, plugin view-container icons (VS Code extension icons) and a
 * settings gear pinned to the bottom (docs/gui/spec.md §6).
 *
 * Built-in section click toggles the left sidebar section; plugin icon click opens
 * the plugin's functional view inside the left sidebar (clicking the active plugin
 * icon again collapses the sidebar).
 */

import { useEffect, useMemo, useRef } from 'react';
import { actions, useAppStore, type SidebarSection } from '../core/appStore';
import { useViewRegistryVersion } from '../core/registry';
import { useLocale, type I18nKey } from '../i18n/i18n';
import { refreshPlugins, usePlugins } from '../plugins/pluginsStore';
import { ViewIcon, UiIcon, type UiIconName } from './icons';
import { buildPluginRailItems } from './pluginRailModel';
import {
  setLeftPluginPanel,
  useLeftPluginPanelKey,
} from './leftPluginPanelStore';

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
  const pluginViewKey = useLeftPluginPanelKey();
  const pluginsState = usePlugins();
  const registryVersion = useViewRegistryVersion();

  useEffect(() => {
    if (!pluginsState.loaded && !pluginsState.loading) void refreshPlugins();
  }, [pluginsState.loaded, pluginsState.loading]);

  // External code calling `actions.setSection(...)` (e.g. "Filter Inbox" from a detail
  // tab) switches back to the built-in section panel.
  const prevSectionRef = useRef(section);
  useEffect(() => {
    if (prevSectionRef.current !== section) {
      prevSectionRef.current = section;
      if (pluginViewKey) setLeftPluginPanel(null);
    }
  }, [section, pluginViewKey]);

  const pluginItems = useMemo(
    () => buildPluginRailItems(pluginsState.plugins),
    [pluginsState.plugins, registryVersion],
  );

  const onSectionClick = (s: SidebarSection) => {
    if (pluginViewKey) {
      setLeftPluginPanel(null);
      actions.setSection(s);
      actions.setSidebarVisible(true);
      return;
    }
    actions.toggleSidebar(s);
  };

  const onPluginClick = (key: string) => {
    if (pluginViewKey === key && visible) {
      setLeftPluginPanel(null);
      actions.setSidebarVisible(false);
      return;
    }
    setLeftPluginPanel(key);
    actions.setSidebarVisible(true);
  };

  return (
    <nav className="activity-bar" aria-label={t('activity.label')}>
      {SECTIONS.map((s) => {
        const active = visible && !pluginViewKey && section === s.section;
        return (
          <button
            key={s.section}
            type="button"
            className={`abtn${active ? ' on' : ''}`}
            data-section={s.section}
            title={t(s.titleKey)}
            aria-label={t(s.titleKey)}
            aria-pressed={active}
            onClick={() => onSectionClick(s.section)}
          >
            <UiIcon name={s.icon} />
          </button>
        );
      })}

      {pluginItems.length > 0 ? (
        <>
          <div className="ab-divider" aria-hidden="true" data-testid="activity-plugin-divider" />
          {pluginItems.map((item) => {
            const active = visible && pluginViewKey === item.key;
            const label = `${item.title} · ${item.subtitle}`;
            return (
              <button
                key={item.key}
                type="button"
                className={`abtn-ext${active ? ' on' : ''}`}
                data-plugin-view={item.key}
                data-plugin-id={item.pluginId}
                data-testid={`ab-plugin-${item.key}`}
                title={label}
                aria-label={label}
                aria-pressed={active}
                onClick={() => onPluginClick(item.key)}
              >
                <ViewIcon name={item.icon} />
              </button>
            );
          })}
        </>
      ) : null}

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
