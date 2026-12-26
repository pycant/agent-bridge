/**
 * Activity bar (46px, left edge): Inbox / Projects / Candidates / Agents / Views
 * section buttons, plugin view-container icons (VS Code extension icons) and a
 * settings gear pinned to the bottom (docs/gui/spec.md §6).
 *
 * Built-in section click toggles the left sidebar section; plugin icon click opens
 * the plugin's functional view inside the left sidebar (clicking the active plugin
 * icon again collapses the sidebar).
 */

import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from 'react';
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
import {
  applyActivityOrder,
  moveItemInOrder,
  setActivityOrder,
  useActivityOrder,
  type DropPlace,
} from './activityOrder';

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
  const { t, locale } = useLocale();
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

  // Unified, freely mixable order of built-in section icons and plugin icons.
  const entries = useMemo(() => {
    const map = new Map<string, {
      id: string;
      kind: 'section' | 'plugin';
      section?: SidebarSection;
      label: string;
      icon: ReactNode;
    }>();
    const natural: string[] = [];
    for (const s of SECTIONS) {
      natural.push(s.section);
      map.set(s.section, { id: s.section, kind: 'section', section: s.section, label: t(s.titleKey), icon: <UiIcon name={s.icon} /> });
    }
    for (const item of pluginItems) {
      natural.push(item.key);
      map.set(item.key, {
        id: item.key,
        kind: 'plugin',
        label: `${item.title} · ${item.subtitle}`,
        icon: <ViewIcon name={item.icon} />,
      });
    }
    return { natural, map };
  }, [pluginItems, t]);

  const savedOrder = useActivityOrder();
  const orderedIds = useMemo(() => applyActivityOrder(entries.natural, savedOrder), [entries.natural, savedOrder]);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{ id: string; place: DropPlace } | null>(null);
  const dragIdRef = useRef<string | null>(null);

  const placeFromEvent = (e: ReactDragEvent<HTMLButtonElement>, id: string): DropPlace => {
    if (dropHint && dropHint.id === id) return dropHint.place;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.height > 0) return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    const fromIdx = dragIdRef.current ? orderedIds.indexOf(dragIdRef.current) : -1;
    const toIdx = orderedIds.indexOf(id);
    return fromIdx >= 0 && toIdx >= 0 && fromIdx > toIdx ? 'before' : 'after';
  };

  const clearDrag = () => {
    dragIdRef.current = null;
    setDragId(null);
    setDropHint(null);
  };

  const onItemDragStart = (e: ReactDragEvent<HTMLButtonElement>, id: string) => {
    dragIdRef.current = id;
    setDragId(id);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', id); } catch { /* ignore */ }
    }
  };

  const onItemDragOver = (e: ReactDragEvent<HTMLButtonElement>, id: string) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (!dragIdRef.current || dragIdRef.current === id) {
      if (dropHint) setDropHint(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const place: DropPlace = rect.height > 0
      ? (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after')
      : (() => {
        const fromIdx = orderedIds.indexOf(dragIdRef.current);
        const toIdx = orderedIds.indexOf(id);
        return fromIdx >= 0 && toIdx >= 0 && fromIdx > toIdx ? 'before' : 'after';
      })();
    setDropHint((prev) => (prev && prev.id === id && prev.place === place ? prev : { id, place }));
  };

  const onItemDrop = (e: ReactDragEvent<HTMLButtonElement>, id: string) => {
    e.preventDefault();
    const fromId = dragIdRef.current || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
    if (fromId) {
      const place = placeFromEvent(e, id);
      setActivityOrder(moveItemInOrder(orderedIds, fromId, id, place));
    }
    clearDrag();
  };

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

  const dragHintText = locale.startsWith('zh') ? ' · 可拖动调整顺序' : ' · drag to reorder';

  return (
    <nav className="activity-bar" aria-label={t('activity.label')}>
      {orderedIds.map((id) => {
        const entry = entries.map.get(id);
        if (!entry) return null;
        const isDragging = dragId === id;
        const hintCls = dropHint && dropHint.id === id && !isDragging
          ? dropHint.place === 'before' ? ' ab-drop-before' : ' ab-drop-after'
          : '';
        const sharedDragProps = {
          draggable: true,
          onDragStart: (e: ReactDragEvent<HTMLButtonElement>) => onItemDragStart(e, id),
          onDragOver: (e: ReactDragEvent<HTMLButtonElement>) => onItemDragOver(e, id),
          onDrop: (e: ReactDragEvent<HTMLButtonElement>) => onItemDrop(e, id),
          onDragEnd: clearDrag,
        };
        if (entry.kind === 'section' && entry.section) {
          const s = SECTIONS.find((x) => x.section === entry.section)!;
          const active = visible && !pluginViewKey && section === entry.section;
          const fullLabel = `${entry.label}${dragHintText}`;
          return (
            <button
              key={id}
              type="button"
              className={`abtn${active ? ' on' : ''}${isDragging ? ' ab-dragging' : ''}${hintCls}`}
              data-section={entry.section}
              data-activity-id={id}
              title={fullLabel}
              aria-label={entry.label}
              aria-pressed={active}
              onClick={() => onSectionClick(s.section)}
              {...sharedDragProps}
            >
              {entry.icon}
            </button>
          );
        }
        const active = visible && pluginViewKey === id;
        const fullLabel = `${entry.label}${dragHintText}`;
        return (
          <button
            key={id}
            type="button"
            className={`abtn-ext${active ? ' on' : ''}${isDragging ? ' ab-dragging' : ''}${hintCls}`}
            data-plugin-view={id}
            data-activity-id={id}
            data-testid={`ab-plugin-${id}`}
            title={fullLabel}
            aria-label={entry.label}
            aria-pressed={active}
            onClick={() => onPluginClick(id)}
            {...sharedDragProps}
          >
            {entry.icon}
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
