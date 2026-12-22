/**
 * agent-bridge Plugin SDK v1 — zero-dependency ES module for sandboxed plugin iframes.
 * Served by `bridge serve` at `/plugin-sdk/v1/bridge-plugin.js` (see docs/gui/plugin-spec.md §5).
 *
 * Usage (inside a plugin page loaded via <iframe sandbox="allow-scripts">):
 *
 *   <link rel="stylesheet" href="/plugin-sdk/v1/bridge-plugin.css">
 *   <script type="module">
 *     import { definePlugin, escapeHtml } from '/plugin-sdk/v1/bridge-plugin.js';
 *     definePlugin({
 *       async onInit(ctx) {              // `this` is the handler object
 *         ctx.applyTheme();              // writes --bp-* vars + <html data-theme="dark|light">
 *         render(await ctx.request('snapshot.get'));
 *       },
 *       onEvent(event, payload) {},      // every host:event (snapshot/theme/locale/settings/selection/resize)
 *       onCommand(name, params) {},      // host:command for manifests' contributes.commands
 *       onTheme(theme) {},               // { mode, tokens } after ctx.applyTheme()
 *       onSettings(settings) {},         // plugin settings values object
 *       onLocale(locale) {},             // 'en' | 'zh-CN'
 *     });
 *   </script>
 *
 * Handshake / protocol (all messages carry `v: 1`):
 *   plugin -> host   { v:1, type:'plugin:ready' }
 *   host -> plugin   { v:1, type:'host:init', pluginId, viewKey, apiVersion, theme:{ mode?, tokens },
 *                      locale, settings, permissions, viewState?, initialSnapshot? }
 *   host -> plugin   { v:1, type:'host:event', event, payload }
 *                      snapshot -> payload is the read-only snapshot (or { snapshot })
 *                      theme    -> payload is { mode?, tokens } or { tokens } or a token map
 *                      locale   -> payload is 'en'|'zh-CN' or { locale }
 *                      settings -> payload is the values object (or { values } / { settings })
 *                      resize   -> payload is { width, height }
 *   host -> plugin   { v:1, type:'host:command', command, params? }
 *   plugin -> host   { v:1, type:'plugin:request', id, method, params }
 *   host -> plugin   { v:1, type:'host:response', id, ok:true, data }
 *                    { v:1, type:'host:response', id, ok:false, error:{ code, message } }
 *   plugin -> host   { v:1, type:'plugin:command', command, params }
 *                      commands: openMail {conv} | openView {key} | toast {kind,text} |
 *                                copy {text} | setTitle {text}
 *
 * Security: messages from the parent are only accepted when `event.source === window.parent`
 * and the payload is an object with `v === 1`. Outgoing messages use targetOrigin '*' because
 * the sandboxed iframe runs on an opaque origin; the host validates `event.source`.
 *
 * definePlugin(handler) returns { ctx, request, command, on, applyTheme, ready }.
 * `pluginReady` (named export) resolves with the ctx once `host:init` has been processed.
 *
 * ctx API:
 *   ctx.theme        { mode: 'dark'|'light', tokens }  (effective tokens, canonical keys)
 *   ctx.locale       'en' | 'zh-CN'
 *   ctx.viewKey      string   (view key within the plugin, e.g. 'decisions')
 *   ctx.pluginId     string
 *   ctx.settings     object   (current settings values; updated on 'settings' events)
 *   ctx.permissions  string[] (permissions granted from manifest.json)
 *   ctx.initialSnapshot  snapshot | null (if the host included one in host:init)
 *   ctx.snapshot     latest snapshot seen (init or 'snapshot' event)
 *   ctx.applyTheme() write host tokens to --bp-* CSS variables and <html data-theme>
 *   ctx.request(method, params) -> Promise (5s timeout, rejects Error { code:'E_TIMEOUT' })
 *   ctx.command(command, params) fire-and-forget host command
 *   ctx.on(type, fn) -> unsubscribe; type: 'snapshot'|'theme'|'locale'|'command'|'settings'|
 *                     'resize'|'selection'|'event' (wildcard receives { event, payload })
 *
 * Theme tokens accepted (camelCase, kebab-case or `--`-prefixed keys):
 *   bg, panel, panel2, elev, border, border2, ink, muted, faint, accent, accentInk,
 *   accentSoft (alias accent-soft), ok, warn, danger, info, (+ optional pink, teal, blue).
 * Missing tokens fall back to the built-in base theme of the detected mode (midnight for
 * dark, paper for light); accentInk/accentSoft are derived when a custom theme omits them.
 */

