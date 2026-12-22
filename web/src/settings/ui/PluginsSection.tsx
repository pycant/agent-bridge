/**
 * Settings → Views & plugins (docs/gui/spec.md §8.3, plugin-spec.md §6–§8, mockup
 * `[data-panel="plugins"]`):
 *  - BUILT-IN VIEWS: informational list of the eight built-in views;
 *  - PLUGINS: `GET /api/plugins` rows — name, `local · v…` tag, version/apiVersion,
 *    status + error text, permission chips, enable/disable switch
 *    (`POST /api/plugins/:id/enable|disable`, disabling closes that plugin's tabs),
 *    Reload (`POST /api/plugins/:id/reload`, bumps the iframe remount counter), and a
 *    generic form for every `contributes.settings` field (toggle / select / number /
 *    text / textarea with default / min / max / pattern / help) persisted through
 *    `PUT /api/plugins/:id/state`;
 *  - SAVED VIEWS: see `SavedViewsAdmin`.
 */

import { useEffect, useMemo, useState } from 'react';
import type { PluginInfo, PluginSettingField } from '../../api/types';
import { api, toBridgeApiError } from '../../api/client';
import { actions, getAppState } from '../../core/appStore';
import { useSavedViews } from '../../core/savedViews';
import { useLocale, type TranslateParams } from '../../i18n/i18n';
import { Select } from '../../ui/Select';
import {
  bumpPluginReload,
  loadPluginSettings,
  pluginSettingsDefaults,
  refreshPlugins,
  savePluginSettings,
  usePluginSettings,
  usePlugins,
} from '../../plugins/pluginsStore';
import { BUILTIN_MENU_VIEWS } from '../../core/registry';
import { useSettings } from '../settingsStore';
import { SavedViewsAdmin } from './SavedViewsAdmin';

type Translator = (key: string, params?: TranslateParams) => string;

const SETTINGS_STATUS_KEY: Record<string, string> = {
  ok: 'pluginsSettings.status.ok',
  error: 'pluginsSettings.status.error',
  incompatible: 'pluginsSettings.status.incompatible',
};

export interface PluginsSectionProps {
  /** `health.dataDir` when known (shown in plugin paths) */
  dataDir?: string;
}

