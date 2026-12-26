/**
 * Activity bar (46px, left edge): Inbox / Projects / Candidates / Agents / Views
 * section buttons, plugin view-container icons (VS Code extension icons) and a
 * settings gear pinned to the bottom (docs/gui/spec.md §6).
 *
 * Built-in section click toggles the left sidebar section; plugin icon click opens
 * the plugin's functional view inside the left sidebar (clicking the active plugin
 * icon again collapses the sidebar).
 */

import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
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
import {
  hidePluginIcon,
  showPluginIcon,
  useHiddenPluginIcons,
} from './hiddenPluginIcons';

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

  // Right-click context menu (hide/show plugin icons, open in tab, reset order)
  const hiddenList = useHiddenPluginIcons();
  const [menu, setMenu] = useState<{ x: number; y: number; targetKey?: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const openContextMenu = (e: ReactMouseEvent, targetKey?: string) => {
    e.preventDefault();
    e.stopPropagation();
    const w = typeof window !== 'undefined' ? window.innerWidth : 1400;
    const h = typeof window !== 'undefined' ? window.innerHeight : 900;
    setMenu({ x: Math.max(8, Math.min(e.clientX, w - 236)), y: Math.max(8, Math.min(e.clientY, h - 340)), targetKey });
  };

  const hiddenSet = useMemo(() => new Set(hiddenList), [hiddenList]);
  const visibleIds = useMemo(
    () => orderedIds.filter((id) => {
      const entry = entries.map.get(id);
      // built-in icons are never hidden via the plugin icon menu
      return !(entry?.kind === 'plugin' && hiddenSet.has(id));
    }),
    [orderedIds, hiddenSet, entries],
  );
  const hiddenPluginItems = useMemo(
    () => pluginItems.filter((it) => hiddenSet.has(it.key)),
    [pluginItems, hiddenSet],
  );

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

  const zh = locale.startsWith('zh');

  return (
    <nav className="activity-bar" aria-label={t('activity.label')} onContextMenu={(e) => {
      // right-click on blank rail space / spacer opens the general menu
      if ((e.target as Element).closest('button')) return;
      openContextMenu(e);
    }}>
      {visibleIds.map((id) => {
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
              onContextMenu={openContextMenu}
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
            onContextMenu={(e) => openContextMenu(e, id)}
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

      {menu ? (
        <div ref={menuRef} className="activity-ctx-menu" style={{ left: menu.x, top: menu.y }} data-testid="activity-context-menu" role="menu">
          {menu.targetKey ? (
            <>
              <button
                type="button"
                className="activity-ctx-item"
                data-testid="activity-menu-hide"
                role="menuitem"
                onClick={() => { hidePluginIcon(menu.targetKey!); setMenu(null); }}
              >
                {zh ? '在侧边栏隐藏' : 'Hide from activity bar'}
              </button>
              <button
                type="button"
                className="activity-ctx-item"
                data-testid="activity-menu-open-tab"
                role="menuitem"
                onClick={() => { actions.openView(menu.targetKey!); setMenu(null); }}
              >
                {zh ? '在中间标签页打开' : 'Open in editor tab'}
              </button>
              <div className="activity-ctx-sep" role="separator" />
            </>
          ) : null}
          <button
            type="button"
            className="activity-ctx-item"
            data-testid="activity-menu-reset-order"
            role="menuitem"
            onClick={() => { setActivityOrder([]); setMenu(null); }}
          >
            {zh ? '重置图标顺序' : 'Reset icon order'}
          </button>
          {hiddenPluginItems.length > 0 ? (
            <>
              <div className="activity-ctx-sep" role="separator" />
              <div className="activity-ctx-group">{zh ? '已隐藏的图标（点击恢复）' : 'Hidden icons (click to restore)'}</div>
              {hiddenPluginItems.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  className="activity-ctx-item"
                  data-testid={`activity-menu-restore-${it.key}`}
                  role="menuitem"
                  onClick={() => { showPluginIcon(it.key); setMenu(null); }}
                >
                  <span className="act-icon"><ViewIcon name={it.icon} /></span>
                  <span className="act-label">{it.title}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
