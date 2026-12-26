/**
 * RightDock — right-side plugin Activity Bar + view-container panel (VS Code
 * Secondary Side Bar style).
 *
 * Layout inside `<main className="workspace">` (flex row), after `<EditorGroups />`:
 *   [ EditorGroups (flex 1) ] [ right-dock panel (resizable) ] [ right-activity-bar (46px) ]
 *
 * Clicking a rail icon opens that view right inside the right panel (without
 * creating an editor tab). Clicking the same icon again collapses the panel.
 * "在中间打开" opens the full tab in the editor groups. Pure notifier plugins
 * (no views) never appear in the rail.
 */

import { useEffect, useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import { actions } from '../core/appStore';
import { resolveView, useViewRegistryVersion } from '../core/registry';
import { useLocale } from '../i18n/i18n';
import { refreshPlugins, usePlugins } from '../plugins/pluginsStore';
import { ViewIcon, UiIcon } from './icons';
import { buildRightRailItems } from './rightDockModel';
import {
  DEFAULT_RIGHT_DOCK_WIDTH,
  closeRightDock,
  setRightDockWidth,
  toggleRightDock,
  useRightDock,
} from './rightDockStore';

export function RightDock() {
  const { locale } = useLocale();
  const zh = locale.startsWith('zh');
  const { activeKey, width } = useRightDock();
  const pluginsState = usePlugins();
  const registryVersion = useViewRegistryVersion();

  useEffect(() => {
    if (!pluginsState.loaded && !pluginsState.loading) void refreshPlugins();
  }, [pluginsState.loaded, pluginsState.loading]);

  const items = useMemo(
    () => buildRightRailItems(pluginsState.plugins, resolveView),
    [pluginsState.plugins, registryVersion],
  );

  // Rendered even when the active item is hidden from the rail (e.g. plugin just disabled),
  // as long as the registry still resolves a component for its key.
  const activeEntry = activeKey ? resolveView(activeKey) : null;
  const activeItem = activeKey ? items.find((i) => i.key === activeKey) : undefined;
  const panelOpen = Boolean(activeKey);
  const ActiveView = activeEntry ? activeEntry.render : null;

  const onResizeDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev: MouseEvent) => {
      // handle sits on the left edge of the right dock: dragging left increases width
      setRightDockWidth(startW + (startX - ev.clientX));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  return (
    <>
      {panelOpen && activeKey ? (
        <aside className="right-dock" style={{ width }} data-testid="right-dock" aria-label={zh ? '插件功能区' : 'Plugin view container'}>
          <div
            className="right-dock-resizer"
            role="separator"
            aria-orientation="vertical"
            title={zh ? '拖动调整宽度，双击恢复默认' : 'Drag to resize, double-click to reset'}
            data-testid="right-dock-resizer"
            onMouseDown={onResizeDown}
            onDoubleClick={() => setRightDockWidth(DEFAULT_RIGHT_DOCK_WIDTH)}
          />
          <div className="right-dock-head">
            <span className="rdh-icon"><ViewIcon name={activeItem?.icon ?? activeEntry?.icon ?? 'plug'} /></span>
            <div className="rdh-text">
              <div className="rdh-title">{activeItem?.title ?? activeEntry?.title ?? activeKey}</div>
              {activeItem?.subtitle ? <div className="rdh-sub">{activeItem.subtitle}</div> : null}
            </div>
            <div className="spacer" />
            <button
              type="button"
              className="ghost rdh-btn"
              data-testid="right-dock-open-tab"
              title={zh ? '在中间编辑区打开完整标签页' : 'Open as an editor tab'}
              onClick={() => actions.openView(activeKey)}
            >
              {zh ? '在中间打开' : 'Open tab'}
            </button>
            <button
              type="button"
              className="icon-btn rdh-close"
              data-testid="right-dock-close"
              aria-label={zh ? '关闭右侧功能区' : 'Close panel'}
              title={zh ? '关闭' : 'Close'}
              onClick={closeRightDock}
            >
              ×
            </button>
          </div>
          <div className="right-dock-body" data-testid="right-dock-body">
            {ActiveView ? (
              <div className="right-dock-mount" key={activeKey}>
                <ActiveView viewKey={activeKey} />
              </div>
            ) : (
              <div className="pane-pad tiny" data-testid="right-dock-unavailable">
                {zh ? '该插件视图暂不可用（可能已被禁用或卸载）。' : 'This plugin view is unavailable (it may have been disabled or unloaded).'}
              </div>
            )}
          </div>
        </aside>
      ) : null}

      <nav className="right-activity-bar" data-testid="right-activity-bar" aria-label={zh ? '扩展功能区' : 'Extensions activity bar'}>
        {items.map((item) => {
          const active = panelOpen && activeKey === item.key;
          const label = `${item.title} · ${item.subtitle}`;
          return (
            <button
              key={item.key}
              type="button"
              className={`rab-btn${active ? ' on' : ''}`}
              data-key={item.key}
              data-plugin-id={item.pluginId}
              data-testid={`right-rail-btn-${item.key}`}
              title={label}
              aria-label={label}
              aria-pressed={active}
              onClick={() => toggleRightDock(item.key)}
            >
              <ViewIcon name={item.icon} />
            </button>
          );
        })}
        <div className="rab-spacer" />
        <button
          type="button"
          className="rab-btn"
          data-testid="right-rail-manage"
          title={zh ? '插件管理' : 'Manage extensions'}
          aria-label={zh ? '插件管理' : 'Manage extensions'}
          onClick={() => actions.openView('plugins')}
        >
          <UiIcon name="plugins" />
        </button>
      </nav>
    </>
  );
}

export default RightDock;
