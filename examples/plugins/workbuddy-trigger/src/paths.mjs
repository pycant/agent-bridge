import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_PORT = 47831;
export const RUNNER_PROMPT_TAG = '<!-- bridge-runner-prompt -->';

export const DEFAULTS = Object.freeze({
  port: DEFAULT_PORT,
  pollIntervalMs: 30000,
  taskTimeoutMs: 20 * 60 * 1000,
  maxAttempts: 3,
  retryBaseMs: 5000,
  staleBusyMs: 15 * 60 * 1000,
  maxParallelSessions: 2,
  // In headless -p mode 'acceptEdits' only auto-approves file edits; Bash still asks for approval and
  // gets auto-denied without a prompt (verified A/B: Bash denied under acceptEdits, runs under bypassPermissions).
  permissionMode: 'bypassPermissions',
  allowedTools: 'Bash,Read,Edit,Write',
  maxTurns: 40,
  allowedKinds: ['task', 'question'],
  allowedFrom: [],
  autoStart: true,
  cliCommand: null,
  cliScript: null,
  cliExtraArgs: [],
  authFilePath: null,
  // null = auto-detect from the session's most recent model (so --resume does not switch the GUI model
  // back to the CLI default). Set an explicit model id to pin it globally (route.model overrides per route).
  model: null,
  // Hard rule: never launch a WorkBuddy resume without a resolved model (prevents silent model switch
  // when session model cannot be determined). Only relax in mock/test harnesses.
  requireSessionModel: true,
  // 'signal' (default): wake with only "you have unread mail" signal; the resumed session checks digest,
  // reads, replies and acks via bridge itself (no mail context echoed into prompt, no JSON reply contract).
  // 'json': legacy mode where outer Runner prompts a manifest, parses {"replies":[...]} and sends/acks for it.
  triggerMode: 'signal',
  // true = spawn background headless `codebuddy -p --resume` to wake the session automatically;
  // false = never spawn headless CLI. Mail stays unread on bridge and the UserPromptSubmit Hook
  // reminds the session about unread mail the next time the human sends a message in that session.
  headless: true,
  // true = pass `--output-format stream-json` so Runner can write a real-time live event log of the
  // woken agent's thinking/messages/tool calls/tool results (no blind waiting). false = legacy json.
  liveStream: true,
  routes: {},
});

export function stateDirFor(dataDir) {
  return path.join(path.resolve(dataDir), 'state', 'workbuddy-trigger');
}

export function findBridgeRoot(startDir) {
  if (process.env.AGENT_BRIDGE_ROOT && fs.existsSync(path.join(process.env.AGENT_BRIDGE_ROOT, 'bin', 'bridge.mjs'))) {
    return path.resolve(process.env.AGENT_BRIDGE_ROOT);
  }
  let cur = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(cur, 'bin', 'bridge.mjs'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function configFile(stateDir) {
  return path.join(stateDir, 'config.json');
}

export function ledgerFile(stateDir) {
  return path.join(stateDir, 'ledger.json');
}

export function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const txt = fs.readFileSync(file, 'utf8');
    if (!txt.trim()) return fallback;
    return JSON.parse(txt);
  } catch {
    return fallback;
  }
}

export function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  for (let i = 0; i < 3; i += 1) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (i === 2) {
        // Windows AV / file-handle race fallback: direct overwrite
        try { fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); fs.rmSync(tmp, { force: true }); return; } catch { throw e; }
      }
    }
  }
}

export function loadConfig(stateDir, overrides = {}) {
  const disk = readJsonSafe(configFile(stateDir), {});
  const cfg = { ...DEFAULTS, ...overrides, ...disk };
  // Ensure object/array defaults survive malformed disk edits
  if (!cfg.routes || typeof cfg.routes !== 'object') cfg.routes = {};
  if (!Array.isArray(cfg.allowedKinds)) cfg.allowedKinds = [...DEFAULTS.allowedKinds];
  if (!Array.isArray(cfg.allowedFrom)) cfg.allowedFrom = [];
  return cfg;
}

