#!/usr/bin/env node
// agent-bridge plugins — manifest validation, discovery, scaffolding, enable/disable and plugin KV state.
// Zero dependencies. Shared by `bridge plugins ...` (bin/bridge.mjs) and `bridge serve` (bin/serve.mjs).
// Spec: docs/gui/plugin-spec.md (apiVersion = 1).

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { BridgeError } from './bridge.mjs';

// ---------------------------------------------------------------------------
// Constants (plugin-spec v1)
// ---------------------------------------------------------------------------

export const HOST_API_VERSION = 1;
export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
export const PLUGIN_PERMISSIONS = ['storage', 'open-mail', 'ack', 'write:create', 'write:revise', 'write:admin'];
export const MANIFEST_MAX_BYTES = 16 * 1024;
export const PLUGIN_STATE_MAX_BYTES = 64 * 1024;
export const PLUGIN_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; base-uri 'none'";
export const RESERVED_PLUGIN_IDS = new Set(['api', 'bridge', 'builtin', 'core', 'host', 'plugin-sdk', 'sdk', 'static']);
export const PLUGIN_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};
export const PLUGIN_ICON_NAMES = ['mail', 'graph', 'timeline', 'edit', 'details', 'folder', 'funnel', 'people', 'plug', 'custom'];

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const VIEW_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const NOTIFIER_PLATFORM_RE = /^(\*|[a-z0-9][a-z0-9._-]{0,23})$/;
const SETTING_TYPES = new Set(['toggle', 'select', 'number', 'text', 'textarea']);
const COMMAND_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const FIELD_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cpLen(v) {
  return Array.from(String(v ?? '')).length;
}

function atomicWriteJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

// Returns a reason string when `p` is not a safe relative path inside the plugin dir.
export function unsafeRelativePath(p) {
  const s = String(p ?? '');
  if (!s) return 'must not be empty';
  if (s.includes('\0')) return 'must not contain NUL';
  if (path.isAbsolute(s) || /^[a-zA-Z]:/.test(s) || s.startsWith('/') || s.startsWith('\\')) return 'must be a relative path';
  if (s.includes('\\')) return 'must use forward slashes';
  const segs = s.split('/');
  if (segs.some((seg) => seg === '..')) return 'must not contain ".."';
  if (segs.some((seg) => seg === '.')) return 'must not contain "." segments';
  return null;
}

// ---------------------------------------------------------------------------
// Manifest validation (pure apart from optional `main`/`icon` existence check)
// ---------------------------------------------------------------------------

function classifyErrors(errors) {
  if (!errors.length) return 'ok';
  if (errors.every((e) => e.code === 'api_version_unsupported')) return 'incompatible';
  return 'error';
}

/**
 * Validate a parsed manifest object.
 * Pure when `dir` is omitted; when `dir` is given, `main` (and asset `icon`) existence is checked on disk.
 * Returns { ok, status: 'ok'|'error'|'incompatible', id, errors: [{field, code, message, expected?, got?}] }.
 */
