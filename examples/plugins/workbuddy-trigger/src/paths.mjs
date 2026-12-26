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
  permissionMode: 'acceptEdits',
  allowedTools: 'Bash,Read,Edit,Write',
  maxTurns: 40,
  allowedKinds: ['task', 'question'],
  allowedFrom: [],
  autoStart: true,
  cliCommand: null,
  cliScript: null,
  cliExtraArgs: [],
  authFilePath: null,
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