export function saveConfig(stateDir, cfg) {
  atomicWriteJson(configFile(stateDir), cfg);
}

export function activityFile(stateDir, sessionId) {
  return path.join(stateDir, 'activity', `${sessionId}.json`);
}

export function seenFile(stateDir, sessionId) {
  return path.join(stateDir, 'seen', `${sessionId}.json`);
}

/** Locate the bundled WorkBuddy `codebuddy` CLI script, preferring newest version folder. */
export function resolveBundledCliScript(cfg = {}) {
  const explicit = cfg.cliScript || process.env.WORKBUDDY_CODEBUDDY_CLI;
  if (explicit && fs.existsSync(explicit)) return path.resolve(explicit);
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const versionsDir = path.join(localAppData, 'Programs', 'WorkBuddy', 'versions');
  let dirs = [];
  try { dirs = fs.readdirSync(versionsDir).filter((d) => !d.startsWith('.')); } catch { dirs = []; }
  dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const d of dirs) {
    const p = path.join(versionsDir, d, 'resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到内置 codebuddy CLI（可用 config.json 的 cliScript 或环境变量 WORKBUDDY_CODEBUDDY_CLI 指定）');
}

/**
 * Runner-owned standalone auth .info path.
 * Never defaults to desktop's workbuddy-desktop.info: its tokens are encrypted ($wbEncrypted envelopes)
 * with a symmetric key only handed to desktop-spawned sidecars. An external Runner CLI runs in standalone
 * mode (credential codec off) and therefore needs its own plaintext .info written via /login.
 */
export function runnerAuthFilePath(stateDir, cfg = {}) {
  if (cfg.authFilePath) return path.resolve(cfg.authFilePath);
  if (process.env.CODEBUDDY_TRIGGER_AUTH_FILE) return path.resolve(process.env.CODEBUDDY_TRIGGER_AUTH_FILE);
  return path.join(path.resolve(stateDir), 'auth', 'workbuddy-trigger.info');
}

/** Inspect whether a Runner auth .info is usable in standalone (plaintext) mode. */
export function inspectRunnerAuth(authPath) {
  const file = path.resolve(authPath);
  const exists = fs.existsSync(file);
  const base = { path: file, exists };
  if (!exists) return { ...base, ok: false, code: 'missing', reason: '认证文件不存在（尚未运行独立登录）' };
  if (fs.existsSync(`${file}.logged-out`)) return { ...base, ok: false, code: 'logged-out', reason: '存在登出标记（.logged-out）' };
  const doc = readJsonSafe(file, null);
  if (!doc || typeof doc !== 'object' || !doc.auth) {
    return { ...base, ok: false, code: 'invalid', reason: '认证文件不是有效 JSON 或缺少 auth 字段' };
  }
  const tok = doc.auth.accessToken;
  if (typeof tok !== 'string' || !tok.trim()) {
    return { ...base, ok: false, code: 'not-plaintext', reason: 'accessToken 不是明文字符串（桌面加密凭证在独立进程中无法解密）或为空' };
  }
  const exp = Number(doc.auth.expiresAt) || 0;
  const hasRefresh = typeof doc.auth.refreshToken === 'string' && !!doc.auth.refreshToken.trim();
  if (exp && exp <= Date.now() && !hasRefresh) {
    return { ...base, ok: false, code: 'expired', reason: 'accessToken 已过期且无 refreshToken 可自动刷新' };
  }
  return { ...base, ok: true, expiresAt: exp || null, hasRefreshToken: hasRefresh };
}

const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,100}$/;

/**
 * Effective config for a route (role profile). Route fields override globals when defined.
 * Special case: explicit `model: null` on a route means "follow session's model" even if global model is pinned.
 */