export function validateManifest(raw, { dir, apiVersion = HOST_API_VERSION } = {}) {
  const errors = [];
  const add = (field, code, message, extra = {}) => errors.push({ field, code, message, ...extra });

  if (!isPlainObject(raw)) {
    add('manifest', 'invalid', 'manifest must be a JSON object');
    return { ok: false, status: 'error', id: null, errors };
  }

  // id
  let id = null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    add('id', 'required', 'id is required (^[a-z0-9][a-z0-9-]{1,31}$)');
  } else if (!PLUGIN_ID_RE.test(raw.id)) {
    add('id', 'invalid', 'id must match ^[a-z0-9][a-z0-9-]{1,31}$', { got: raw.id });
  } else if (RESERVED_PLUGIN_IDS.has(raw.id)) {
    add('id', 'reserved', `id is reserved: ${raw.id}`);
  } else {
    id = raw.id;
  }

  // name
  if (typeof raw.name !== 'string' || !raw.name.trim()) add('name', 'required', 'name is required');
  else if (cpLen(raw.name) > 80) add('name', 'too_long', 'name must be <= 80 chars', { expected: 80, got: cpLen(raw.name) });

  // version (semver)
  if (typeof raw.version !== 'string' || !raw.version.trim()) add('version', 'required', 'version is required (semver, e.g. 1.0.0)');
  else if (!SEMVER_RE.test(raw.version)) add('version', 'invalid', 'version must be semver (e.g. 1.0.0)', { got: raw.version });

  // apiVersion
  if (raw.apiVersion === undefined) add('apiVersion', 'required', `apiVersion is required (host supports <= ${apiVersion})`);
  else if (!Number.isInteger(raw.apiVersion) || raw.apiVersion < 1) add('apiVersion', 'invalid', 'apiVersion must be a positive integer', { got: raw.apiVersion });
  else if (raw.apiVersion > apiVersion) {
    add('apiVersion', 'api_version_unsupported', `apiVersion ${raw.apiVersion} is newer than the host supports (<= ${apiVersion}); upgrade agent-bridge`, { expected: apiVersion, got: raw.apiVersion });
  }

  // description / author (optional)
  if (raw.description !== undefined && typeof raw.description !== 'string') add('description', 'invalid', 'description must be a string');
  if (raw.author !== undefined && typeof raw.author !== 'string') add('author', 'invalid', 'author must be a string');

  // kind: "view" (default; iframe view plugin) or "notifier" (platform reminder plugin)
  const kind = raw.kind === undefined ? 'view' : raw.kind;
  if (kind !== 'view' && kind !== 'notifier') add('kind', 'invalid', 'kind must be "view" or "notifier"', { expected: 'view|notifier', got: raw.kind });
  const isNotifier = kind === 'notifier';

  // main (view plugins only; notifier plugins use entry/command)
  if (!isNotifier) {
    if (typeof raw.main !== 'string' || !raw.main.trim()) {
      add('main', 'required', 'main is required (relative entry file, e.g. index.html)');
    } else {
      const why = unsafeRelativePath(raw.main);
      if (why) add('main', 'invalid', `main ${why}`, { got: raw.main });
      else if (dir) {
        const base = path.resolve(dir);
        const full = path.resolve(base, raw.main);
        if (!full.startsWith(base + path.sep)) add('main', 'invalid', 'main must stay inside the plugin directory', { got: raw.main });
        else if (!fs.existsSync(full)) add('main', 'not_found', `main file not found: ${raw.main}`, { got: raw.main });
        else {
          try {
            if (!fs.statSync(full).isFile()) add('main', 'not_found', `main is not a file: ${raw.main}`, { got: raw.main });
          } catch {
            add('main', 'not_found', `main file not readable: ${raw.main}`, { got: raw.main });
          }
        }
      }
    }
  }

  // notifier plugins: platforms + entry script or command
  if (isNotifier) {
    if (!Array.isArray(raw.platforms) || raw.platforms.length === 0) {
      add('platforms', 'required', 'platforms is required for notifier plugins (e.g. ["codex"] or ["*"])');
    } else {
      const seenP = new Set();
      for (const p of raw.platforms) {
        if (typeof p !== 'string' || !NOTIFIER_PLATFORM_RE.test(p)) {
          add('platforms', 'invalid', `invalid platform: ${String(p)} (use "*" or ^[a-z0-9][a-z0-9._-]{0,23}$)`, { got: p });
        } else if (seenP.has(p)) {
          add('platforms', 'duplicate', `duplicate platform: ${p}`);
        } else {
          seenP.add(p);
        }
      }
    }
    const hasEntry = typeof raw.entry === 'string' && raw.entry.trim() !== '';
    const hasCommand = typeof raw.command === 'string' && raw.command.trim() !== '';
    if (!hasEntry && !hasCommand) add('entry', 'required', 'notifier plugins need an `entry` script (relative path, runs in-process) or a `command` (shell command)');
    if (raw.entry !== undefined) {
      if (!hasEntry) add('entry', 'invalid', 'entry must be a non-empty relative path');
      else {
        const why = unsafeRelativePath(raw.entry);
        if (why) add('entry', 'invalid', `entry ${why}`, { got: raw.entry });
        else if (dir) {
          const base = path.resolve(dir);
          const full = path.resolve(base, raw.entry);
          if (!full.startsWith(base + path.sep)) add('entry', 'invalid', 'entry must stay inside the plugin directory', { got: raw.entry });
          else if (!fs.existsSync(full) || !fs.statSync(full).isFile()) add('entry', 'not_found', `entry file not found: ${raw.entry}`, { got: raw.entry });
        }
      }
    }
    if (raw.command !== undefined && (typeof raw.command !== 'string' || raw.command.trim() === '' || raw.command.length > 500)) {
      add('command', 'invalid', 'command must be a non-empty string <= 500 chars');
    }
  }

  // icon (optional IconName or safe relative asset path)
  if (raw.icon !== undefined) {
    if (typeof raw.icon !== 'string' || !raw.icon.trim()) add('icon', 'invalid', 'icon must be a non-empty string');
    else if (raw.icon.includes('/') || raw.icon.includes('\\') || raw.icon.includes('.')) {
      const why = unsafeRelativePath(raw.icon);
      if (why) add('icon', 'invalid', `icon ${why}`, { got: raw.icon });
      else if (dir) {
        const base = path.resolve(dir);
        const full = path.resolve(base, raw.icon);
        if (!full.startsWith(base + path.sep)) add('icon', 'invalid', 'icon must stay inside the plugin directory', { got: raw.icon });
        else if (!fs.existsSync(full) || !fs.statSync(full).isFile()) add('icon', 'not_found', `icon file not found: ${raw.icon}`, { got: raw.icon });
      }
    }
  }

  // permissions
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      add('permissions', 'invalid', 'permissions must be an array of strings');
    } else {
      const seen = new Set();
      for (const p of raw.permissions) {
        if (typeof p !== 'string' || !PLUGIN_PERMISSIONS.includes(p)) {
          add('permissions', 'invalid', `unknown permission: ${String(p)}`, { expected: PLUGIN_PERMISSIONS.join('|'), got: p });
        } else if (seen.has(p)) {
          add('permissions', 'duplicate', `duplicate permission: ${p}`);
        } else {
          seen.add(p);
        }
      }
    }
  }

  // contributes
  if (raw.contributes !== undefined) {
    if (!isPlainObject(raw.contributes)) {
      add('contributes', 'invalid', 'contributes must be an object');
    } else {
      const ct = raw.contributes;
      if (ct.views !== undefined) {
        if (!Array.isArray(ct.views)) add('contributes.views', 'invalid', 'views must be an array');
        else {
          const keys = new Set();
          ct.views.forEach((v, i) => {
            const f = `contributes.views[${i}]`;
            if (!isPlainObject(v)) { add(f, 'invalid', 'view must be an object'); return; }
            if (typeof v.key !== 'string' || !VIEW_KEY_RE.test(v.key)) add(`${f}.key`, 'invalid', 'view key must match ^[a-z0-9][a-z0-9_-]{0,31}$', { got: v.key });
            else if (keys.has(v.key)) add(`${f}.key`, 'duplicate', `duplicate view key: ${v.key}`);
            else keys.add(v.key);
            if (typeof v.title !== 'string' || !v.title.trim()) add(`${f}.title`, 'required', 'view title is required');
            if (v.description !== undefined && typeof v.description !== 'string') add(`${f}.description`, 'invalid', 'view description must be a string');
            if (v.icon !== undefined && (typeof v.icon !== 'string' || !v.icon.trim())) add(`${f}.icon`, 'invalid', 'view icon must be a non-empty string');
          });
        }
      }
      if (ct.settings !== undefined) {
        if (!Array.isArray(ct.settings)) add('contributes.settings', 'invalid', 'settings must be an array');
        else {
          const ids = new Set();
          ct.settings.forEach((sec, i) => {
            const f = `contributes.settings[${i}]`;
            if (!isPlainObject(sec)) { add(f, 'invalid', 'settings section must be an object'); return; }
            if (typeof sec.id !== 'string' || !COMMAND_ID_RE.test(sec.id)) add(`${f}.id`, 'invalid', 'settings section id is required (letters/digits/._:-)');
            else if (ids.has(sec.id)) add(`${f}.id`, 'duplicate', `duplicate settings section id: ${sec.id}`);
            else ids.add(sec.id);
            if (typeof sec.title !== 'string' || !sec.title.trim()) add(`${f}.title`, 'required', 'settings section title is required');
            if (sec.fields !== undefined) {
              if (!Array.isArray(sec.fields)) add(`${f}.fields`, 'invalid', 'fields must be an array');
              else {
                const fkeys = new Set();
                sec.fields.forEach((fld, j) => {
                  const ff = `${f}.fields[${j}]`;
                  if (!isPlainObject(fld)) { add(ff, 'invalid', 'field must be an object'); return; }
                  if (typeof fld.key !== 'string' || !FIELD_KEY_RE.test(fld.key)) add(`${ff}.key`, 'invalid', 'field key is required (1-64 chars: letters/digits/._-)');
                  else if (fkeys.has(fld.key)) add(`${ff}.key`, 'duplicate', `duplicate field key: ${fld.key}`);
                  else fkeys.add(fld.key);
                  if (typeof fld.label !== 'string' || !fld.label.trim()) add(`${ff}.label`, 'required', 'field label is required');
                  if (!SETTING_TYPES.has(fld.type)) add(`${ff}.type`, 'invalid', 'field type must be toggle|select|number|text|textarea', { expected: [...SETTING_TYPES].join('|'), got: fld.type });
                  if (fld.type === 'select' && fld.options !== undefined && !Array.isArray(fld.options)) add(`${ff}.options`, 'invalid', 'select options must be an array');
                  if (fld.type === 'number' && fld.min !== undefined && typeof fld.min !== 'number') add(`${ff}.min`, 'invalid', 'min must be a number');
                  if (fld.type === 'number' && fld.max !== undefined && typeof fld.max !== 'number') add(`${ff}.max`, 'invalid', 'max must be a number');
                  if (fld.pattern !== undefined && typeof fld.pattern !== 'string') add(`${ff}.pattern`, 'invalid', 'pattern must be a string');
                  if (fld.help !== undefined && typeof fld.help !== 'string') add(`${ff}.help`, 'invalid', 'help must be a string');
                });
              }
            }
          });
        }
      }
      if (ct.commands !== undefined) {
        if (!Array.isArray(ct.commands)) add('contributes.commands', 'invalid', 'commands must be an array');
        else {
          const cids = new Set();
          ct.commands.forEach((c, i) => {
            const f = `contributes.commands[${i}]`;
            if (!isPlainObject(c)) { add(f, 'invalid', 'command must be an object'); return; }
            if (typeof c.id !== 'string' || !COMMAND_ID_RE.test(c.id)) add(`${f}.id`, 'invalid', 'command id is required (letters/digits/._:-)');
            else if (cids.has(c.id)) add(`${f}.id`, 'duplicate', `duplicate command id: ${c.id}`);
            else cids.add(c.id);
            if (typeof c.title !== 'string' || !c.title.trim()) add(`${f}.title`, 'required', 'command title is required');
          });
        }
      }
    }
  }

  return { ok: errors.length === 0, status: classifyErrors(errors), id, errors };
}

