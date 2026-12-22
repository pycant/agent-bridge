/**
 * Platform reminder dispatcher (notifier plugins).
 *
 * Invoked as the hidden command `bridge __notify --dir <dataDir> --targets a,b --conv <id> --trigger create|revise`
 * (spawned detached by scheduleNotify() right after a conversation write).
 *
 * For every target recipient agent it builds an unread payload and runs each
 * enabled notifier plugin whose `platforms` match the agent's platform:
 *   - entry plugin: `<pluginDir>/<entry>` is imported and `notify(payload, ctx)`
 *     is awaited (default timeout 5s);
 *   - command plugin: `<command>` runs in a shell with the payload on stdin and
 *     in env (BRIDGE_NOTIFY_JSON, BRIDGE_PLATFORM, BRIDGE_AGENT, BRIDGE_UNREAD,
 *     BRIDGE_DATA_DIR, BRIDGE_PLUGIN_DIR); exit 0 = delivered.
 * Every attempt is appended to `<dataDir>/notify.jsonl`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { _internal } from './bridge.mjs';
import { listPlugins, defaultPluginsDir } from './plugins.mjs';

const ENTRY_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 8000;
const MAX_CONVS = 20;
const BODY_PREVIEW = 280;

export function notifyLogFile(dir) {
  return path.join(path.resolve(String(dir)), 'notify.jsonl');
}

function appendLog(dir, entry) {
  try {
    fs.appendFileSync(notifyLogFile(dir), `${JSON.stringify(entry)}\n`, 'utf8');
  } catch { /* best effort */ }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function unreadForAgent(state, agentCode, limit = MAX_CONVS) {
  const out = [];
  for (const c of state.convs.values()) {
    if (!c.latest || c.deleted) continue;
    if (!_internal.addressedTo(c.latest, agentCode)) continue;
    if (c.latestVer <= _internal.maxReadVer(state.readIdx, c.conv, agentCode)) continue;
    out.push(c);
  }
  out.sort((a, b) => (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0));
  return out.slice(0, limit).map((c) => {
    const l = c.latest;
    return {
      conv: c.conv,
      ver: c.latestVer,
      from: l.from,
      subject: l.subject,
      kind: l.kind,
      priority: l.priority,
      project: l.project,
      branch: l.branch,
      task: l.task,
      updatedAt: c.updatedAt,
      bodyPreview: String(l.body || '').replace(/\s+/g, ' ').slice(0, BODY_PREVIEW),
    };
  });
}

function buildPayload({ dir, agent, state, triggerConv, trigger }) {
  const unread = unreadForAgent(state, agent.code);
  const platform = agent.platform || '';
  return {
    event: 'unread-reminder',
    at: new Date().toISOString(),
    platform,
    agent: { code: agent.code, name: agent.name || agent.code, role: agent.role || '', platform },
    unreadCount: unread.length,
    conversations: unread,
    trigger: { type: trigger || 'create', conv: triggerConv || '' },
    bridge: { dataDir: dir },
  };
}

function expandCommand(template, { pluginDir, dataDir, platform, agent }) {
  return String(template)
    .replace(/\{pluginDir\}/g, pluginDir)
    .replace(/\{dataDir\}/g, dataDir)
    .replace(/\{platform\}/g, platform || '')
    .replace(/\{agent\}/g, agent || '');
}

async function runEntryPlugin(plugin, pluginDir, payload, ctx) {
  const entryPath = path.resolve(pluginDir, String(plugin.entry));
  const mod = await import(`${pathToFileURL(entryPath).href}?t=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const fn = typeof mod.notify === 'function' ? mod.notify : (typeof mod.default === 'function' ? mod.default : null);
  if (!fn) throw new Error('entry module must export notify(payload, ctx) or a default function');
  await withTimeout(fn(payload, ctx), ENTRY_TIMEOUT_MS, `entry timed out after ${ENTRY_TIMEOUT_MS}ms`);
}

function runCommandPlugin(plugin, pluginDir, payload, ctx) {
  return new Promise((resolve, reject) => {
    const cmdText = expandCommand(plugin.command, ctx);
    const env = {
      ...process.env,
      BRIDGE_PLUGIN_DIR: pluginDir,
      BRIDGE_DATA_DIR: ctx.dataDir,
      BRIDGE_PLATFORM: payload.platform,
      BRIDGE_AGENT: payload.agent.code,
      BRIDGE_UNREAD: String(payload.unreadCount),
      BRIDGE_NOTIFY_JSON: JSON.stringify(payload),
    };
    let child;
    try {
      child = spawn(cmdText, { shell: true, env, cwd: pluginDir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    } catch (e) {
      reject(e);
      return;
    }
    let stderr = '';
    child.stderr.on('data', (c) => { if (stderr.length < 2000) stderr += String(c); });
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error(`command timed out after ${COMMAND_TIMEOUT_MS}ms`));
    }, COMMAND_TIMEOUT_MS);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`command exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 200)}` : ''}`));
    });
    try { child.stdin.end(JSON.stringify(payload)); } catch { /* ignore */ }
  });
}

/**
 * Dispatch platform reminders for `targets` (recipient agent codes).
 * Returns { ok, results: [logEntry...], skipped }.
 */
export async function dispatchNotify({ dir, targets = [], conv = '', trigger = 'create' } = {}) {
  const dataDir = path.resolve(String(dir || '.'));
  const pluginsDir = defaultPluginsDir(dataDir);
  const state = _internal.readState(dataDir);
  const { plugins } = listPlugins({ pluginsDir, dataDir });
  const notifiers = plugins.filter((p) => p.kind === 'notifier' && p.status === 'ok' && p.enabled);
  const results = [];
  let skipped = 0;
  if (!notifiers.length) return { ok: true, results, skipped };

  for (const code of targets) {
    const agent = state.agents.find((a) => a.code === code);
    if (!agent) continue;
    const platform = agent.platform || '';
    const matching = notifiers.filter((p) => p.platforms.includes('*') || p.platforms.includes(platform));
    if (!matching.length) {
      skipped += 1;
      continue;
    }
    const payload = buildPayload({ dir: dataDir, agent, state, triggerConv: conv, trigger });
    for (const p of matching) {
      const pluginDir = path.join(pluginsDir, p.id);
      const ctx = { pluginId: p.id, pluginDir, dataDir, platform, agent: code };
      const t0 = Date.now();
      let ok = true;
      let error = '';
      try {
        if (p.entry) await runEntryPlugin(p, pluginDir, payload, ctx);
        else if (p.command) await runCommandPlugin(p, pluginDir, payload, ctx);
        else throw new Error('notifier plugin has neither entry nor command');
      } catch (e) {
        ok = false;
        error = String((e && e.message) || e).slice(0, 300);
      }
      const entry = {
        ts: new Date().toISOString(),
        plugin: p.id,
        platform,
        agent: code,
        ok,
        ms: Date.now() - t0,
        unread: payload.unreadCount,
        trigger: { type: trigger || 'create', conv: conv || '' },
        ...(error ? { error } : {}),
      };
      appendLog(dataDir, entry);
      results.push(entry);
    }
  }
  return { ok: true, results, skipped };
}
