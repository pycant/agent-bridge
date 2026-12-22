/**
 * Plugin iframe host (docs/gui/plugin-spec.md §4–§6, §9).
 *
 * - A plugin view (`plugin:<id>:<key>`) renders inside `<iframe sandbox="allow-scripts"
 *   src="/plugins/<id>/<main>?view=<viewKey>">` (opaque origin, no same-origin/forms/popups).
 * - Handshake: plugin → `plugin:ready`; host → `host:init` `{v:1, pluginId, viewKey, apiVersion,
 *   theme:{mode,tokens}, locale, settings, permissions, initialSnapshot}`.
 * - RPC: plugin → `plugin:request {id, method, params}`; host → `host:response {id, ok, data}`
 *   or `{id, ok:false, error:{code, message}}`. Methods are checked against the manifest
 *   `permissions` (missing → `E_FORBIDDEN`); `write:admin` asks `window.confirm` first.
 * - Events: host → `host:event {event: 'snapshot'|'theme'|'locale'|'settings', payload}`.
 * - Commands: plugin → `plugin:command {command, params}`: openMail / openView / toast / copy
 *   (setTitle is ignored; tab titles come from the manifest).
 * - Only messages whose `event.source === iframe.contentWindow` and `v === 1` are accepted.
 * - No `plugin:ready` within 8s (or iframe error) → error card with Reload; the iframe is
 *   destroyed when the tab unmounts (tab closed). Errors never crash the host UI.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { CreateInput, PluginInfo, PluginViewContribution, ReviseInput, Snapshot, ThemeDef } from '../api/types';
import { api, toBridgeApiError } from '../api/client';
import { actions, getAppState, mailKey, useAppStore } from '../core/appStore';
import { BUILTIN_MENU_VIEWS, type ViewProps } from '../core/registry';
import { useThemeState } from '../core/theme';
import { useLocale, type TranslateParams } from '../i18n/i18n';
import {
  effectivePluginSettings,
  findPlugin,
  getPluginsState,
  loadPluginSettings,
  parsePluginViewKey,
  pluginViewKey,
  refreshPlugins,
  setPluginStorage,
  usePluginReloadSeq,
  usePluginSettings,
  usePlugins,
} from './pluginsStore';
import './plugins.css';

/** Time allowed between iframe mount and `plugin:ready` before showing the error card. */
export const PLUGIN_READY_TIMEOUT_MS = 8000;

type Translator = (key: string, params?: TranslateParams) => string;

/** RPC methods that need a declared manifest permission (`null` = no permission required). */
export const METHOD_PERMISSIONS: Record<string, string> = {
  'storage.get': 'storage',
  'storage.set': 'storage',
  'actions.ack': 'ack',
  'actions.create': 'write:create',
  'actions.revise': 'write:revise',
  'actions.delete': 'write:admin',
  'actions.restore': 'write:admin',
  'actions.grant': 'write:admin',
  'actions.revoke': 'write:admin',
};

/** Required permission for a `plugin:request` method, or null when the method needs none. */
export function methodPermission(method: string): string | null {
  return Object.prototype.hasOwnProperty.call(METHOD_PERMISSIONS, method) ? METHOD_PERMISSIONS[method] : null;
}

/** Commands gated by the `open-mail` permission (plugin-spec §6). */
export const OPEN_COMMANDS = new Set(['openMail', 'openView']);

const BUILTIN_KEYS = new Set<string>(BUILTIN_MENU_VIEWS.map((v) => v.key));

function emptySnapshot(): Snapshot {
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), agents: [], conversations: [], reads: [], perms: [] };
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function useTranslator(): Translator {
  const { t } = useLocale();
  return t as unknown as Translator;
}

/* ------------------------------------------------------------------ */
/* Registry entry (`plugin:` view pattern)                             */
/* ------------------------------------------------------------------ */

/**
 * Registered for every `plugin:<id>:<key>` tab key. Resolves the plugin + view from the
 * catalogue store; late plugin loads re-render through `usePlugins()`.
 */