/**
 * Read + validate a plugin directory (manifest.json, <= 16KB, plus main file existence).
 * Never throws; returns { ok, status, id, errors, manifest, dir }.
 */
export function validatePluginDir(pluginDir) {
  const dir = path.resolve(String(pluginDir));
  const dirName = path.basename(dir);
  const manifestPath = path.join(dir, 'manifest.json');
  const fail = (field, code, message) => ({
    ok: false, status: 'error', id: dirName, dir, manifest: null,
    errors: [{ field, code, message }]
  });
  let st;
  try { st = fs.statSync(manifestPath); } catch { return fail('manifest', 'not_found', 'manifest.json not found'); }
  if (!st.isFile()) return fail('manifest', 'invalid', 'manifest.json is not a file');
  if (st.size > MANIFEST_MAX_BYTES) {
    return {
      ok: false, status: 'error', id: dirName, dir, manifest: null,
      errors: [{ field: 'manifest', code: 'too_large', message: `manifest.json too large: ${st.size} bytes (max ${MANIFEST_MAX_BYTES})`, expected: MANIFEST_MAX_BYTES, got: st.size }]
    };
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return fail('manifest', 'invalid_json', `manifest.json is not valid JSON: ${e && e.message ? e.message : 'parse error'}`);
  }
  const res = validateManifest(raw, { dir });
  return { ...res, id: res.id || dirName, dir, manifest: raw };
}