const SDK_VERSION = 1;
const REQUEST_TIMEOUT_MS = 5000;

/* -------------------------------------------------------------------------- */
/* Theme tokens                                                                */
/* -------------------------------------------------------------------------- */

const BASE_TOKENS = {
  dark: {
    bg: '#111110', panel: '#161615', panel2: '#1b1a19', elev: '#201f1d',
    border: '#262422', border2: '#34312d', ink: '#f3eee7', muted: '#a19a90', faint: '#6f6a63',
    accent: '#d97757', accentInk: '#1c0f0a', accentSoft: 'rgba(217,119,87,.13)',
    ok: '#8fbf9a', warn: '#e0b25a', danger: '#e88282', info: '#aab4f5',
    pink: '#f27bbd', teal: '#6fc7bd', blue: '#86a8ea',
  },
  light: {
    bg: '#f2ede4', panel: '#faf7f1', panel2: '#f3ede3', elev: '#fffdf9',
    border: '#e4dbcd', border2: '#d5c9b6', ink: '#2b2722', muted: '#7c7469', faint: '#a49a8b',
    accent: '#2f6fed', accentInk: '#ffffff', accentSoft: 'rgba(47,111,237,.09)',
    ok: '#2f7d4f', warn: '#a2711a', danger: '#c04343', info: '#4457c8',
    pink: '#b44f8f', teal: '#1f8279', blue: '#2f6fed',
  },
};

const TOKEN_KEYS = Object.keys(BASE_TOKENS.dark);

const CSS_VARS = {
  bg: '--bp-bg', panel: '--bp-panel', panel2: '--bp-panel2', elev: '--bp-elev',
  border: '--bp-border', border2: '--bp-border2', ink: '--bp-ink', muted: '--bp-muted',
  faint: '--bp-faint', accent: '--bp-accent', accentInk: '--bp-accent-ink',
  accentSoft: '--bp-accent-soft', ok: '--bp-ok', warn: '--bp-warn', danger: '--bp-danger',
  info: '--bp-info', pink: '--bp-pink', teal: '--bp-teal', blue: '--bp-blue',
};

const DARK_INK = [20, 17, 15];   // candidate ink for light accents
const LIGHT_INK = [255, 255, 255]; // candidate ink for dark accents

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

/** Parse #rgb/#rgba/#rrggbb/#rrggbbaa or rgb()/rgba() into [r,g,b] or null. */
function parseColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if (h.length === 6 || h.length === 8) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return null;
  }
  m = /^rgba?\(\s*([0-9.]+%?)\s*[, ]\s*([0-9.]+%?)\s*[, ]\s*([0-9.]+%?)(?:\s*[,/]\s*[0-9.]+%?\s*)?\)$/.exec(s);
  if (m) {
    const chan = (raw) => {
      const n = parseFloat(raw);
      return clampByte(raw.endsWith('%') ? (n / 100) * 255 : n);
    };
    const rgb = [chan(m[1]), chan(m[2]), chan(m[3])];
    return rgb.some((n) => Number.isNaN(n)) ? null : rgb;
  }
  return null;
}

function channelLum(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb) {
  return 0.2126 * channelLum(rgb[0]) + 0.7152 * channelLum(rgb[1]) + 0.0722 * channelLum(rgb[2]);
}

