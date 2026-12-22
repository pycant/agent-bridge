/**
 * PluginsView — expanded Plugins tab view (key `plugins`, §7.1e / plugin-spec §8).
 *
 * Full-width management page for local plugins: KPI row (Installed / Enabled /
 * Views / Problems), plugin cards with status, description, permissions,
 * contributed views (click to open `plugin:<id>:<key>` tab), plugin settings
 * preview + Configure (Settings → Views & plugins), enable/disable switch
 * (disabling closes that plugin's tabs), per-plugin Reload, manifest path.
 * Empty state documents the plugin layout, scaffold & example plugins.
 */

import { useEffect, useState } from 'react';
import { actions, useAppStore } from '../../core/appStore';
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
import { openSettingsSection } from '../sidebar/events';
import '../sidebar/plugins-panel.css';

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

interface FieldPreview {
  section: string;
  title: string;
  key: string;
  label: string;
  type: string;
  def: string;
}

function fieldPreviews(p: PluginInfo): FieldPreview[] {
  const out: FieldPreview[] = [];
  for (const s of p.settings ?? []) {
    for (const f of s.fields ?? []) {
      const d = (f as { default?: unknown }).default;
      out.push({
        section: s.title || s.id,
        title: s.title || s.id,
        key: f.key,
        label: f.label || f.key,
        type: f.type || 'text',
        def: d === undefined ? '—' : typeof d === 'string' ? d : JSON.stringify(d),
      });
    }
  }
  return out;
}