// ---------------------------------------------------------------------------
// State: enabled map + per-plugin KV
// ---------------------------------------------------------------------------

export function pluginsStateFile(dataDir) {
  return path.join(dataDir, 'state', 'plugins.json');
}

export function pluginKvDir(dataDir) {
  return path.join(dataDir, 'state', 'plugins');
}

export function pluginKvFile(dataDir, id) {
  assertPluginId(id);
  return path.join(pluginKvDir(dataDir), `${id}.json`);
}

export function readEnabledMap(dataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginsStateFile(dataDir), 'utf8'));
    const map = {};
    if (parsed && typeof parsed.enabled === 'object' && parsed.enabled) {
      for (const [k, v] of Object.entries(parsed.enabled)) if (typeof v === 'boolean') map[k] = v;
    }
    return map;
  } catch {
    return {};
  }
}

export function writeEnabledMap(dataDir, map) {
  atomicWriteJson(pluginsStateFile(dataDir), { enabled: map });
  return map;
}

export function setPluginEnabled(dataDir, id, enabled) {
  assertPluginId(id);
  const map = readEnabledMap(dataDir);
  map[id] = Boolean(enabled);
  writeEnabledMap(dataDir, map);
  return map;
}

export function readPluginState(dataDir, id) {
  const file = pluginKvFile(dataDir, id);
  try {
    if (!fs.existsSync(file)) return {};
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    return parsed === undefined ? {} : parsed;
  } catch {
    return {};
  }
}

