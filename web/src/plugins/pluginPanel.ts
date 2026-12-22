/**
 * Plugin panel shared model + actions (sidebar Plugins panel & expanded
 * Plugins view). Reuses the plugins store (pluginsStore.ts) and the same
 * enable/disable/reload semantics as Settings → Views & plugins:
 *   - disabling a plugin closes every open `plugin:<id>:*` tab
 *   - toggles/reloads re-fetch GET /api/plugins
 *   - read-only helpers (stats / problem text / settings field count) are pure
 *     and unit-tested in __tests__/pluginPanel.test.ts
 */

import { api, toBridgeApiError } from '../api/client';
import type { PluginInfo, PluginViewContribution } from '../api/types';
import { actions, getAppState } from '../core/appStore';
import { bumpPluginReload, refreshPlugins } from './pluginsStore';

export interface PluginStats {
  installed: number;
  enabled: number;
  views: number;
  problems: number;
  settingsFields: number;
}

export interface PluginViewRow {
  key: string;
  title: string;
  description: string;
  tabKey: string;
  icon: string;
}

export function pluginTabKey(pluginId: string, viewKey: string): string {
  return `plugin:${pluginId}:${viewKey}`;
}

export function pluginViewRows(plugin: PluginInfo): PluginViewRow[] {
  const views = Array.isArray(plugin.views) ? plugin.views : [];
  return views.map((v: PluginViewContribution) => ({
    key: v.key,
    title: v.title || v.key || 'view',
    description: v.description || '',
    tabKey: pluginTabKey(plugin.id, v.key),
    icon: 'plug',
  }));
}

export function pluginSettingsFieldCount(plugin: PluginInfo): number {
  const settings = Array.isArray(plugin.settings) ? plugin.settings : [];
  return settings.reduce((n, s) => n + (Array.isArray(s?.fields) ? s.fields.length : 0), 0);
}

export function pluginStats(plugins: PluginInfo[]): PluginStats {
  const list = Array.isArray(plugins) ? plugins : [];
  return {
    installed: list.length,
    enabled: list.filter((p) => p.enabled).length,
    views: list.reduce((n, p) => n + (Array.isArray(p.views) ? p.views.length : 0), 0),
    problems: list.filter((p) => p.status !== 'ok').length,
    settingsFields: list.reduce((n, p) => n + pluginSettingsFieldCount(p), 0),
  };
}

export function pluginProblemText(plugin: PluginInfo): string | null {
  const parts: string[] = [];
  if (plugin.error) parts.push(String(plugin.error));
  if (Array.isArray(plugin.errors)) {
    for (const e of plugin.errors) {
      const s = String(e ?? '').trim();
      if (s && !parts.includes(s)) parts.push(s);
    }
  }
  if (parts.length === 0 && plugin.status !== 'ok') {
    parts.push(plugin.status === 'incompatible' ? 'incompatible apiVersion' : 'plugin failed to load');
  }
  return parts.length ? parts.join(' · ') : null;
}

export function pluginPermissions(plugin: PluginInfo): string[] {
  const perms = Array.isArray(plugin.permissions) ? plugin.permissions : [];
  return perms.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim());
}

export function isPluginUsable(plugin: PluginInfo): boolean {
  return plugin.status === 'ok';
}

/** Close every tab belonging to a plugin (used when disabling it). */
export function closePluginTabs(pluginId: string): number {
  const prefix = `plugin:${pluginId}:`;
  const snapshot = getAppState();
  const targets: { gid: string; key: string }[] = [];
  for (const g of snapshot.groups) {
    for (const key of g.tabs) {
      if (key.startsWith(prefix)) targets.push({ gid: g.id, key });
    }
  }
  for (const x of targets) actions.closeTab(x.gid, x.key);
  return targets.length;
}

export interface PluginOpResult {
  ok: boolean;
  action?: 'enable' | 'disable' | 'reload';
  error?: string;
}

export async function togglePluginEnabled(plugin: PluginInfo): Promise<PluginOpResult> {
  if (!isPluginUsable(plugin)) return { ok: false, error: 'plugin unavailable' };
  const action: 'enable' | 'disable' = plugin.enabled ? 'disable' : 'enable';
  try {
    await api.pluginAction(plugin.id, action);
    if (action === 'disable') closePluginTabs(plugin.id);
    await refreshPlugins();
    return { ok: true, action };
  } catch (e) {
    return { ok: false, action, error: toBridgeApiError(e).message };
  }
}

export async function reloadPluginAction(plugin: PluginInfo): Promise<PluginOpResult> {
  try {
    await api.pluginAction(plugin.id, 'reload');
    bumpPluginReload(plugin.id);
    await refreshPlugins();
    return { ok: true, action: 'reload' };
  } catch (e) {
    return { ok: false, action: 'reload', error: toBridgeApiError(e).message };
  }
}

export async function reloadAllPluginsAction(): Promise<PluginOpResult> {
  try {
    await refreshPlugins();
    return { ok: true, action: 'reload' };
  } catch (e) {
    return { ok: false, action: 'reload', error: toBridgeApiError(e).message };
  }
}
