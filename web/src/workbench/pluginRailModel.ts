/**
 * Pure model for plugin feature icons in the left Activity Bar and the left-sidebar plugin panel.
 *
 * Icons come from:
 *  1. plugin-contributed views (`GET /api/plugins` → enabled + ok + views[]) —
 *     pure notifier plugins with no views are intentionally skipped;
 *  2. native React views registered in the workbench registry that belong to a
 *     feature/plugin (e.g. the `workbuddy-trigger` live status board).
 */

import type { IconName, PluginInfo } from '../api/types';
import { resolveView, type ViewEntry } from '../core/registry';
import { isIconName } from './icons';

export interface PluginRailItem {
  /** registry view key (`plugin:<id>:<viewKey>` or native key like `workbuddy-trigger`) */
  key: string;
  title: string;
  subtitle: string;
  icon: IconName;
  pluginId: string;
  source: 'plugin' | 'native';
}

/** Native React feature views that make good dockable right-rail panels. */
export const NATIVE_DOCK_VIEWS: { viewKey: string; title: string; icon: IconName }[] = [
  { viewKey: 'workbuddy-trigger', title: '自动触发状态', icon: 'timeline' },
];

function pickIcon(...candidates: unknown[]): IconName {
  for (const c of candidates) if (isIconName(c)) return c;
  return 'plug';
}

export function buildPluginRailItems(
  plugins: readonly PluginInfo[] | null | undefined,
  resolve: (key: string) => ViewEntry | null = resolveView,
): PluginRailItem[] {
  const out: PluginRailItem[] = [];
  const seen = new Set<string>();

  for (const p of plugins ?? []) {
    if (!p || !p.enabled || p.status !== 'ok') continue;
    const views = Array.isArray(p.views) ? p.views : [];
    for (const v of views) {
      if (!v || !v.key) continue;
      const key = v.id && v.id.trim() ? v.id.trim() : `plugin:${p.id}:${v.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        title: v.title || v.key,
        subtitle: p.name || p.id,
        icon: pickIcon(v.icon, p.icon),
        pluginId: p.id,
        source: 'plugin',
      });
    }
  }

  for (const n of NATIVE_DOCK_VIEWS) {
    const entry = resolve(n.viewKey);
    if (!entry || seen.has(n.viewKey)) continue;
    seen.add(n.viewKey);
    out.push({
      key: n.viewKey,
      title: entry.title || n.title,
      subtitle: 'workbuddy-trigger',
      icon: isIconName(entry.icon) ? entry.icon : n.icon,
      pluginId: 'workbuddy-trigger',
      source: 'native',
    });
  }

  return out;
}
