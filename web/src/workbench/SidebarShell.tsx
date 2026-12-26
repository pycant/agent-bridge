/**
 * Sidebar shell (docs/gui/spec.md §6, mockup `.sidebar` + `.side-resizer`):
 *  - `<aside className="sidebar" style={{width}}>` wraps `<SidebarContent section=…/>`
 *    from `features/sidebar` (the sidebar agent owns the five panels);
 *  - 6px drag handle to the right: drag live (140–480px; < 200px on release collapses
 *    the sidebar via `actions.setSidebarVisible(false)`, otherwise clamps 220–480 and
 *    persists via `actions.setSidebarWidth`); double-click resets to 304px;
 *  - hidden when `sidebar.visible` is false (workbench expands to fill).
 */

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import {
  actions,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  SIDEBAR_COLLAPSE_WIDTH,
  useAppStore,
} from '../core/appStore';
import { useLocale, type I18nKey } from '../i18n/i18n';
import { SidebarContent } from '../features/sidebar';
import { PluginRailPanel } from './PluginRailPanel';
import { useLeftPluginPanelKey } from './leftPluginPanelStore';

export function SidebarShell() {
  const state = useAppStore();
  const { t } = useLocale();
  const pluginViewKey = useLeftPluginPanelKey();
  const { visible, section, width } = state.sidebar;
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const onResizeDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !visible) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let finalW = startW;
    cleanupRef.current?.();
    setDragging(true);
    setDragWidth(startW);
    document.body.classList.add('resizing');

    const move = (ev: MouseEvent) => {
      finalW = Math.max(140, Math.min(MAX_SIDEBAR_WIDTH, startW + (ev.clientX - startX)));
      setDragWidth(finalW);
    };
    const cleanup = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
    };
    const up = () => {
      cleanup();
      cleanupRef.current = null;
      setDragging(false);
      setDragWidth(null);
      if (finalW < SIDEBAR_COLLAPSE_WIDTH) {
        actions.setSidebarVisible(false);
      } else {
        actions.setSidebarWidth(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, finalW)));
      }
    };
    cleanupRef.current = cleanup;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };

  const styleWidth = dragging && dragWidth !== null ? dragWidth : width;

  return (
    <>
      <aside
        className={`sidebar${visible ? '' : ' hidden'}`}
        style={{ width: styleWidth }}
        aria-label={pluginViewKey ? undefined : t(`sidebar.${section}` as I18nKey)}
      >
        {pluginViewKey ? <PluginRailPanel viewKey={pluginViewKey} /> : <SidebarContent section={section} />}
      </aside>
      {visible ? (
        <div
          className={`side-resizer${dragging ? ' drag' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={t('sidebar.resizeTitle')}
          title={t('sidebar.resizeTitle')}
          onMouseDown={onResizeDown}
          onDoubleClick={() => actions.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
        />
      ) : null}
    </>
  );
}