function contrastRatio(l1, l2) {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** Pick a readable ink (near-black or white) for the given accent color. */
function readableOn(color, fallback) {
  const rgb = parseColor(color);
  if (!rgb) return fallback || '#ffffff';
  const lum = relativeLuminance(rgb);
  const dark = relativeLuminance(DARK_INK);
  const light = relativeLuminance(LIGHT_INK);
  return contrastRatio(lum, dark) >= contrastRatio(lum, light) ? '#14110f' : '#ffffff';
}

function accentSoftFrom(color, mode, fallback) {
  const rgb = parseColor(color);
  if (!rgb) return fallback || (mode === 'light' ? 'rgba(47,111,237,.09)' : 'rgba(217,119,87,.13)');
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${mode === 'light' ? 0.1 : 0.14})`;
}

/** Map incoming token keys (bg, --bg, --bp-bg, accent-ink, accentInk …) to canonical keys. */
function canonicalKey(rawKey) {
  let k = String(rawKey).trim();
  if (k.startsWith('--')) k = k.slice(2);
  if (k.startsWith('bp-')) k = k.slice(3);
  k = k.toLowerCase().replace(/[-_\s]/g, '');
  for (const key of TOKEN_KEYS) {
    if (key.toLowerCase() === k) return key;
  }
  return null;
}

function normalizeTokens(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(raw)) {
    const canonical = canonicalKey(key);
    if (!canonical) continue;
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) out[canonical] = value.trim();
    else if (typeof value === 'number' && Number.isFinite(value)) out[canonical] = String(value);
  }
  return out;
}

function detectMode(explicit, tokens, fallbackMode) {
  if (explicit === 'light' || explicit === 'dark') return explicit;
  if (tokens && tokens.bg) {
    const rgb = parseColor(tokens.bg);
    if (rgb) return relativeLuminance(rgb) > 0.5 ? 'light' : 'dark';
  }
  if (tokens && tokens.ink) {
    const rgb = parseColor(tokens.ink);
    if (rgb) return relativeLuminance(rgb) > 0.45 ? 'dark' : 'light';
  }
  return fallbackMode === 'light' ? 'light' : 'dark';
}

/**
 * Normalize a host theme payload into { mode, tokens } with every canonical token filled
 * (host values win, missing ones fall back to the base theme for the detected mode).
 */
function normalizeTheme(input, fallbackMode) {
  let explicit = null;
  let raw = {};
  if (typeof input === 'string') {
    if (input === 'light' || input === 'dark') explicit = input;
  } else if (input && typeof input === 'object') {
    if (input.mode === 'light' || input.mode === 'dark') explicit = input.mode;
    if (input.tokens && typeof input.tokens === 'object') raw = input.tokens;
    else raw = input;
    if (!explicit && (raw.mode === 'light' || raw.mode === 'dark')) explicit = raw.mode;
  }
  const given = normalizeTokens(raw);
  const mode = detectMode(explicit, given, fallbackMode);
  const base = BASE_TOKENS[mode] || BASE_TOKENS.dark;
  const tokens = {};
  for (const key of TOKEN_KEYS) {
    tokens[key] = given[key] !== undefined ? given[key] : base[key];
  }
  if (given.accent) {
    const isBaseAccent = String(given.accent).toLowerCase() === String(base.accent).toLowerCase();
    if (!given.accentInk) tokens.accentInk = isBaseAccent ? base.accentInk : readableOn(given.accent, base.accentInk);
    if (!given.accentSoft) tokens.accentSoft = isBaseAccent ? base.accentSoft : accentSoftFrom(given.accent, mode, base.accentSoft);
  }
  return { mode, tokens };
}

/** Write the resolved tokens to the document root as --bp-* CSS variables. */
function applyThemeToDom(root, theme) {
  const mode = theme && theme.mode === 'light' ? 'light' : 'dark';
  const tokens = (theme && theme.tokens) || {};
  const base = BASE_TOKENS[mode];
  let writes = 0;
  for (const key of TOKEN_KEYS) {
    const varName = CSS_VARS[key];
    if (!varName) continue;
    const value = tokens[key] !== undefined && tokens[key] !== null && tokens[key] !== '' ? tokens[key] : base[key];
    if (value === undefined || value === null) continue;
    root.style.setProperty(varName, String(value));
    writes += 1;
  }
  root.dataset.theme = mode;
  try { root.style.colorScheme = mode; } catch (_) { /* ignore */ }
  return writes;
}

/* -------------------------------------------------------------------------- */
/* Misc helpers                                                                */
/* -------------------------------------------------------------------------- */

/** Escape a value for safe interpolation into innerHTML (text and quoted attributes). */
export function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeLocale(value) {
  return typeof value === 'string' && /^zh/i.test(value.trim()) ? 'zh-CN' : 'en';
}

function makeError(code, message, extra) {
  const err = new Error(message || code || 'Plugin request failed');
  err.name = 'BridgePluginError';
  err.code = code || 'E_UNKNOWN';
  if (extra && typeof extra === 'object') {
    for (const key of Object.keys(extra)) {
      if (key !== 'code' && key !== 'message') err[key] = extra[key];
    }
  }
  return err;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function reportFailure(where, err) {
  try {
    // eslint-disable-next-line no-console
    console.error(`[bridge-plugin] ${where} failed:`, err);
  } catch (_) { /* ignore */ }
}

/* -------------------------------------------------------------------------- */
/* SDK                                                                         */
/* -------------------------------------------------------------------------- */

let resolvePluginReady = null;

/** Resolves with the plugin ctx once `host:init` has been received. */
export const pluginReady = new Promise((resolve) => {
  resolvePluginReady = resolve;
});

/**
 * Register a plugin with the agent-bridge host. Handles the postMessage handshake,
 * origin/version validation, request/response correlation, theme/locale/settings updates.
 * @param {object} handler
 * @param {(ctx: object) => void|Promise<void>} handler.onInit
 * @param {(event: string, payload: any) => void} [handler.onEvent]
 * @param {(name: string, params: any) => void} [handler.onCommand]
 * @param {(theme: {mode: string, tokens: object}) => void} [handler.onTheme]
 * @param {(settings: object) => void} [handler.onSettings]
 * @param {(locale: string) => void} [handler.onLocale]
 * @returns {{ctx: object, request: Function, command: Function, on: Function,
 *            applyTheme: Function, ready: Promise<object>}}
 */
export function definePlugin(handler) {
  const h = isPlainObject(handler) ? handler : {};
  const doc = window.document;
  const root = doc.documentElement;
  const listeners = new Map(); // type -> Set<fn>
  const pending = new Map(); // request id -> { resolve, reject, timer }
  let seq = 0;
  let inited = false;
  let readySent = false;

  const ctx = {
    apiVersion: SDK_VERSION,
    pluginId: '',
    viewKey: '',
    locale: 'en',
    settings: {},
    permissions: [],
    initialSnapshot: null,
    snapshot: null,
    viewState: null,
    selection: null,
    theme: { mode: 'dark', tokens: normalizeTheme(null, 'dark').tokens },

    /** Write ctx.theme tokens to --bp-* CSS variables and set <html data-theme>. */
    applyTheme() {
      applyThemeToDom(root, ctx.theme);
    },

    /**
     * Send a `plugin:request` and resolve with `host:response.data`.
     * Rejects with Error { code, message } (code 'E_TIMEOUT' after 5s).
     */
    request(method, params) {
      if (typeof method !== 'string' || !method) {
        return Promise.reject(makeError('E_INVALID', 'request(method) requires a method name'));
      }
      if (!inited) {
        return Promise.reject(makeError('E_NOT_READY', 'Plugin has not received host:init yet'));
      }
      return new Promise((resolve, reject) => {
        const id = `r${++seq}`;
        const timer = setTimeout(() => {
          if (pending.delete(id)) {
            reject(makeError('E_TIMEOUT', `Request "${method}" timed out after ${REQUEST_TIMEOUT_MS}ms`, { method, id }));
          }
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer, method });
        postToHost({ type: 'plugin:request', id, method, params: params === undefined ? {} : params });
      });
    },

    /** Fire-and-forget host command: openMail/openView/toast/copy/setTitle. */
    command(command, params) {
      if (typeof command !== 'string' || !command) return;
      postToHost({ type: 'plugin:command', command, params: params === undefined ? {} : params });
    },

    /**
     * Subscribe to host events. Returns an unsubscribe function.
     * type: 'snapshot' | 'theme' | 'locale' | 'command' | 'settings' | 'resize' |
     *       'selection' | 'event' (wildcard: fn({ event, payload })).
     */
    on(type, fn) {
      if (typeof type !== 'string' || typeof fn !== 'function') return () => {};
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
      return () => {
        const current = listeners.get(type);
        if (current) current.delete(fn);
      };
    },
  };

  function postToHost(message) {
    const parent = window.parent;
    if (!parent || parent === window) {
      // Opened outside the host (e.g. directly in a browser tab): nothing to talk to.
      return;
    }
    try {
      // targetOrigin must be '*' because the sandboxed iframe has an opaque origin.
      parent.postMessage(Object.assign({ v: SDK_VERSION }, message), '*');
    } catch (err) {
      reportFailure(`postMessage(${message.type})`, err);
    }
  }

  function emit(type, ...args) {
    const set = listeners.get(type);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) callSafely(`listener(${type})`, fn, null, args);
  }

  function callSafely(where, fn, thisArg, args) {
    if (typeof fn !== 'function') return undefined;
    try {
      const result = fn.apply(thisArg, args);
      if (result && typeof result.then === 'function') {
        result.catch((err) => reportFailure(where, err));
      }
      return result;
    } catch (err) {
      reportFailure(where, err);
      return undefined;
    }
  }

  function emitHostEvent(event, payload) {
    // Typed listeners first (signature: fn(payload)), then the wildcard 'event' listeners.
    emit(event, payload);
    emit('event', { event, payload: payload });
  }

  function dispatchCommand(name, params) {
    if (typeof name !== 'string' || !name) return;
    emit('command', name, params);
    callSafely('onCommand', h.onCommand, h, [name, params]);
  }

  /* ----------------------------- inbound messages ----------------------------- */

  function onMessage(ev) {
    if (window.parent === window) return;
    if (ev.source !== window.parent) return;
    const msg = ev.data;
    if (!isPlainObject(msg) || msg.v !== SDK_VERSION || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'host:init':
        handleInit(msg);
        break;
      case 'host:response':
        handleResponse(msg);
        break;
      case 'host:event':
        handleHostEvent(msg);
        break;
      case 'host:command':
        handleHostCommand(msg);
        break;
      default:
        break;
    }
  }

  function handleInit(msg) {
    if (inited) return; // first host:init wins
    inited = true;

    ctx.pluginId = typeof msg.pluginId === 'string' ? msg.pluginId : '';
    ctx.viewKey = typeof msg.viewKey === 'string' ? msg.viewKey : '';
    ctx.apiVersion = typeof msg.apiVersion === 'number' ? msg.apiVersion : SDK_VERSION;
    if (msg.apiVersion !== undefined && msg.apiVersion !== null && Number(msg.apiVersion) !== SDK_VERSION) {
      // Host announced a different protocol version; keep running best-effort and surface it.
      // eslint-disable-next-line no-console
      console.warn(`[bridge-plugin] host apiVersion ${msg.apiVersion} differs from SDK v${SDK_VERSION}`);
    }
    ctx.theme = normalizeTheme(msg.theme, 'dark');
    ctx.locale = normalizeLocale(msg.locale);
    ctx.settings = isPlainObject(msg.settings) ? Object.assign({}, msg.settings) : {};
    ctx.permissions = Array.isArray(msg.permissions) ? msg.permissions.slice() : [];
    ctx.initialSnapshot = msg.initialSnapshot !== undefined ? msg.initialSnapshot : (msg.snapshot !== undefined ? msg.snapshot : null);
    ctx.snapshot = ctx.initialSnapshot;
    ctx.viewState = msg.viewState !== undefined ? msg.viewState : null;

    ctx.applyTheme();
    if (resolvePluginReady) resolvePluginReady(ctx);
    callSafely('onInit', h.onInit, h, [ctx]);
  }

  function handleResponse(msg) {
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    const ok = msg.ok === true || (msg.ok === undefined && msg.error === undefined);
    if (ok) {
      entry.resolve(msg.data);
    } else {
      const error = isPlainObject(msg.error) ? msg.error : {};
      entry.reject(makeError(error.code || 'E_UNKNOWN', error.message || `Request "${entry.method}" failed`, error));
    }
  }

  function handleHostEvent(msg) {
    const event = typeof msg.event === 'string' ? msg.event : '';
    if (!event) return;
    let payload = msg.payload;

    if (event === 'snapshot') {
      if (isPlainObject(payload) && !('conversations' in payload) && payload.snapshot !== undefined) {
        payload = payload.snapshot;
      }
      ctx.snapshot = payload;
      emitHostEvent('snapshot', payload);
      callSafely('onEvent', h.onEvent, h, ['snapshot', payload]);
      return;
    }

    if (event === 'theme') {
      ctx.theme = normalizeTheme(payload, ctx.theme.mode);
      ctx.applyTheme();
      emit('theme', ctx.theme);
      callSafely('onTheme', h.onTheme, h, [ctx.theme]);
      callSafely('onEvent', h.onEvent, h, ['theme', ctx.theme]);
      emit('event', { event: 'theme', payload: ctx.theme });
      return;
    }

    if (event === 'locale') {
      const next = normalizeLocale(typeof payload === 'string' ? payload : (isPlainObject(payload) ? (payload.locale || payload.lang) : payload));
      ctx.locale = next;
      emit('locale', next);
      callSafely('onLocale', h.onLocale, h, [next]);
      callSafely('onEvent', h.onEvent, h, ['locale', next]);
      emit('event', { event: 'locale', payload: next });
      return;
    }

    if (event === 'settings') {
      let next = {};
      if (isPlainObject(payload)) {
        if (isPlainObject(payload.settings)) next = Object.assign({}, payload.settings);
        else if (isPlainObject(payload.values)) next = Object.assign({}, payload.values);
        else next = Object.assign({}, payload);
      }
      ctx.settings = next;
      emit('settings', ctx.settings);
      callSafely('onSettings', h.onSettings, h, [ctx.settings]);
      callSafely('onEvent', h.onEvent, h, ['settings', ctx.settings]);
      emit('event', { event: 'settings', payload: ctx.settings });
      return;
    }

    if (event === 'command') {
      const name = typeof payload === 'string' ? payload : (isPlainObject(payload) ? (payload.command || payload.name || payload.id || '') : '');
      const params = isPlainObject(payload) && isPlainObject(payload.params) ? payload.params : {};
      dispatchCommand(String(name || ''), params);
      return;
    }

    if (event === 'selection') ctx.selection = payload;
    emitHostEvent(event, payload);
    callSafely('onEvent', h.onEvent, h, [event, payload]);
  }

  function handleHostCommand(msg) {
    let name = '';
    let params = {};
    if (typeof msg.command === 'string') {
      name = msg.command;
      params = isPlainObject(msg.params) ? msg.params : {};
    } else if (isPlainObject(msg.command)) {
      name = String(msg.command.id || msg.command.name || msg.command.command || '');
      if (isPlainObject(msg.command.params)) params = msg.command.params;
      if (isPlainObject(msg.params)) params = msg.params;
    } else if (typeof msg.name === 'string') {
      name = msg.name;
      if (isPlainObject(msg.params)) params = msg.params;
    }
    if (!name) return;
    dispatchCommand(name, params);
  }

  function sendReady() {
    if (readySent) return;
    readySent = true;
    postToHost({ type: 'plugin:ready' });
  }

  window.addEventListener('message', onMessage);
  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', sendReady, { once: true });
  } else {
    sendReady();
  }

  const api = {
    ctx,
    request: ctx.request,
    command: ctx.command,
    on: ctx.on,
    applyTheme: ctx.applyTheme,
    ready: pluginReady,
  };
  return api;
}

export const API_VERSION = SDK_VERSION;