export function PluginViewWrapper({ viewKey }: ViewProps) {
  const store = usePlugins();
  const t = useTranslator();
  const parsed = parsePluginViewKey(viewKey);

  useEffect(() => {
    if (!store.loaded && !store.loading) void refreshPlugins();
  }, [store.loaded, store.loading]);

  const reloadBtn = (
    <button type="button" className="ghost" onClick={() => void refreshPlugins()}>
      {t('pluginsSettings.reloadOne')}
    </button>
  );

  if (!parsed) {
    return <PluginCard kind="error" title={t('plugins.unavailable', { id: viewKey })} action={reloadBtn} />;
  }

  const plugin = store.plugins.find((p) => p.id === parsed.pluginId);
  if (!plugin) {
    if (!store.loaded || store.loading) {
      return <PluginCard kind="info" title={t('plugins.loading')} detail={viewKey} />;
    }
    return (
      <PluginCard
        kind="error"
        title={t('plugins.unavailable', { id: parsed.pluginId })}
        detail={store.error ?? t('pluginsSettings.empty', { path: 'data/plugins' })}
        action={reloadBtn}
      />
    );
  }

  if (plugin.status !== 'ok') {
    return (
      <PluginCard
        kind="error"
        title={t('pluginsSettings.error', { error: plugin.error ?? plugin.status })}
        detail={`${plugin.name || plugin.id} · ${plugin.id}`}
        action={reloadBtn}
      />
    );
  }

  if (!plugin.enabled) {
    return <PluginCard kind="warn" title={t('plugins.disabled', { name: plugin.name || plugin.id })} detail={plugin.id} action={reloadBtn} />;
  }

  const views: PluginViewContribution[] = Array.isArray(plugin.views) ? plugin.views : [];
  const view = parsed.viewKey ? views.find((v) => v && v.key === parsed.viewKey) : views.length === 1 ? views[0] : undefined;
  if (!view) {
    return <PluginCard kind="error" title={t('plugins.viewMissing', { key: viewKey, name: plugin.name || plugin.id })} action={reloadBtn} />;
  }

  return <PluginHost plugin={plugin} view={view} fullKey={viewKey} />;
}

interface PluginCardProps {
  kind: 'info' | 'warn' | 'error';
  title: string;
  detail?: string;
  action?: ReactNode;
}

