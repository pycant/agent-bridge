/**
 * PluginRailPanel — renders a plugin/extension functional view inside the left
 * sidebar (`<aside className="sidebar">`), shown when a plugin icon in the left
 * Activity Bar is active (VS Code view-container behaviour).
 *
 * Header has: icon + view title, "open as editor tab" expand button and a close
 * button that returns to the previous built-in section panel.
 */

import { actions } from '../core/appStore';
import { resolveView } from '../core/registry';
import { useLocale } from '../i18n/i18n';
import { ViewIcon } from './icons';
import { setLeftPluginPanel } from './leftPluginPanelStore';
import { TriggerSidebarSummary } from '../features/trigger/TriggerSidebarSummary';
import { openTriggerLiveView } from '../features/trigger/liveViewSettings';

export function PluginRailPanel({ viewKey }: { viewKey: string }) {
  const { locale } = useLocale();
  const zh = locale.startsWith('zh');
  const entry = resolveView(viewKey);
  const isTriggerSummary = viewKey === 'workbuddy-trigger';
  const ActiveView = entry ? entry.render : null;
  const title = isTriggerSummary ? '自动触发 · 摘要' : (entry?.title ?? viewKey);
  const icon = entry?.icon ?? 'plug';

  return (
    <div className="sidebar-plugin-panel" data-testid="left-plugin-panel" data-key={viewKey}>
      <div className="side-head">
        <div className="spp-head-title">
          <ViewIcon name={icon} />
          <span className="side-title" data-testid="left-plugin-panel-title">{title}</span>
        </div>
        <div className="spacer" />
        <button
          type="button"
          className="ghost"
          data-testid="left-plugin-open-tab"
          title={zh ? '在中间编辑区打开完整标签页' : 'Open as editor tab'}
          onClick={() => { if (isTriggerSummary) openTriggerLiveView(); else actions.openView(viewKey); }}
          style={{ height: 24, fontSize: 11, padding: '0 7px' }}
        >
          {zh ? '在中间打开' : 'Open tab'}
        </button>
        <button
          type="button"
          className="icon-btn"
          data-testid="left-plugin-close"
          aria-label={zh ? '返回原面板' : 'Back to section panel'}
          title={zh ? '返回原面板' : 'Back to section panel'}
          onClick={() => setLeftPluginPanel(null)}
        >
          ×
        </button>
      </div>
      <div className="spp-body" data-testid="left-plugin-body">
        {isTriggerSummary ? (
          <TriggerSidebarSummary />
        ) : ActiveView ? (
          <div className="spp-mount" key={viewKey}>
            <ActiveView viewKey={viewKey} />
          </div>
        ) : (
          <div className="pane-pad tiny" data-testid="left-plugin-unavailable">
            {zh ? '该插件视图暂不可用（可能已被禁用或卸载）。' : 'This plugin view is unavailable (it may have been disabled or unloaded).'}
          </div>
        )}
      </div>
    </div>
  );
}

export default PluginRailPanel;