export function writePluginState(dataDir, id, value) {
  const file = pluginKvFile(dataDir, id);
  const json = JSON.stringify(value === undefined ? null : value);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > PLUGIN_STATE_MAX_BYTES) {
    throw new BridgeError('E_TOO_LARGE', `plugin state too large: ${bytes} bytes (max ${PLUGIN_STATE_MAX_BYTES})`, {
      hint: 'keep plugin storage under 64KB',
      details: { limit: PLUGIN_STATE_MAX_BYTES, got: bytes }
    });
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmpPath = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  fs.writeFileSync(tmpPath, `${json}\n`, 'utf8');
  fs.renameSync(tmpPath, file);
  return { bytes };
}

export function assertPluginId(id) {
  if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) {
    throw new BridgeError('E_VALIDATION', `invalid plugin id: ${String(id)}`, {
      hint: 'plugin ids match ^[a-z0-9][a-z0-9-]{1,31}$',
      details: [{ field: 'id', code: 'invalid', message: 'id must match ^[a-z0-9][a-z0-9-]{1,31}$', got: typeof id === 'string' ? id : String(id) }]
    });
  }
  return id;
}

export function defaultPluginsDir(dataDir) {
  return path.join(dataDir, 'plugins');
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

function summarizeEntry(raw, { id, status, errors, enabled }) {
  const ct = isPlainObject(raw.contributes) ? raw.contributes : {};
  const viewsRaw = Array.isArray(ct.views) ? ct.views : [];
  const views = viewsRaw
    .filter((v) => isPlainObject(v))
    .map((v) => ({ ...v, id: `plugin:${id}:${v.key}` }));
  const settings = Array.isArray(ct.settings) ? ct.settings.filter((s) => isPlainObject(s)) : [];
  const commands = Array.isArray(ct.commands) ? ct.commands.filter((c) => isPlainObject(c)) : [];
  const permissions = Array.isArray(raw.permissions) ? raw.permissions.filter((p) => typeof p === 'string') : [];
  const kind = raw.kind === 'notifier' ? 'notifier' : 'view';
  const platforms = Array.isArray(raw.platforms) ? raw.platforms.filter((p) => typeof p === 'string') : [];
  const entry = {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : id,
    version: typeof raw.version === 'string' ? raw.version : '',
    apiVersion: Number.isInteger(raw.apiVersion) ? raw.apiVersion : null,
    kind,
    platforms,
    enabled: Boolean(enabled),
    status,
    main: typeof raw.main === 'string' ? raw.main : null,
    entry: typeof raw.entry === 'string' ? raw.entry : null,
    command: typeof raw.command === 'string' ? raw.command : null,
    permissions,
    views,
    settings,
    commands
  };
  if (typeof raw.icon === 'string' && raw.icon.trim()) entry.icon = raw.icon.trim();
  if (errors && errors.length) {
    entry.error = errors.map((e) => `${e.field}: ${e.message}`).join('; ');
    entry.errors = errors;
  }
  return entry;
}

/**
 * Scan pluginsDir (non-directories and folders without manifest.json are ignored).
 * Returns { plugins: [summary...] } sorted by id. Each summary:
 * { id, name, version, apiVersion, enabled, status, error?, errors?, main, permissions, views, settings, commands }.
 * enabled = persisted preference (default true) AND status === 'ok'.
 */
export function listPlugins({ pluginsDir, dataDir } = {}) {
  const dir = path.resolve(String(pluginsDir));
  const enabledMap = dataDir ? readEnabledMap(dataDir) : {};
  let dirents = [];
  try { dirents = fs.readdirSync(dir, { withFileTypes: true }); } catch { dirents = []; }
  const plugins = [];
  for (const ent of dirents) {
    if (ent.name.startsWith('.')) continue;
    const entryDir = path.join(dir, ent.name);
    try {
      if (!fs.statSync(entryDir).isDirectory()) continue;
    } catch {
      continue;
    }
    // Non-plugin folders (no manifest.json) are ignored.
    if (!fs.existsSync(path.join(entryDir, 'manifest.json'))) continue;
    const vr = validatePluginDir(entryDir);
    const raw = isPlainObject(vr.manifest) ? vr.manifest : {};
    const id = ent.name;
    let status = vr.status;
    const errors = [...vr.errors];
    if (vr.ok && vr.id !== ent.name) {
      status = 'error';
      errors.push({ field: 'id', code: 'dir_mismatch', message: `manifest id "${vr.id}" does not match directory name "${ent.name}"` });
    }
    const pref = enabledMap[id] !== false;
    const enabled = status === 'ok' ? pref : false;
    plugins.push(summarizeEntry(raw, { id, status, errors, enabled }));
  }
  plugins.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return { plugins };
}

export function getPlugin(pluginsDir, dataDir, id) {
  const { plugins } = listPlugins({ pluginsDir, dataDir });
  return plugins.find((p) => p.id === id) || null;
}

// ---------------------------------------------------------------------------
// Scaffold a minimal runnable plugin
// ---------------------------------------------------------------------------

function titleFromId(id) {
  return String(id).split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || id;
}

function templateFiles(id, name) {
  const manifest = {
    id,
    name,
    version: '1.0.0',
    apiVersion: HOST_API_VERSION,
    description: `Scaffolded plugin: ${name}`,
    author: 'local',
    main: 'index.html',
    icon: 'plug',
    permissions: ['storage'],
    contributes: {
      views: [{ key: 'main', title: name, description: `Main view of ${name}`, icon: 'plug' }],
      settings: [{ id, title: name, fields: [{ key: 'note', label: 'Note', type: 'text', default: '' }] }],
      commands: [{ id: 'open-main', title: `Open ${name}` }]
    }
  };
  const indexHtml = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <title>${name}</title>`,
    '  <link rel="stylesheet" href="/plugin-sdk/v1/bridge-plugin.css" />',
    '</head>',
    '<body>',
    `  <main id="app" class="bp-root" data-plugin="${id}"></main>`,
    '  <script type="module" src="./view.js"></script>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
  const viewJs = [
    "import { definePlugin } from '/plugin-sdk/v1/bridge-plugin.js';",
    '',
    'function listOf(conversations) {',
    '  if (Array.isArray(conversations)) return conversations;',
    '  return Object.values(conversations || {});',
    '}',
    '',
    'export default definePlugin({',
    '  async onInit(ctx) {',
    '    if (ctx.applyTheme) ctx.applyTheme();',
    '    this.ctx = ctx;',
    '    this.render(await ctx.request("snapshot.get"));',
    '    ctx.on("event", (ev) => { if (ev && ev.event === "snapshot") this.render(ev.payload); });',
    '  },',
    '  render(snapshot) {',
    '    const root = document.getElementById("app");',
    '    if (!root) return;',
    '    root.textContent = "";',
    '    const title = document.createElement("h1");',
    `    title.textContent = ${JSON.stringify(name)};`,
    '    const sum = document.createElement("p");',
    '    const count = listOf(snapshot && snapshot.conversations).length;',
    '    sum.textContent = "Conversations: " + count;',
    '    root.appendChild(title);',
    '    root.appendChild(sum);',
    '  }',
    '});',
    ''
  ].join('\n');
  const readme = [
    `# ${name}`,
    '',
    `Plugin id: \`${id}\` (apiVersion ${HOST_API_VERSION}).`,
    '',
    '## Files',
    '- `manifest.json` — plugin manifest (validated by `bridge plugins validate`)',
    '- `index.html` — view entry (loaded inside a sandboxed iframe)',
    '- `view.js` — plugin code using `/plugin-sdk/v1/bridge-plugin.js`',
    '',
    '## Permissions',
    'Declared in `manifest.json` under `permissions`: `storage` only by default.',
    '',
    '## Develop',
    '1. `bridge plugins validate ' + id + '`',
    '2. `bridge serve` and open the view from Views & plugins.',
    ''
  ].join('\n');
  return {
    'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'index.html': indexHtml,
    'view.js': viewJs,
    'README.md': readme
  };
}