export function PluginsView() {
  const { t } = useLocale();
  const store = usePlugins();
  const app = useAppStore();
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

  const groupCount = app.groups.length;

  return (
    <div className="sidebar-view plugins-view" data-testid="plugins-view">
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('views.kicker')}</div>
          <h2>{t('pluginPanel.title')}</h2>
          <p>{t('pluginPanel.expandedSub')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button type="button" className="ghost" data-testid="plugins-reload-all" disabled={busy === '__all__'} onClick={() => void reloadAll()}>
            {t('pluginPanel.reloadAll')}
          </button>
          <button type="button" className="ghost" data-testid="plugins-manage-settings" onClick={() => openSettingsSection('plugins')}>
            {t('pluginPanel.manageSettings')}
          </button>
        </div>
      </div>

      <div className="xv-body">
        <div className="plugins-expanded">
          <div className="kpis plug-kpis">
            <div className="kpi">
              <div className="kl">{t('pluginPanel.stats.installed')}</div>
              <div className="kv">{stats.installed}</div>
            </div>
            <div className="kpi">
              <div className="kl">{t('pluginPanel.stats.enabled')}</div>
              <div className="kv">{stats.enabled}</div>
            </div>
            <div className="kpi">
              <div className="kl">{t('pluginPanel.stats.views')}</div>
              <div className="kv">{stats.views}</div>
            </div>
            <div className="kpi">
              <div className="kl">{t('pluginPanel.stats.problems')}</div>
              <div className="kv">{stats.problems}</div>
            </div>
          </div>

          {store.error ? (
            <div className="plugin-error" role="alert">
              {t('pluginsSettings.error', { error: store.error })}
            </div>
          ) : null}

          {plugins.length === 0 ? (
            <div className="xcard">
              <div className="plug-empty" style={{ border: 0, margin: 0, padding: 10 }}>
                <b>{t('pluginPanel.empty.title')}</b>
                <div>{t('pluginPanel.empty.body')}</div>
                <div className="codeblock mono">
                  {'data/plugins/<id>/manifest.json\n{\n  "id": "my-plugin",\n  "name": "My plugin",\n  "version": "1.0.0",\n  "apiVersion": 1,\n  "main": "index.html",\n  "permissions": ["open-mail"],\n  "contributes": {\n    "views": [{ "key": "main", "title": "My view", "description": "..." }],\n    "settings": [{ "id": "my-plugin", "title": "My plugin", "fields": [\n      { "key": "flag", "label": "Flag", "type": "toggle", "default": true }\n    ] }]\n  }\n}'}
                </div>
                <div className="tiny" style={{ marginTop: 10 }}>
                  {t('pluginPanel.empty.hint')}
                </div>
                <div className="tiny" style={{ marginTop: 4 }}>
                  {t('pluginPanel.empty.docs')}
                </div>
              </div>
            </div>
          ) : (
            <div className="plug-plugin-list">
              {plugins.map((p) => {
                const rows = pluginViewRows(p);
                const perms = pluginPermissions(p);
                const problem = pluginProblemText(p);
                const fields = fieldPreviews(p);
                const usable = p.status === 'ok';
                const working = busy === p.id;
                const statusKey = `pluginsSettings.status.${p.status}`;
                const statusText = t(statusKey as Parameters<typeof t>[0]);
                return (
                  <div key={p.id} className={`plugin-card${p.enabled ? '' : ' off'}`} data-plugin-id={p.id} data-testid={`plugin-card-${p.id}`}>
                    <div className="plugin-card-head">
                      <span className={`plugin-status${usable ? (p.enabled ? '' : ' disabled') : ` ${p.status}`}`} />
                      <div className="plugin-name">
                        {p.name || p.id}
                        <code>{p.id}</code>
                        <span className="plugin-ver">
                          v{p.version} · apiVersion {p.apiVersion}
                        </span>
                      </div>
                      <span className={`plug-status-badge ${p.status}`} data-testid={`plugin-status-${p.id}`}>
                        {statusText}
                      </span>
                      <button
                        type="button"
                        className={`plug-switch${p.enabled ? ' on' : ''}`}
                        role="switch"
                        aria-checked={p.enabled}
                        aria-label={`${p.enabled ? t('pluginsSettings.disable') : t('pluginsSettings.enable')} ${p.name || p.id}`}
                        title={p.enabled ? t('pluginsSettings.disable') : t('pluginsSettings.enable')}
                        data-testid={`plugin-switch-${p.id}`}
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
                      <span className="badge">{t('pluginsSettings.apiVersion', { v: p.apiVersion })}</span>
                    </div>

                    <div className="plug-grid">
                      <div>
                        <div className="plug-col-title">
                          {p.kind === 'notifier' ? t('pluginPanel.notifier') : `${t('pluginPanel.views')} · ${rows.length}`}
                        </div>
                        {p.kind === 'notifier' ? (
                          <div className="plug-col-note">{t('pluginPanel.notifierHint')}</div>
                        ) : rows.length === 0 ? (
                          <div className="plug-col-note">{t('pluginPanel.noViews')}</div>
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
                              {row.description ? <span className="pv-desc">{row.description}</span> : null}
                              <span className="pv-go">›</span>
                            </button>
                          ))
                        )}
                        <p className="plug-col-note">{t('pluginPanel.viewsHint')}</p>
                      </div>

                      <div>
                        <div className="plug-col-title">
                          {t('pluginPanel.settingsLabel')} · {pluginSettingsFieldCount(p)}
                        </div>
                        {fields.length === 0 ? (
                          <div className="plug-col-note">{t('pluginPanel.noSettings')}</div>
                        ) : (
                          <div className="plug-settings-chips">
                            {fields.slice(0, 4).map((f) => (
                              <div key={`${f.section}.${f.key}`} className="plug-setting-row">
                                <b>{f.key}</b>
                                {f.label}
                                <span>{f.type}</span>
                              </div>
                            ))}
                            {fields.length > 4 ? (
                              <div className="plug-col-note">+{fields.length - 4}</div>
                            ) : null}
                          </div>
                        )}
                        {fields.length > 0 ? (
                          <div style={{ marginTop: 8 }}>
                            <button type="button" className="ghost" data-testid={`plugin-configure-${p.id}`} onClick={() => openSettingsSection('plugins')}>
                              {t('pluginPanel.configure')}
                            </button>
                          </div>
                        ) : null}
                        <p className="plug-col-note">{t('pluginPanel.settingsHint')}</p>
                      </div>
                    </div>

                    <div className="plug-card-foot">
                      <button type="button" className="ghost" data-testid={`plugin-reload-${p.id}`} disabled={working} onClick={() => void reloadOne(p)}>
                        {t('pluginsSettings.reloadOne')}
                      </button>
                      <span className="path">
                        plugins/{p.id}/{p.main || 'index.html'}
                      </span>
                      <span className="spacer" />
                      <span className="tiny">{t('pluginPanel.groupCount', { n: groupCount })}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {plugins.length > 0 ? (
            <div className="xnote" style={{ marginTop: 12 }}>
              {t('pluginPanel.backed')}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default PluginsView;