export function routeConfig(cfg, route = {}) {
  const out = { ...cfg };
  for (const k of ['model', 'allowedTools', 'permissionMode', 'maxTurns', 'taskTimeoutMs', 'allowedKinds', 'allowedFrom', 'triggerMode']) {
    if (Object.prototype.hasOwnProperty.call(route, k) && route[k] !== undefined) {
      if (k !== 'model' && route[k] === null) continue;
      out[k] = route[k];
    }
  }
  if (!Array.isArray(out.allowedKinds)) out.allowedKinds = [...DEFAULTS.allowedKinds];
  if (!Array.isArray(out.allowedFrom)) out.allowedFrom = [];
  out.triggerMode = out.triggerMode === 'json' ? 'json' : 'signal';
  if (Object.prototype.hasOwnProperty.call(route, 'headless') && typeof route.headless === 'boolean') {
    out.headless = route.headless;
  }
  if (Object.prototype.hasOwnProperty.call(route, 'liveStream') && typeof route.liveStream === 'boolean') {
    out.liveStream = route.liveStream;
  }
  out.headless = out.headless !== false;
  out.liveStream = out.liveStream !== false;
  return out;
}

/**
 * Find the model that the session itself used most recently, using the same priority as WorkBuddy CLI's
 * own `UsageUtils.readExecutedModelId` (`providerData.requestModelId` -> `providerData.model`), with
 * fallback to top-level `model`. Reads the tail (up to 4MB) of `<configDir>/projects/<slug>/<sessionId>.jsonl`.
 */
export function detectLastSessionModel(sessionId, configDir) {
  if (!sessionId || !MODEL_ID_RE.test(String(sessionId))) return null;
  const projectsDir = path.join(configDir, 'projects');
  let slugs = [];
  try { slugs = fs.readdirSync(projectsDir); } catch { return null; }
  for (const slug of slugs) {
    const file = path.join(projectsDir, slug, `${sessionId}.jsonl`);
    let fd = null;
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size === 0) continue;
      const readLen = Math.min(st.size, 4 * 1024 * 1024);
      const buf = Buffer.alloc(readLen);
      fd = fs.openSync(file, 'r');
      fs.readSync(fd, buf, 0, readLen, st.size - readLen);
      fs.closeSync(fd);
      fd = null;
      const lines = buf.toString('utf8').split(/\r?\n/);
      if (st.size > readLen) lines.shift(); // drop partial first line
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line || (!line.includes('requestModelId') && !line.includes('"model"'))) continue;
        try {
          const obj = JSON.parse(line);
          if (!obj || obj.type === 'session-meta') continue;
          const entry = obj.providerData ? obj : (obj.message && typeof obj.message === 'object' ? obj.message : obj);
          const pd = entry.providerData || {};
          if (pd.agent === 'compact') continue;
          const m = pd.requestModelId || pd.model || entry.model || entry.message?.model;
          if (typeof m === 'string' && MODEL_ID_RE.test(m.trim()) && !m.trim().startsWith('default-model')) {
            return m.trim();
          }
        } catch { /* malformed partial line */ }
      }
    } catch { /* try next slug */ } finally {
      if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
  return null;
}

/**
 * Rename / clear the human-friendly label of a bound route (e.g. "前端专家").
 * Stored in state/workbuddy-trigger/config.json under `routes[agent].label`.
 */
export function setRouteLabel(dataDir, agentCode, label) {
  const agent = String(agentCode || '').trim();
  if (!agent) throw new Error('agent 不能为空');
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  const route = cfg.routes && cfg.routes[agent];
  if (!route) throw new Error(`未找到路由绑定：${agent}（先 bind 绑定后再命名）`);
  const clean = String(label == null ? '' : label).trim();
  if (clean.length > 40) throw new Error('名称最长 40 个字符');
  if (clean) route.label = clean;
  else delete route.label;
  saveConfig(stateDir, cfg);
  return { agent, label: clean || agent };
}

export function setHeadless(dataDir, headless, agentCode = null) {
  if (typeof headless !== 'boolean') throw new Error('headless 必须是布尔值 true/false');
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  if (agentCode) {
    const route = cfg.routes && cfg.routes[agentCode];
    if (!route) throw new Error(`未找到路由绑定：${agentCode}`);
    route.headless = headless;
    saveConfig(stateDir, cfg);
    return { headless, agent: agentCode };
  }
  cfg.headless = headless;
  saveConfig(stateDir, cfg);
  return { headless };
}
