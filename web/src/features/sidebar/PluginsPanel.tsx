/**
 * PluginsPanel — sidebar section `plugins` (§7.1e).
 *
 * Compact catalogue of installed local plugins (GET /api/plugins):
 * status dot + name/id/version, description, permission chips, contributed
 * views as whole-row buttons (`actions.openView('plugin:<id>:<key>')`),
 * enable/disable switch (disabling closes that plugin's tabs), Reload,
 * and an entry into Settings → Views & plugins. Header ⤢ opens the expanded
 * `plugins` tab view.
 */

import { useEffect, useState } from 'react';
import { actions } from '../../core/appStore';
import { useLocale } from '../../i18n/i18n';
import { refreshPlugins, usePlugins } from '../../plugins/pluginsStore';
import {
  pluginPermissions,
  pluginProblemText,
  pluginSettingsFieldCount,
  pluginStats,
  pluginViewRows,
  reloadAllPluginsAction,
  reloadPluginAction,
  togglePluginEnabled,
} from '../../plugins/pluginPanel';
import type { PluginInfo } from '../../api/types';
import { openSettingsSection } from './events';
import './plugins-panel.css';

function PlugIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-3.2 3.9V13h-1.6v-3.1A4 4 0 0 1 4 7.5z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PluginsPanel() {
  const { t } = useLocale();
  const store = usePlugins();
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void refreshPlugins();
  }, []);

  const plugins: PluginInfo[] = store.plugins ?? [];
  const stats = pluginStats(plugins);

  const reloadAll = async () => {
    setBusy('__all__');
    const r = await reloadAllPluginsAction();
    setBusy(null);
    actions.setToast(r.ok ? t('pluginsSettings.reloaded') : t('pluginsSettings.actionFailed', { error: r.error || '' }), r.ok ? 'ok' : 'error');
  };

  const toggle = async (p: PluginInfo) => {
    setBusy(p.id);
    const r = await togglePluginEnabled(p);
    setBusy(null);
    if (!r.ok) {
      actions.setToast(t('pluginsSettings.actionFailed', { error: r.error || '' }), 'error');
      return;
    }
    actions.setToast(
      r.action === 'disable'
        ? t('pluginsSettings.disabledToast', { name: p.name || p.id })
        : t('pluginsSettings.enabledToast', { name: p.name || p.id }),
      'ok',
    );
  };

  const reloadOne = async (p: PluginInfo) => {
    setBusy(p.id);
    const r = await reloadPluginAction(p);
    setBusy(null);
    actions.setToast(r.ok ? t('pluginsSettings.reloaded') : t('pluginsSettings.actionFailed', { error: r.error || '' }), r.ok ? 'ok' : 'error');
  };

  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('pluginPanel.title')}</span>
        <span className="pill-count">{plugins.length}</span>
        <div className="spacer" />
        <button
          type="button"
          className="icon-btn"
          data-testid="plugins-reload"
          title={t('pluginPanel.reloadAll')}
          aria-label={t('pluginPanel.reloadAll')}
          disabled={busy === '__all__'}
          onClick={() => void reloadAll()}
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.8v2.7h-2.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-btn expand-btn"
          data-testid="plugins-expand"
          title={t('pluginPanel.openTab')}
          aria-label={t('pluginPanel.openTab')}
          onClick={() => actions.openView('plugins')}
        >
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M9.5 2.5h4v4M13.5 2.5L8.8 7.2M6.5 13.5h-4v-4M2.5 13.5l4.7-4.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <p className="sv-sub">{t('pluginPanel.sub')}</p>

      <div className="plugin-panel-scroll" data-testid="plugins-panel">
        {store.error ? (
          <div className="plugin-error" role="alert">
            {t('pluginsSettings.error', { error: store.error })}
          </div>
        ) : null}

        {plugins.length === 0 ? (
          <div className="plug-empty">
            <b>{t('pluginPanel.empty.title')}</b>
            <div>{t('pluginPanel.empty.body')}</div>
            <div className="codeblock mono">
              {'data/plugins/<id>/manifest.json\n{\n  "id": "my-plugin", "version": "1.0.0", "apiVersion": 1,\n  "main": "index.html", "permissions": ["open-mail"],\n  "contributes": { "views": [{ "key": "main", "title": "My view" }] }\n}'}
            </div>
            <div className="tiny" style={{ marginTop: 8 }}>
              {t('pluginPanel.empty.hint')}
            </div>
          </div>
        ) : null}

        {plugins.map((p) => {
          const rows = pluginViewRows(p);
          const perms = pluginPermissions(p);
          const problem = pluginProblemText(p);
          const fields = pluginSettingsFieldCount(p);
          const usable = p.status === 'ok';
          const working = busy === p.id;
          return (
            <div key={p.id} className={`plugin-card${p.enabled ? '' : ' off'}`} data-plugin-id={p.id} data-testid={`plugin-card-${p.id}`}>
              <div className="plugin-card-head">
                <span className={`plugin-status${usable ? (p.enabled ? '' : ' disabled') : ` ${p.status}`}`} />
                <div className="plugin-name">
                  {p.name || p.id}
                  <code>{p.id}</code>
                  <span className="plugin-ver">v{p.version}</span>
                </div>
                <button
                  type="button"
                  className={`plug-switch${p.enabled ? ' on' : ''}`}
                  title={p.enabled ? t('pluginsSettings.disable') : t('pluginsSettings.enable')}
                  aria-label={`${p.enabled ? t('pluginsSettings.disable') : t('pluginsSettings.enable')} ${p.name || p.id}`}
                  aria-checked={p.enabled}
                  role="switch"
                  disabled={!usable || working}
                  onClick={() => void toggle(p)}
                />
              </div>

              {p.description ? <p className="plugin-desc">{p.description}</p> : null}
              {p.kind === 'notifier' ? (
                <div className="plugin-perms" data-testid={`plugin-notifier-${p.id}`}>
                  <span className="lbl">{t('pluginPanel.notifier')}</span>
                  {(p.platforms && p.platforms.length ? p.platforms : ['*']).map((pf) => (
                    <span key={pf} className="badge">{pf === '*' ? t('pluginPanel.notifierAll') : pf}</span>
                  ))}
                </div>
              ) : null}
              {problem ? (
                <div className="plugin-error" role="alert">
                  {t('pluginsSettings.error', { error: problem })}
                </div>
              ) : null}

              <div className="plugin-perms">
                <span className="lbl">{t('pluginPanel.permissions')}</span>
                {perms.length ? (
                  perms.map((perm) => (
                    <span key={perm} className="badge">
                      {perm}
                    </span>
                  ))
                ) : (
                  <span className="badge">{t('pluginPanel.readonly')}</span>
                )}
              </div>

              <div className="plugin-views">
                <div className="plugin-views-label">
                  {p.kind === 'notifier' ? t('pluginPanel.notifier') : `${t('pluginPanel.views')} · ${rows.length}`}
                </div>
                {p.kind === 'notifier' ? (
                  <div className="tiny" data-testid={`plugin-notifier-hint-${p.id}`}>{t('pluginPanel.notifierHint')}</div>
                ) : rows.length === 0 ? (
                  <div className="tiny">{t('pluginPanel.noViews')}</div>
                ) : (
                  rows.map((row) => (
                    <button
                      key={row.key}
                      type="button"
                      className="plugin-view-row"
                      data-testid={`plugin-open-${p.id}-${row.key}`}
                      disabled={!p.enabled}
                      title={t('pluginPanel.openViewTitle', { title: row.title })}
                      onClick={() => actions.openView(row.tabKey)}
                    >
                      <span className="pv-ico">
                        <PlugIcon />
                      </span>
                      <span className="pv-title">{row.title}</span>
                      <span className="pv-go">›</span>
                    </button>
                  ))
                )}
              </div>

              <div className="plugin-card-actions">
                <button type="button" className="ghost" disabled={working} onClick={() => void reloadOne(p)}>
                  {t('pluginsSettings.reloadOne')}
                </button>
                {fields > 0 ? (
                  <button type="button" className="ghost" onClick={() => openSettingsSection('plugins')}>
                    {t('pluginPanel.configure')} · {fields}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}

        {plugins.length > 0 ? (
          <div className="cand-note tiny">
            {t('pluginPanel.statsLine', { installed: stats.installed, enabled: stats.enabled, views: stats.views })}
            <br />
            {t('pluginPanel.backed')}
          </div>
        ) : null}
      </div>
    </>
  );
}

export default PluginsPanel;
