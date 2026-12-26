/**
 * Plugins feature module (owner: workbench).
 *
 * Exports:
 *  - `registerPluginViews()` — called once from `src/views/index.ts`; idempotent.
 *      • pattern `plugin:` → iframe host (`PluginHost`, plugin-spec §4–§6)
 *      • pattern `custom:` → read-only saved view list (`SavedViewView`, plugin-spec §7)
 *  - plugins catalogue store (`usePlugins`, `refreshPlugins`, `findPlugin`, …)
 *  - `PluginHost` / `PluginViewWrapper` / `SavedViewView` + protocol constants
 */

import { registerViewPattern, type ViewEntry } from '../core/registry';
import { isIconName } from '../workbench/icons';
import { getView, parseCustomViewKey } from '../core/savedViews';
import { t as translate } from '../i18n/i18n';
import { PluginViewWrapper } from './PluginHost';
import { SavedViewView } from './SavedViewView';
import { getPluginView, parsePluginViewKey } from './pluginsStore';
import './plugins.css';

export * from './pluginsStore';
export {
  PluginHost,
  PluginViewWrapper,
  METHOD_PERMISSIONS,
  OPEN_COMMANDS,
  PLUGIN_READY_TIMEOUT_MS,
  methodPermission,
} from './PluginHost';
export { SavedViewView, filterSavedView, isConvUnread } from './SavedViewView';

/** `plugin:<id>:<key>` → tab title from the manifest view (fallback `Plugin · <id>:<key>`). */
export function pluginTabTitle(key: string): string {
  const hit = getPluginView(key);
  if (hit && hit.view.title) return hit.view.title;
  const parsed = parsePluginViewKey(key);
  const tail = parsed ? (parsed.viewKey ? `${parsed.pluginId}:${parsed.viewKey}` : parsed.pluginId) : key;
  return translate('tab.plugin', { key: tail });
}

/** `custom:<id>` → saved view title/icon (fallback `View · <id>`). */
export function customTabMeta(key: string): { title: string; icon: ViewEntry['icon'] } {
  const id = parseCustomViewKey(key);
  const view = id ? getView(id) : undefined;
  return {
    title: view?.title || translate('tab.custom', { id: id ?? '' }),
    icon: view?.icon ?? 'custom',
  };
}

function pluginEntry(key: string): ViewEntry {
  const hit = getPluginView(key);
  return {
    key,
    title: pluginTabTitle(key),
    icon: isIconName(hit?.view.icon) ? hit.view.icon : 'plug',
    kind: 'plugin',
    description: hit?.view.description,
    render: PluginViewWrapper,
  };
}

function customEntry(key: string): ViewEntry {
  const meta = customTabMeta(key);
  return {
    key,
    title: meta.title,
    icon: meta.icon,
    kind: 'custom',
    render: SavedViewView,
  };
}

/**
 * Register the `plugin:` and `custom:` view patterns (idempotent — already
 * registered patterns are skipped). Resolvers read the live store, so plugins /
 * saved views that arrive after registration resolve correctly on the next render.
 */
export function registerPluginViews(): void {
  try {
    registerViewPattern('plugin:', (key) => pluginEntry(key));
  } catch {
    /* pattern already registered */
  }
  try {
    registerViewPattern('custom:', (key) => customEntry(key));
  } catch {
    /* pattern already registered */
  }
}