function PluginCard({ kind, title, detail, action }: PluginCardProps) {
  return (
    <div className="pane-pad plugin-card">
      <div className={`banner ${kind}`}>
        <div className="grow">
          <b>{title}</b>
          {detail ? <div className="tiny" style={{ marginTop: 3 }}>{detail}</div> : null}
        </div>
        {action}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Host                                                                */
/* ------------------------------------------------------------------ */

export interface PluginHostProps {
  plugin: PluginInfo;
  view: PluginViewContribution;
  /** full tab key, e.g. `plugin:decision-queue:decisions` */
  fullKey: string;
}

/** Remounts the iframe when the plugin is reloaded (store reload counter) or the error card retries. */
export function PluginHost({ plugin, view, fullKey }: PluginHostProps) {
  const reloadSeq = usePluginReloadSeq(plugin.id);
  const [nonce, setNonce] = useState(0);
  return (
    <PluginFrame
      key={`${plugin.id}:${view.key}:${reloadSeq}:${nonce}`}
      plugin={plugin}
      view={view}
      fullKey={fullKey}
      onRetry={() => setNonce((n) => n + 1)}
    />
  );
}

interface SentSnapshot {
  snapshot: Snapshot | null;
  theme: ThemeDef;
  locale: string;
  settingsJson: string;
}

interface PluginFrameProps extends PluginHostProps {
  onRetry: () => void;
}

function PluginFrame({ plugin, view, fullKey, onRetry }: PluginFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const sentRef = useRef<SentSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');

  const appState = useAppStore();
  const themeState = useThemeState();
  const { locale } = useLocale();
  const t = useTranslator();
  const store = usePlugins();
  const rawSettings = usePluginSettings(plugin.id);

  const livePlugin = store.plugins.find((p) => p.id === plugin.id) ?? plugin;
  const effectiveSettings = useMemo(() => effectivePluginSettings(livePlugin, rawSettings), [livePlugin, rawSettings]);

  const latestRef = useRef({ appState, themeState, locale, effectiveSettings, plugin: livePlugin, t });
  latestRef.current = { appState, themeState, locale, effectiveSettings, plugin: livePlugin, t };

  /* Load this plugin's KV state once (so host:init carries real settings). */
  useEffect(() => {
    void loadPluginSettings(plugin.id);
  }, [plugin.id]);

  const post = useCallback((message: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try { win.postMessage(message, '*'); } catch { /* opaque origin / detached frame */ }
  }, []);

  const fail = useCallback((id: string, code: string, message: string) => {
    post({ v: 1, type: 'host:response', id, ok: false, error: { code, message } });
  }, [post]);

  const ok = useCallback((id: string, data: unknown) => {
    post({ v: 1, type: 'host:response', id, ok: true, data });
  }, [post]);

  const sendInit = useCallback(() => {
    const cur = latestRef.current;
    const snapshot = cur.appState.snapshot ?? emptySnapshot();
    post({
      v: 1,
      type: 'host:init',
      pluginId: cur.plugin.id,
      viewKey: view.key,
      apiVersion: 1,
      theme: { mode: cur.themeState.theme.mode, tokens: cur.themeState.theme.tokens },
      locale: cur.locale,
      settings: cur.effectiveSettings,
      permissions: Array.isArray(cur.plugin.permissions) ? cur.plugin.permissions : [],
      initialSnapshot: snapshot,
    });
    sentRef.current = {
      snapshot: cur.appState.snapshot,
      theme: cur.themeState.theme,
      locale: cur.locale,
      settingsJson: JSON.stringify(cur.effectiveSettings),
    };
  }, [post, view.key]);

  /* ---------------- inbound protocol ---------------- */

  useEffect(() => {
    const confirmAdmin = (method: string, params: Record<string, unknown>): boolean => {
      const cur = latestRef.current;
      const key = method === 'actions.delete' ? 'plugins.confirm.delete'
        : method === 'actions.restore' ? 'plugins.confirm.restore'
          : method === 'actions.grant' ? 'plugins.confirm.grant'
            : method === 'actions.revoke' ? 'plugins.confirm.revoke'
              : 'plugins.confirm.general';
      const msg = cur.t(key, { id: `${cur.plugin.name || cur.plugin.id} (${cur.plugin.id})`, conv: str(params.conv) || '—', method });
      try {
        return typeof window.confirm === 'function' ? window.confirm(msg) === true : false;
      } catch {
        return false;
      }
    };

    const handleRequest = async (data: Record<string, unknown>) => {
      const id = typeof data.id === 'string' || typeof data.id === 'number' ? String(data.id) : '';
      const method = str(data.method);
      const params = obj(data.params);
      if (!id) return;
      try {
        const curPlugin = findPlugin(plugin.id) ?? latestRef.current.plugin;
        if (!curPlugin.enabled || curPlugin.status !== 'ok') {
          fail(id, 'E_FORBIDDEN', `Plugin "${curPlugin.id}" is not enabled`);
          return;
        }
        const perm = methodPermission(method);
        if (perm) {
          const declared = Array.isArray(curPlugin.permissions) ? curPlugin.permissions : [];
          if (!declared.includes(perm)) {
            fail(id, 'E_FORBIDDEN', `Permission "${perm}" is required for ${method}`);
            return;
          }
        }
        switch (method) {
          case 'snapshot.get': {
            ok(id, latestRef.current.appState.snapshot ?? emptySnapshot());
            return;
          }
          case 'candidates.list': {
            const res = await api.candidates({
              as: str(params.as) || undefined,
              project: str(params.project) || undefined,
              branch: str(params.branch) || undefined,
              task: str(params.task) || undefined,
            });
            ok(id, res);
            return;
          }
          case 'conversations.show': {
            const conv = str(params.conv);
            if (!conv) { fail(id, 'E_USAGE', 'conversations.show requires {conv}'); return; }
            const res = await api.show(conv, {
              ver: typeof params.ver === 'number' ? params.ver : undefined,
              range: str(params.range) || undefined,
            });
            // `body` is an additive alias of `text` (SDK tolerates both)
            ok(id, { ...res, body: res.text });
            return;
          }
          case 'settings.get': {
            ok(id, latestRef.current.effectiveSettings);
            return;
          }
          case 'storage.get': {
            const key = str(params.key);
            const raw = getPluginsState().states[curPlugin.id] ?? (await loadPluginSettings(curPlugin.id));
            ok(id, { value: key && raw && key in raw ? raw[key] : null });
            return;
          }
          case 'storage.set': {
            const key = str(params.key);
            if (!key) { fail(id, 'E_USAGE', 'storage.set requires {key}'); return; }
            const saved = await setPluginStorage(curPlugin.id, key, params.value === undefined ? null : params.value);
            ok(id, { ok: true, value: key in saved ? saved[key] : null });
            return;
          }
          case 'actions.ack': {
            const conv = str(params.conv);
            if (!conv) { fail(id, 'E_USAGE', 'actions.ack requires {conv}'); return; }
            ok(id, await api.ack(conv, {}));
            return;
          }
          case 'actions.create': {
            const input: CreateInput = {
              project: str(params.project),
              branch: str(params.branch),
              task: str(params.task),
              kind: (str(params.kind) || 'info') as CreateInput['kind'],
              subject: str(params.subject),
              body: str(params.body),
              ...(params.to !== undefined ? { to: params.to as CreateInput['to'] } : {}),
              ...(params.toDesc !== undefined ? { toDesc: params.toDesc === null ? null : String(params.toDesc) } : {}),
              ...(params.priority !== undefined ? { priority: params.priority as CreateInput['priority'] } : {}),
              ...(params.replyTo !== undefined ? { replyTo: params.replyTo === null ? null : String(params.replyTo) } : {}),
            };
            ok(id, await api.create(input));
            return;
          }
          case 'actions.revise': {
            const conv = str(params.conv);
            if (!conv) { fail(id, 'E_USAGE', 'actions.revise requires {conv}'); return; }
            const body: Record<string, unknown> = { ...params };
            delete body.conv;
            const input = body as unknown as ReviseInput;
            if (input.baseVer === undefined && body.ver !== undefined) input.baseVer = num(body.ver);
            ok(id, await api.revise(conv, input));
            return;
          }
          case 'actions.delete':
          case 'actions.restore':
          case 'actions.grant':
          case 'actions.revoke': {
            const allowed = confirmAdmin(method, params);
            if (!allowed) { fail(id, 'E_FORBIDDEN', 'The user denied the action'); return; }
            const conv = str(params.conv);
            if (!conv) { fail(id, 'E_USAGE', `${method} requires {conv}`); return; }
            if (method === 'actions.delete') {
              ok(id, await api.remove(conv, num(params.baseVer ?? params.ver), str(params.reason) || undefined));
            } else if (method === 'actions.restore') {
              ok(id, await api.restore(conv, num(params.baseVer ?? params.ver)));
            } else if (method === 'actions.grant') {
              ok(id, await api.grant(conv, {
                to: str(params.to),
                scope: str(params.scope) || 'revise',
                for: str(params.for) || undefined,
                note: str(params.note) || undefined,
              }));
            } else {
              ok(id, await api.revoke(conv, {
                to: str(params.to),
                scope: str(params.scope) || undefined,
                note: str(params.note) || undefined,
              }));
            }
            return;
          }
          default:
            fail(id, 'E_USAGE', `Unknown method: ${method || '(empty)'}`);
        }
      } catch (e) {
        const err = toBridgeApiError(e);
        fail(id, err.code, err.message);
      }
    };

    const handleCommand = (data: Record<string, unknown>) => {
      const command = str(data.command);
      const params = obj(data.params);
      const cur = latestRef.current;
      const curPlugin = findPlugin(cur.plugin.id) ?? cur.plugin;
      const declared = Array.isArray(curPlugin.permissions) ? curPlugin.permissions : [];
      const groupGid = (): string | undefined => {
        const el = iframeRef.current?.closest('.editor-group');
        const gid = el?.getAttribute('data-gid') ?? '';
        return gid || getAppState().activeGid || undefined;
      };
      if (command === 'openMail') {
        if (!declared.includes('open-mail')) {
          actions.setToast(cur.t('plugins.permissionDenied', { id: curPlugin.id, perm: 'open-mail' }), 'warn');
          return;
        }
        const conv = str(params.conv) || str(params.convId);
        if (!conv) return;
        const gid = groupGid();
        actions.openView(mailKey(conv), gid ? { gid } : undefined);
        return;
      }
      if (command === 'openView') {
        if (!declared.includes('open-mail')) {
          actions.setToast(cur.t('plugins.permissionDenied', { id: curPlugin.id, perm: 'open-mail' }), 'warn');
          return;
        }
        const key = str(params.key) || str(params.viewKey) || str(params.view);
        if (!key) return;
        const full = key.includes(':') || BUILTIN_KEYS.has(key) ? key : pluginViewKey(curPlugin.id, key);
        const gid = groupGid();
        actions.openView(full, gid ? { gid } : undefined);
        return;
      }
      if (command === 'toast') {
        const text = str(params.text);
        if (!text) return;
        const kindRaw = str(params.kind);
        const kind = kindRaw === 'ok' || kindRaw === 'warn' || kindRaw === 'error' ? kindRaw : 'info';
        actions.setToast(text, kind);
        return;
      }
      if (command === 'copy') {
        const text = typeof params.text === 'string' ? params.text : '';
        try {
          void navigator.clipboard?.writeText(text)?.catch(() => {});
        } catch { /* clipboard unavailable */ }
        return;
      }
      // `setTitle` and unknown commands are ignored on purpose.
    };

    const onMessage = (ev: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      const source = iframe.contentWindow;
      if (!source || ev.source !== source) return;
      const data = ev.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.v !== 1) return;
      const type = data.type;
      if (type === 'plugin:ready') {
        if (readyRef.current) return;
        readyRef.current = true;
        setStatus('ready');
        sendInit();
        return;
      }
      if (type === 'plugin:request') {
        void handleRequest(data);
        return;
      }
      if (type === 'plugin:command') handleCommand(data);
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fail, ok, plugin.id, sendInit]);

  /* ---------------- handshake timeout / iframe error ---------------- */

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (readyRef.current) return;
      setErrorText(latestRef.current.t('plugins.hostTimeout'));
      setStatus('error');
    }, PLUGIN_READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  /* ---------------- host → plugin events (only while ready) ---------------- */

  useEffect(() => {
    if (!readyRef.current) return;
    const sent = sentRef.current;
    if (sent && sent.snapshot === appState.snapshot) return;
    if (sent) sent.snapshot = appState.snapshot;
    post({ v: 1, type: 'host:event', event: 'snapshot', payload: appState.snapshot ?? emptySnapshot() });
  }, [appState.snapshot, post]);

  useEffect(() => {
    if (!readyRef.current) return;
    const sent = sentRef.current;
    if (sent && sent.theme === themeState.theme) return;
    if (sent) sent.theme = themeState.theme;
    post({ v: 1, type: 'host:event', event: 'theme', payload: { mode: themeState.theme.mode, tokens: themeState.theme.tokens } });
  }, [themeState.theme, post]);

  useEffect(() => {
    if (!readyRef.current) return;
    const sent = sentRef.current;
    if (sent && sent.locale === locale) return;
    if (sent) sent.locale = locale;
    post({ v: 1, type: 'host:event', event: 'locale', payload: locale });
  }, [locale, post]);

  useEffect(() => {
    if (!readyRef.current) return;
    const json = JSON.stringify(effectiveSettings);
    const sent = sentRef.current;
    if (sent && sent.settingsJson === json) return;
    if (sent) sent.settingsJson = json;
    post({ v: 1, type: 'host:event', event: 'settings', payload: effectiveSettings });
  }, [effectiveSettings, post]);

  /* ---------------- render ---------------- */

  if (status === 'error') {
    return (
      <div className="pane-pad plugin-card">
        <div className="banner error">
          <div className="grow">
            <b>{t('plugins.hostTitle')}</b>
            <div className="tiny" style={{ marginTop: 3 }}>{errorText || t('plugins.hostTimeout')}</div>
            <div className="tiny mono" style={{ marginTop: 3 }}>{fullKey}</div>
          </div>
          <button type="button" className="ghost" onClick={onRetry}>{t('pluginsSettings.reloadOne')}</button>
        </div>
      </div>
    );
  }

  const main = typeof livePlugin.main === 'string' && livePlugin.main ? livePlugin.main : 'index.html';
  const mainPath = main.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  const src = `/plugins/${encodeURIComponent(livePlugin.id)}/${mainPath}?view=${encodeURIComponent(view.key)}`;

  return (
    <div className="plugin-host" data-plugin={livePlugin.id} data-view={view.key}>
      <iframe
        ref={iframeRef}
        className="plugin-frame"
        title={`${livePlugin.name || livePlugin.id} · ${view.title || view.key}`}
        src={src}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ border: 0 } as CSSProperties}
        onError={() => {
          if (readyRef.current) return;
          setErrorText(latestRef.current.t('plugins.hostTimeout'));
          setStatus('error');
        }}
      />
      {status === 'loading' ? <div className="plugin-loading tiny">{t('plugins.loading')}</div> : null}
    </div>
  );
}