export function scaffoldPlugin(pluginsDir, id, { name } = {}) {
  const pid = String(id ?? '').trim();
  if (!PLUGIN_ID_RE.test(pid)) {
    throw new BridgeError('E_VALIDATION', `invalid plugin id: ${pid || '(empty)'}`, {
      hint: 'use 2-32 chars: lowercase letters/digits/hyphen, starting alphanumeric',
      details: [{ field: 'id', code: 'invalid', message: 'id must match ^[a-z0-9][a-z0-9-]{1,31}$', got: pid }]
    });
  }
  if (RESERVED_PLUGIN_IDS.has(pid)) {
    throw new BridgeError('E_VALIDATION', `reserved plugin id: ${pid}`, { details: [{ field: 'id', code: 'reserved', message: `reserved: ${[...RESERVED_PLUGIN_IDS].join(', ')}` }] });
  }
  const base = path.resolve(String(pluginsDir));
  const dir = path.join(base, pid);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) {
    throw new BridgeError('E_VALIDATION', `plugin already exists: ${dir}`, {
      hint: 'pick another id or remove the existing plugin folder',
      details: [{ field: 'id', code: 'exists', message: 'plugin directory already exists', got: pid }]
    });
  }
  fs.mkdirSync(dir, { recursive: true });
  const displayName = typeof name === 'string' && name.trim() ? name.trim() : titleFromId(pid);
  const files = templateFiles(pid, displayName);
  const written = [];
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel);
    fs.writeFileSync(file, content, 'utf8');
    written.push(rel);
  }
  return { id: pid, dir, files: written };
}

// ---------------------------------------------------------------------------
// Direct CLI: `node bin/plugins.mjs list|validate|scaffold|enable|disable` (delegates to bridge run)
// ---------------------------------------------------------------------------

const isMain = (() => {
  try {
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  // async IIFE (instead of top-level await) so the CLI can be bundled to CJS for the standalone SEA exe
  void (async () => {
    try {
      const { run } = await import('./bridge.mjs');
      const rest = process.argv.slice(2);
      const result = await run(['plugins', ...(rest.length ? rest : ['list'])]);
      if (!result.ok) process.exitCode = result.code;
    } catch (e) {
      console.error(e && e.message ? e.message : String(e));
      process.exitCode = 1;
    }
  })();
}