export function PluginsSection({ dataDir }: PluginsSectionProps) {
  const { t: rawT } = useLocale();
  const t = rawT as unknown as Translator;
  const store = usePlugins();
  const settings = useSettings();
  useSavedViews(); // subscribe so the count/labels stay in sync

  useEffect(() => {
    void refreshPlugins();
  }, []);

  const pluginsPath = dataDir ? `${dataDir.replace(/[\\/]+$/, '')}/plugins` : 'data/plugins';

  const closePluginTabs = (id: string) => {
    const prefix = `plugin:${id}:`;
    const snapshot = getAppState();
    const targets: { gid: string; key: string }[] = [];
    for (const g of snapshot.groups) {
      for (const key of g.tabs) {
        if (key.startsWith(prefix)) targets.push({ gid: g.id, key });
      }
    }
    for (const x of targets) actions.closeTab(x.gid, x.key);
  };

  const togglePlugin = async (p: PluginInfo) => {
    if (p.status !== 'ok') return;
    const action = p.enabled ? 'disable' : 'enable';
    try {
      await api.pluginAction(p.id, action);
      if (action === 'disable') closePluginTabs(p.id);
      await refreshPlugins();
      actions.setToast(action === 'disable' ? t('pluginsSettings.disabledToast', { name: p.name || p.id }) : t('pluginsSettings.enabledToast', { name: p.name || p.id }), 'ok');
    } catch (e) {
      actions.setToast(t('pluginsSettings.actionFailed', { error: toBridgeApiError(e).message }), 'error');
    }
  };

  const reloadPlugin = async (p: PluginInfo) => {
    try {
      await api.pluginAction(p.id, 'reload');
      bumpPluginReload(p.id);
      await refreshPlugins();
      actions.setToast(t('pluginsSettings.reloaded'), 'ok');
    } catch (e) {
      actions.setToast(t('pluginsSettings.actionFailed', { error: toBridgeApiError(e).message }), 'error');
    }
  };

  const reloadAll = async () => {
    await refreshPlugins();
    actions.setToast(t('pluginsSettings.reloaded'), 'ok');
  };

  return (
    <section data-panel-inner="plugins">
      <h3 className="set-h">{t('pluginsSettings.title')}</h3>
      <p className="set-sub">{t('pluginsSettings.sub')}</p>

      <div className="set-group">{t('pluginsSettings.group.builtin')}</div>
      {BUILTIN_MENU_VIEWS.map((v) => (
        <div className="set-row" key={v.key}>
          <div className="info">
            <b>
              {t(v.titleKey)}
              <span className="tagv">{t('pluginsSettings.builtinTag')}</span>
            </b>
            <small>{t(v.descKey)}</small>
          </div>
        </div>
      ))}

      <div className="set-group">{t('pluginsSettings.group.plugins')}</div>

      {store.error ? (
        <div className="banner error" style={{ marginBottom: 8 }}>
          <div className="grow">{t('pluginsSettings.loadFailed', { error: store.error })}</div>
          <button type="button" className="ghost" onClick={() => void refreshPlugins()}>{t('common.retry')}</button>
        </div>
      ) : null}

      {store.loading && !store.plugins.length ? <div className="xnote">{t('common.loading')}</div> : null}

      {!store.loading && !store.error && !store.plugins.length ? (
        <div className="xnote" data-plugins-empty="1">{t('pluginsSettings.empty', { path: pluginsPath })}</div>
      ) : null}

      {store.plugins.map((p) => (
        <PluginBlock
          key={p.id}
          plugin={p}
          t={t}
          onToggle={togglePlugin}
          onReload={reloadPlugin}
        />
      ))}

      <div className="codeblock">{`${pluginsPath}/<id>/manifest.json\n{ "id": "decision-queue", "views": [{ "key": "decisions", "title": "Decision queue" }] }`}</div>

      <div className="set-actions">
        <button type="button" className="ghost" data-plugins-reload="1" onClick={() => void reloadAll()}>
          {t('pluginsSettings.reload')}
        </button>
        <span className="tiny">{t('pluginsSettings.openFolderHint', { path: pluginsPath })}</span>
      </div>

      <div style={{ marginTop: 14 }}>
        <SavedViewsAdmin t={t} settings={settings} />
      </div>

      <div className="xnote" style={{ marginTop: 10 }}>
        {t('pluginsSettings.referenceNote')}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* One plugin row + its settings form                                  */
/* ------------------------------------------------------------------ */

interface PluginBlockProps {
  plugin: PluginInfo;
  t: Translator;
  onToggle: (p: PluginInfo) => Promise<void>;
  onReload: (p: PluginInfo) => Promise<void>;
}

function PluginBlock({ plugin: p, t, onToggle, onReload }: PluginBlockProps) {
  const [busy, setBusy] = useState(false);
  const ok = p.status === 'ok';
  const perms = Array.isArray(p.permissions) ? p.permissions : [];
  const statusKey = SETTINGS_STATUS_KEY[p.status];
  const statusLabel = statusKey ? t(statusKey) : p.status;

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="plugin-block" data-plugin-id={p.id}>
      <div className="plugin-row">
        <div className="info">
          <b>
            {p.name || p.id}
            <span className="tagv">{t('pluginsSettings.versionTag', { version: p.version || '—' })}</span>
          </b>
          <div className="plugin-sub">{p.description || p.id}</div>
          <div className="plugin-perms">
            <span className={`badge${ok ? '' : ' cand'}`} data-plugin-status={p.status}>{statusLabel}</span>
            {perms.length ? (
              perms.map((perm) => <span key={perm} className="perm">{perm}</span>)
            ) : (
              <span className="tiny">{t('pluginsSettings.noPermissions')}</span>
            )}
            {p.apiVersion !== undefined && p.apiVersion !== null ? (
              <span className="tiny">{t('pluginsSettings.apiVersion', { v: p.apiVersion })}</span>
            ) : null}
          </div>
        </div>
        <div className="plugin-controls">
          <button
            type="button"
            className="ghost sm"
            data-plugin-reload={p.id}
            disabled={busy}
            onClick={() => void run(() => onReload(p))}
          >
            {t('pluginsSettings.reloadOne')}
          </button>
          <button
            type="button"
            className={`switch${p.enabled ? ' on' : ''}`}
            role="switch"
            data-plugin-switch={p.id}
            aria-checked={p.enabled}
            aria-label={`${p.enabled ? t('pluginsSettings.disable') : t('pluginsSettings.enable')} ${p.name || p.id}`}
            disabled={!ok || busy}
            onClick={() => void run(() => onToggle(p))}
          />
        </div>
      </div>

      {!ok ? (
        <div className="banner error" role="alert">
          <div className="grow">{t('pluginsSettings.error', { error: p.error || p.status })}</div>
        </div>
      ) : null}

      {ok && Array.isArray(p.settings) && p.settings.length ? <PluginSettingsForm plugin={p} t={t} /> : null}
    </div>
  );
}

interface PluginSettingsFormProps {
  plugin: PluginInfo;
  t: Translator;
}

function PluginSettingsForm({ plugin: p, t }: PluginSettingsFormProps) {
  const raw = usePluginSettings(p.id);
  const groups = useMemo(() => (Array.isArray(p.settings) ? p.settings : []), [p.settings]);
  const defaults = useMemo(() => pluginSettingsDefaults(p), [p]);
  const [values, setValues] = useState<Record<string, unknown>>(() => ({ ...defaults, ...(raw ?? {}) }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState<boolean>(Boolean(raw));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadPluginSettings(p.id).then((st) => {
      if (!alive) return;
      setValues({ ...defaults, ...(st ?? {}) });
      setLoaded(true);
    });
    return () => { alive = false; };
  }, [p.id, defaults]);

  const setVal = (key: string, value: unknown) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const validate = (): Record<string, string> => {
    const errs: Record<string, string> = {};
    for (const g of groups) {
      for (const f of g.fields ?? []) {
        if (!f || !f.key) continue;
        const val = values[f.key];
        if (f.pattern && val !== undefined && val !== null && String(val) !== '') {
          try {
            if (!new RegExp(f.pattern).test(String(val))) errs[f.key] = t('pluginsSettings.fieldPattern', { pattern: f.pattern });
          } catch { /* ignore invalid manifest pattern */ }
        }
        if (f.type === 'number' && val !== undefined && val !== null && String(val) !== '') {
          const n = Number(val);
          if (!Number.isFinite(n)) errs[f.key] = t('pluginsSettings.fieldNumber');
          else if (f.min !== undefined && n < f.min) errs[f.key] = t('pluginsSettings.fieldMin', { min: f.min });
          else if (f.max !== undefined && n > f.max) errs[f.key] = t('pluginsSettings.fieldMax', { max: f.max });
        }
      }
    }
    return errs;
  };

  const save = async () => {
    const errs = validate();
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const cur = (await loadPluginSettings(p.id)) ?? {};
      const next: Record<string, unknown> = { ...cur };
      for (const g of groups) {
        for (const f of g.fields ?? []) {
          if (!f || !f.key) continue;
          let v = values[f.key];
          if (f.type === 'number' && v !== undefined && v !== null && String(v) !== '') v = Number(v);
          next[f.key] = v === undefined ? null : v;
        }
      }
      const saved = await savePluginSettings(p.id, next);
      setValues({ ...defaults, ...(saved ?? {}) });
      actions.setToast(t('settings.saved'), 'ok');
    } catch (e) {
      actions.setToast(t('pluginsSettings.actionFailed', { error: toBridgeApiError(e).message }), 'error');
    } finally {
      setSaving(false);
    }
  };

  const renderField = (f: PluginSettingField) => {
    const key = f.key;
    const val = values[key];
    const err = errors[key];
    const label = f.label || key;
    const inputId = `pf-${p.id}-${key}`;
    const help = f.help ? <span className="tiny">{f.help}</span> : null;
    const errEl = err ? <span className="pf-err" role="alert">{err}</span> : null;

    if (f.type === 'toggle') {
      const on = val === true || val === 'true';
      return (
        <div className="pf-row" key={key} data-field={key}>
          <label className="pf-label" htmlFor={inputId}>{label}</label>
          <div className="pf-ctl">
            <button
              id={inputId}
              type="button"
              className={`switch${on ? ' on' : ''}`}
              role="switch"
              data-field-toggle={key}
              aria-checked={on}
              aria-label={label}
              onClick={() => setVal(key, !on)}
            />
            {help}
            {errEl}
          </div>
        </div>
      );
    }

    if (f.type === 'select') {
      const opts = (f.options ?? []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
      return (
        <div className="pf-row" key={key} data-field={key}>
          <label className="pf-label" htmlFor={inputId}>{label}</label>
          <div className="pf-ctl">
            <Select
              id={inputId}
              className="select"
              dataAttrs={{ 'data-field-select': key }}
              ariaLabel={label}
              value={val === undefined || val === null ? '' : String(val)}
              onChange={(v) => setVal(key, v)}
              options={opts.map((o) => ({ value: o.value, label: o.label }))}
            />
            {help}
            {errEl}
          </div>
        </div>
      );
    }

    if (f.type === 'number') {
      return (
        <div className="pf-row" key={key} data-field={key}>
          <label className="pf-label" htmlFor={inputId}>{label}</label>
          <div className="pf-ctl">
            <input
              id={inputId}
              type="number"
              className="input"
              data-field-number={key}
              min={f.min}
              max={f.max}
              value={val === undefined || val === null ? '' : String(val)}
              onChange={(e) => setVal(key, e.target.value)}
            />
            {help}
            {errEl}
          </div>
        </div>
      );
    }

    if (f.type === 'textarea') {
      return (
        <div className="pf-row" key={key} data-field={key}>
          <label className="pf-label" htmlFor={inputId}>{label}</label>
          <div className="pf-ctl">
            <textarea
              id={inputId}
              className="textarea"
              data-field-textarea={key}
              value={val === undefined || val === null ? '' : String(val)}
              onChange={(e) => setVal(key, e.target.value)}
            />
            {help}
            {errEl}
          </div>
        </div>
      );
    }

    return (
      <div className="pf-row" key={key} data-field={key}>
        <label className="pf-label" htmlFor={inputId}>{label}</label>
        <div className="pf-ctl">
          <input
            id={inputId}
            type="text"
            className="input"
            data-field-text={key}
            value={val === undefined || val === null ? '' : String(val)}
            onChange={(e) => setVal(key, e.target.value)}
          />
          {help}
          {errEl}
        </div>
      </div>
    );
  };

  return (
    <div className="plugin-form" data-plugin-form={p.id}>
      {groups.map((g, gi) => (
        <div key={g.id || `${p.id}-${gi}`}>
          {g.title ? <div className="pf-title">{g.title}</div> : null}
          {(g.fields ?? []).map((f) => (f && f.key ? renderField(f) : null))}
        </div>
      ))}
      <div className="pf-actions">
        <button
          type="button"
          className="primary"
          data-plugin-save={p.id}
          disabled={saving || !loaded}
          onClick={() => void save()}
        >
          {t('common.save')}
        </button>
        {!loaded ? <span className="tiny">{t('common.loading')}</span> : null}
      </div>
    </div>
  );
}
