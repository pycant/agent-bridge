/**
 * ViewsPanel — built-in views, expanded sidebar views, enabled plugin views
 * and saved views (whole-row clickable, no Open buttons) (§6, §7.4).
 *
 * Plugin views are fetched lazily from `GET /api/plugins` and cached at module
 * level; saved views come from `useSavedViews()` (`localStorage['bridge.views.v1']`).
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { api } from '../../api/client';
import type { IconName, PluginInfo } from '../../api/types';
import { BUILTIN_MENU_VIEWS, menuViewKey } from '../../core/registry';
import { customViewKey, useSavedViews } from '../../core/savedViews';
import { actions, pickDefaultConv, useAppStore } from '../../core/appStore';
import { useLocale } from '../../i18n/i18n';
import { Icon } from './icons';

export interface PluginViewRow {
  key: string;
  title: string;
  description: string;
  pluginId: string;
  pluginName: string;
}

/** Flatten enabled, healthy plugins → their contributed views (`plugin:<id>:<key>`). */
export function flattenPluginViews(plugins: PluginInfo[] | null | undefined): PluginViewRow[] {
  const out: PluginViewRow[] = [];
  const seen = new Set<string>();
  for (const p of plugins ?? []) {
    if (!p || !p.enabled) continue;
    if (p.status === 'error' || p.status === 'incompatible') continue;
    for (const v of p.views ?? []) {
      if (!v || !v.key) continue;
      const key = v.id && v.id.trim() ? v.id.trim() : `plugin:${p.id}:${v.key}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        title: v.title || v.key,
        description: v.description || '',
        pluginId: p.id,
        pluginName: p.name || p.id,
      });
    }
  }
  return out;
}

/* ---------------- lazy plugin cache ---------------- */

let pluginViews: PluginViewRow[] | null = null;
let pluginViewsLoading = false;
let pluginViewsError: string | null = null;
let pluginViewsVersion = 0;
const pluginListeners = new Set<() => void>();

function bumpPlugins(): void {
  pluginViewsVersion += 1;
  for (const fn of Array.from(pluginListeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function subscribePlugins(fn: () => void): () => void {
  pluginListeners.add(fn);
  return () => { pluginListeners.delete(fn); };
}

function getPluginViewsVersion(): number {
  return pluginViewsVersion;
}

/** Load plugin views once (lazy, cached at module level). */
export function loadPluginViews(): void {
  if (pluginViews !== null || pluginViewsLoading) return;
  pluginViewsLoading = true;
  api.plugins().then(
    (list) => {
      pluginViews = flattenPluginViews(list);
      pluginViewsError = null;
      pluginViewsLoading = false;
      bumpPlugins();
    },
    (e) => {
      pluginViews = [];
      pluginViewsError = e instanceof Error ? e.message : String(e);
      pluginViewsLoading = false;
      bumpPlugins();
    },
  );
}

/** Test helper: forget the cached plugin list. */
export function resetPluginViewsCache(): void {
  pluginViews = null;
  pluginViewsLoading = false;
  pluginViewsError = null;
  bumpPlugins();
}

/** Test helper: was the plugin fetch attempted? */
export function getPluginViewsState(): { views: PluginViewRow[] | null; loading: boolean; error: string | null } {
  return { views: pluginViews, loading: pluginViewsLoading, error: pluginViewsError };
}

function usePluginViews(): PluginViewRow[] {
  useSyncExternalStore(subscribePlugins, getPluginViewsVersion, getPluginViewsVersion);
  useEffect(() => { loadPluginViews(); }, []);
  useEffect(() => {
    // If the app shell announces a plugin change, refresh lazily on next mount.
    const onChanged = () => { pluginViews = null; pluginViewsLoading = false; loadPluginViews(); };
    window.addEventListener('bridge:plugins-changed', onChanged);
    return () => window.removeEventListener('bridge:plugins-changed', onChanged);
  }, []);
  return pluginViews ?? [];
}

interface RowProps {
  icon: IconName | string;
  title: string;
  desc: string;
  tag?: string;
  disabled?: boolean;
  titleAttr?: string;
  testId: string;
  onClick: () => void;
}

function ViewRow({ icon, title, desc, tag, disabled, titleAttr, testId, onClick }: RowProps) {
  return (
    <button
      type="button"
      className={`sv-row${disabled ? ' disabled' : ''}`}
      title={titleAttr ?? title}
      disabled={disabled}
      aria-disabled={disabled ? 'true' : undefined}
      data-testid={testId}
      onClick={onClick}
    >
      <span className="si"><Icon name={icon} /></span>
      <div className="info">
        <b>{title}{tag ? <span className="tagv">{tag}</span> : null}</b>
        {desc ? <small>{desc}</small> : null}
      </div>
    </button>
  );
}

export function ViewsPanel() {
  const { t } = useLocale();
  const { snapshot } = useAppStore();
  const saved = useSavedViews();
  const pluginViewRows = usePluginViews();

  const defaultConv = useMemo(() => pickDefaultConv(snapshot), [snapshot]);
  const builtin = BUILTIN_MENU_VIEWS.filter((v) => v.group === 'core');
  const expanded = BUILTIN_MENU_VIEWS.filter((v) => v.group === 'expanded');
  const total = builtin.length + expanded.length + pluginViewRows.length + saved.length;

  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('sidebar.views')}</span>
        <span className="pill-count" data-testid="views-count">{total}</span>
        <div className="spacer" />
      </div>
      <p className="sv-sub">{t('views.subtitle')}</p>
      <div className="sv-scroll" data-testid="views-list">
        <div className="sv-group">{t('views.group.builtin')}</div>
        {builtin.map((v) => {
          const key = menuViewKey(v.key, defaultConv);
          const name = t(v.titleKey);
          const desc = t(v.descKey);
          const disabled = !key;
          return (
            <ViewRow
              key={`builtin:${v.key}`}
              icon={v.icon}
              title={name}
              desc={desc}
              disabled={disabled}
              titleAttr={disabled ? t('views.noConv') : t('views.openViewTitle', { name })}
              testId={`view-row-${v.key}`}
              onClick={() => { if (key) actions.openView(key); }}
            />
          );
        })}

        <div className="sv-group">{t('views.group.expanded')}</div>
        {expanded.map((v) => {
          const key = menuViewKey(v.key, defaultConv);
          const name = t(v.titleKey);
          return (
            <ViewRow
              key={`expanded:${v.key}`}
              icon={v.icon}
              title={name}
              desc={t(v.descKey)}
              titleAttr={t('views.openViewTitle', { name })}
              testId={`view-row-${v.key}`}
              onClick={() => { if (key) actions.openView(key); }}
            />
          );
        })}

        {pluginViewRows.length > 0 ? (
          <>
            <div className="sv-group">{t('views.group.plugins')}</div>
            {pluginViewRows.map((v) => (
              <ViewRow
                key={v.key}
                icon="plug"
                title={v.title}
                desc={v.description}
                tag={t('views.pluginTag')}
                titleAttr={t('views.openViewTitle', { name: v.title })}
                testId={`view-row-${v.key}`}
                onClick={() => actions.openView(v.key)}
              />
            ))}
          </>
        ) : null}

        <div className="sv-group">{t('views.group.saved')}</div>
        {saved.length === 0 ? (
          <div className="sv-empty">{t('views.savedEmpty')}</div>
        ) : (
          saved.map((v) => (
            <ViewRow
              key={v.id}
              icon={v.icon}
              title={v.title}
              desc={t('views.savedDesc', { group: v.group, sort: v.sort })}
              tag={t('views.savedTag')}
              titleAttr={t('views.openViewTitle', { name: v.title })}
              testId={`view-row-custom-${v.id}`}
              onClick={() => actions.openView(customViewKey(v.id))}
            />
          ))
        )}
      </div>
    </>
  );
}
