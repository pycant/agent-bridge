'use strict';
/**
 * agent-bridge desktop shell — Electron main process.
 *
 * Shipped as <installDir>/gui/agent-bridge-gui.exe (+ resources/app = this folder).
 * On launch it:
 *   1. shows the splash window immediately (no browser, no address bar);
 *   2. reuses a running local `bridge serve` (ports 4173-4182, /api/health) or
 *      spawns <installDir>/bin/bridge.exe serve --port <free port>;
 *   3. loads the bundled web UI (http://127.0.0.1:<port>/) into the same window;
 *   4. kills the service it started when the app quits.
 *
 * Env overrides (testing / dev):
 *   BRIDGE_RUNTIME_EXE   explicit path to bridge.exe
 *   BRIDGE_INSTALL_DIR   explicit install root (folder containing bin/ and web/)
 *   BRIDGE_GUI_DEVTOOLS=1  enable F12 / Ctrl+Shift+I devtools
 */

const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const APP_TITLE = 'Agent Bridge';
const APP_USER_MODEL_ID = 'com.agentbridge.desktop';
const PORTS = [4173, 4174, 4175, 4176, 4177, 4178, 4179, 4180, 4181, 4182];
const HEALTH_TIMEOUT_MS = 350;
const SPAWN_WAIT_MS = 9000;
const DARK_BG = '#111110';
const DEVTOOLS = String(process.env.BRIDGE_GUI_DEVTOOLS || '') === '1';

/* ------------------------------------------------------------------ */
/* Setup-wizard mode                                                   */
/* The GUI installer extracts this shell to a temp folder and spawns   */
/* it with BRIDGE_WIZARD_URL=http://127.0.0.1:<port>/ so the install   */
/* wizard opens in a native window instead of a browser tab.           */
/* ------------------------------------------------------------------ */
const WIZARD_URL = String(process.env.BRIDGE_WIZARD_URL || '').trim();
let WIZARD_ORIGIN = '';
if (WIZARD_URL) {
  try { WIZARD_ORIGIN = new URL(WIZARD_URL).origin; } catch { WIZARD_ORIGIN = ''; }
  // Dedicated Chromium profile: the wizard must not share the single-instance
  // lock or localStorage with the installed app (which may be launched while
  // the wizard is still open).
  try { app.setPath('userData', path.join(path.dirname(process.execPath), 'wizard-profile')); } catch { /* ignore */ }
}

let mainWindow = null;
let serviceChild = null;
let servicePort = 0;
let serviceOwned = false;   // true when this app spawned the running serve process
let serviceDataDir = '';    // data dir reported by the running serve (/api/health)
let restarting = false;     // true while switching data dir (suppresses "service lost")
let startupDone = false;
let quitting = false;
let logFile = '';

/* ------------------------------------------------------------------ */
/* Logging                                                             */
/* ------------------------------------------------------------------ */
function initLog() {
  try {
    const base = path.join(process.env.LOCALAPPDATA || os.homedir(), 'agent-bridge');
    fs.mkdirSync(base, { recursive: true });
    logFile = path.join(base, 'gui.log');
    // rotate if it gets large
    try {
      const st = fs.statSync(logFile);
      if (st.size > 512 * 1024) fs.renameSync(logFile, logFile + '.1');
    } catch { /* first run */ }
  } catch {
    logFile = '';
  }
}
function logLine(msg) {
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch { /* ignore */ }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ------------------------------------------------------------------ */
/* Runtime discovery                                                   */
/* ------------------------------------------------------------------ */
function resolveRuntime() {
  const envExe = process.env.BRIDGE_RUNTIME_EXE;
  const envDir = process.env.BRIDGE_INSTALL_DIR;
  if (envExe && fs.existsSync(envExe)) {
    const exe = path.resolve(envExe);
    const installDir = envDir ? path.resolve(envDir) : path.resolve(path.dirname(exe), '..');
    return { exe, installDir };
  }
  const exeDir = path.dirname(process.execPath);
  const candidates = [];
  if (envDir) candidates.push(path.resolve(envDir));
  candidates.push(path.resolve(exeDir, '..'));                 // <installDir>/gui/<exe>
  candidates.push(path.resolve(exeDir, '..', '..'));           // dev: node_modules/electron/dist/electron.exe
  candidates.push(path.resolve(__dirname, '..', '..'));        // dev: repo root next to packaging/
  for (const dir of candidates) {
    const exe = path.join(dir, 'bin', 'bridge.exe');
    if (fs.existsSync(exe)) return { exe, installDir: dir };
  }
  return { exe: '', installDir: '' };
}

/* ------------------------------------------------------------------ */
/* Local service + data dir                                            */
/* ------------------------------------------------------------------ */
/**
 * Optional data dir override (lets the desktop app show an existing bridge
 * data folder instead of the default %LOCALAPPDATA%\agent-bridge\data):
 *   1. `--data-dir=<path>` argument (e.g. set on the shortcut)
 *   2. env BRIDGE_DATA_DIR
 *   3. %LOCALAPPDATA%\agent-bridge\gui.config.json  { "dataDir": "..." }
 * Empty string = use bridge.exe's default.
 */
function resolveDataDir() {
  const prefix = '--data-dir=';
  const arg = (process.argv || []).find((a) => typeof a === 'string' && a.startsWith(prefix));
  if (arg) {
    const v = arg.slice(prefix.length).trim();
    if (v) return path.resolve(v);
  }
  const envDir = String(process.env.BRIDGE_DATA_DIR || '').trim();
  if (envDir) return path.resolve(envDir);
  try {
    const base = process.env.LOCALAPPDATA || os.homedir();
    const cfgPath = path.join(base, 'agent-bridge', 'gui.config.json');
    if (fs.existsSync(cfgPath)) {
      const j = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (j && typeof j.dataDir === 'string' && j.dataDir.trim()) return path.resolve(j.dataDir.trim());
    }
  } catch { /* ignore bad config */ }
  return '';
}

function sameDir(a, b) {
  if (!a || !b) return false;
  const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** Resolves to `{ dataDir }` for a healthy agent-bridge serve, else null. */
function probeHealth(port, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4096) body += c; });
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          if (res.statusCode === 200 && j && j.ok === true) done({ dataDir: typeof j.dataDir === 'string' ? j.dataDir : '' });
          else done(null);
        } catch { done(null); }
      });
      res.on('error', () => done(null));
    });
    req.on('timeout', () => { req.destroy(); done(null); });
    req.on('error', () => done(null));
  });
}

function onServiceLost() {
  if (quitting || !mainWindow || mainWindow.isDestroyed()) return;
  logLine('service process exited unexpectedly');
  mainWindow.loadFile(path.join(__dirname, 'error.html'), {
    query: {
      title: '本地服务已停止',
      message: '本地服务进程已退出（端口 ' + servicePort + '）。请关闭窗口后重新打开 Agent Bridge。',
      log: logFile,
    },
  });
}

async function ensureService(runtime, dataDir = '') {
  const accepts = (h) => Boolean(h) && (!dataDir || sameDir(h.dataDir, dataDir));
  for (const p of PORTS) {
    const h = await probeHealth(p, HEALTH_TIMEOUT_MS);
    if (accepts(h)) {
      logLine(`reusing running service on 127.0.0.1:${p} (data: ${h.dataDir || 'default'})`);
      return { port: p, spawned: false, dataDir: h.dataDir || '' };
    }
    if (h && dataDir) logLine(`port ${p} serves another data dir (${h.dataDir}) - skipped`);
  }
  if (!runtime.exe) {
    throw new Error('找不到本地运行时 bin\\bridge.exe，请重新安装 Agent Bridge (GUI)。');
  }
  for (const p of PORTS) {
    let exited = false;
    const args = ['serve', '--host', '127.0.0.1', '--port', String(p)];
    if (dataDir) args.push('--dir', dataDir);
    const child = spawn(runtime.exe, args, {
      cwd: runtime.installDir,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('exit', () => {
      exited = true;
      if (serviceChild === child) serviceChild = null;
      if (startupDone && !quitting && !restarting) onServiceLost();
    });
    child.once('error', (e) => { exited = true; logLine(`spawn failed: ${String((e && e.message) || e)}`); });
    serviceChild = child;
    const deadline = Date.now() + SPAWN_WAIT_MS;
    while (Date.now() < deadline) {
      const h = await probeHealth(p, HEALTH_TIMEOUT_MS);
      if (accepts(h)) {
        logLine(`started ${runtime.exe} serve --port ${p}${dataDir ? ` --dir ${dataDir}` : ''}`);
        return { port: p, spawned: true, dataDir: (h && h.dataDir) || dataDir || '' };
      }
      if (exited) break;
      await sleep(150);
    }
    if (serviceChild === child) {
      try { child.kill(); } catch { /* ignore */ }
      serviceChild = null;
    }
    logLine(`port ${p} not usable, trying next`);
  }
  throw new Error(
    '无法启动本地服务：端口 4173–4182 均被占用或启动超时。\n\n' +
    '可在终端手动运行：\n"' + runtime.exe + '" serve --port 4173' + (dataDir ? ` --dir "${dataDir}"` : '') + '\n\n日志：' + (logFile || '—'),
  );
}

/* ------------------------------------------------------------------ */
/* Data dir management (Settings → Data)                               */
/* ------------------------------------------------------------------ */
function defaultDataDirPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'agent-bridge', 'data');
}
function dataDirConfigPath() {
  const base = process.env.LOCALAPPDATA || os.homedir();
  return path.join(base, 'agent-bridge', 'gui.config.json');
}
function readGuiConfig() {
  try {
    const j = JSON.parse(fs.readFileSync(dataDirConfigPath(), 'utf8'));
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}
function writeGuiConfig(obj) {
  const p = dataDirConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}
function dataDirSource() {
  const prefix = '--data-dir=';
  const arg = (process.argv || []).find((a) => typeof a === 'string' && a.startsWith(prefix));
  if (arg) {
    const v = arg.slice(prefix.length).trim();
    if (v) return { source: 'arg', configuredDir: path.resolve(v) };
  }
  const envDir = String(process.env.BRIDGE_DATA_DIR || '').trim();
  if (envDir) return { source: 'env', configuredDir: path.resolve(envDir) };
  const cfg = readGuiConfig();
  if (typeof cfg.dataDir === 'string' && cfg.dataDir.trim()) return { source: 'config', configuredDir: path.resolve(cfg.dataDir.trim()) };
  return { source: 'default', configuredDir: '' };
}
function dirStats(dir) {
  const out = { exists: false, files: 0, sizeBytes: 0 };
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return out;
    out.exists = true;
    const walk = (d, depth) => {
      if (depth > 6) return;
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        try {
          if (ent.isDirectory()) walk(p, depth + 1);
          else if (ent.isFile()) { out.files += 1; out.sizeBytes += fs.statSync(p).size; }
        } catch { /* ignore */ }
      }
    };
    walk(dir, 0);
  } catch { /* ignore */ }
  return out;
}
function dataDirInfo() {
  const src = dataDirSource();
  const current = serviceDataDir || src.configuredDir || defaultDataDirPath();
  const st = dirStats(current);
  return {
    current,
    defaultDir: defaultDataDirPath(),
    configuredDir: src.configuredDir,
    source: src.source,
    configPath: dataDirConfigPath(),
    exists: st.exists,
    files: st.files,
    sizeBytes: st.sizeBytes,
  };
}
function samePathNorm(a, b) {
  const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}
function stopOwnedService() {
  return new Promise((resolve) => {
    const child = serviceChild;
    serviceOwned = false;
    if (!child) { resolve(); return; }
    serviceChild = null;
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
    const t = setTimeout(finish, 2500);
    try { child.once('exit', finish); } catch { /* ignore */ }
    try { child.kill(); } catch { finish(); }
  });
}

/**
 * Switch the desktop app to another data dir; optionally move all data there
 * (copy → verify → delete old), restart the local service and reload the window.
 * Returns { ok, dataDir?, moved?, warnings?, error? }.
 */
async function applyDataDir(opts = {}) {
  const move = Boolean(opts && opts.move);
  const src = dataDirSource();
  if (src.source === 'arg' || src.source === 'env') {
    const how = src.source === 'arg' ? '启动参数 --data-dir' : '环境变量 BRIDGE_DATA_DIR';
    return { ok: false, error: `当前数据目录由${how}固定（${src.configuredDir}），无法在设置中修改。请去掉该参数/变量后重启应用。` };
  }
  const raw = String((opts && opts.dir) || '').trim().replace(/^"+|"+$/g, '');
  if (!raw) return { ok: false, error: '请填写新的数据目录（绝对路径）' };
  if (!path.isAbsolute(raw)) return { ok: false, error: '数据目录必须是绝对路径，例如 D:\\agent-bridge-data' };
  const target = path.resolve(raw);
  if (/^[A-Za-z]:\\?$/.test(target)) return { ok: false, error: '不能使用磁盘根目录作为数据目录' };
  const current = serviceDataDir || src.configuredDir || defaultDataDirPath();
  if (samePathNorm(target, current)) return { ok: true, dataDir: current, moved: false, warnings: [] };

  const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();
  let moved = false;
  const warnings = [];
  const prevCfg = (() => { try { return fs.readFileSync(dataDirConfigPath(), 'utf8'); } catch { return null; } })();

  if (move) {
    if (target.toLowerCase().startsWith(norm(current) + path.sep) || norm(current).startsWith(norm(target) + path.sep)) {
      return { ok: false, error: '目标目录不能位于当前数据目录内部，也不能是当前目录的上级目录' };
    }
    if (servicePort && !serviceOwned) {
      return { ok: false, error: '当前本地服务是由外部启动的（如命令行 bridge serve）。请先停止它再移动数据，或取消勾选“同时移动现有数据”仅切换目录。' };
    }
    if (fs.existsSync(target)) {
      if (!fs.statSync(target).isDirectory()) return { ok: false, error: '目标路径已存在且不是文件夹' };
      let names = [];
      try { names = fs.readdirSync(target); } catch (e) { return { ok: false, error: `无法读取目标目录: ${String((e && e.message) || e)}` }; }
      if (names.length > 0) {
        return { ok: false, error: '移动数据时目标目录必须为空或尚不存在（避免覆盖已有数据）。若想切换到已有数据目录，请取消勾选“同时移动现有数据”。' };
      }
    }
  } else if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
    return { ok: false, error: '目标路径已存在且不是文件夹' };
  }

  restarting = true;
  try {
    // Stop the service we own before touching dirs/port: moving needs quiet files,
    // switching must free the port so the new --dir service keeps reusing it.
    await stopOwnedService();
    if (move) {
      if (fs.existsSync(current)) {
        fs.mkdirSync(target, { recursive: true });
        fs.cpSync(current, target, { recursive: true, force: true, errorOnExist: false, dereference: false });
        if (fs.existsSync(path.join(current, 'agents.json')) && !fs.existsSync(path.join(target, 'agents.json'))) {
          throw new Error('复制校验失败：目标目录缺少 agents.json');
        }
        try {
          fs.rmSync(current, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch (e) {
          warnings.push(`旧目录部分文件未能删除（可能被占用）：${String((e && e.message) || e)}`);
        }
        moved = true;
      } else {
        fs.mkdirSync(target, { recursive: true });
      }
    } else if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    const cfg = readGuiConfig();
    cfg.dataDir = target;
    writeGuiConfig(cfg);
    const svc = await ensureService(resolveRuntime(), target);
    servicePort = svc.port;
    serviceOwned = svc.spawned;
    serviceDataDir = svc.dataDir || target;
    startupDone = true;
    restarting = false;
    logLine(`data dir changed -> ${serviceDataDir} (${move ? 'moved' : 'switched'}); service on ${svc.port}`);
    return { ok: true, dataDir: serviceDataDir, moved, warnings };
  } catch (e) {
    restarting = false;
    const msg = String((e && e.message) || e);
    if (!moved) {
      // nothing moved yet → restore config and bring the old dir's service back
      try {
        if (prevCfg === null) { try { fs.unlinkSync(dataDirConfigPath()); } catch { /* ignore */ } }
        else fs.writeFileSync(dataDirConfigPath(), prevCfg, 'utf8');
      } catch { /* ignore */ }
      try {
        const oldSvc = await ensureService(resolveRuntime(), dataDirSource().configuredDir);
        servicePort = oldSvc.port;
        serviceOwned = oldSvc.spawned;
        serviceDataDir = oldSvc.dataDir || '';
        startupDone = true;
      } catch { /* ignore */ }
    }
    return {
      ok: false,
      error: msg + (moved ? `（数据已复制并移动到 ${target}，配置已指向新目录）` : '') + (warnings.length ? `；${warnings.join('；')}` : ''),
      dataDir: moved ? target : undefined,
    };
  }
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */
function isAppUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (WIZARD_URL) return !!WIZARD_ORIGIN && rawUrl.startsWith(WIZARD_ORIGIN);
    if (u.protocol === 'file:') return true;
    if (u.protocol !== 'http:') return false;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false;
    return PORTS.includes(Number(u.port || 80));
  } catch {
    return false;
  }
}

function openExternal(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(rawUrl);
  } catch { /* ignore */ }
}

function attachGuards(win) {
  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  if (DEVTOOLS) {
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const key = String(input.key || '');
      if (key === 'F12' || (input.control && input.shift && key.toLowerCase() === 'i')) {
        wc.toggleDevTools();
        event.preventDefault();
      }
    });
  }
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.ico');
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: DARK_BG,
    title: APP_TITLE,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  win.on('page-title-updated', (event) => { event.preventDefault(); });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  attachGuards(win);

  // Keep the splash navigation promise: start() waits for it (bounded) before
  // loading the app URL — superseding an in-flight navigation rejects with
  // ERR_ABORTED and would otherwise surface as a startup failure.
  win.__splashDone = win.loadFile(path.join(__dirname, 'splash.html')).catch(() => {});
  return win;
}

function createWizardWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.ico');
  const win = new BrowserWindow({
    useContentSize: true,
    width: 916,
    height: 660,
    minWidth: 800,
    minHeight: 600,
    show: false,
    backgroundColor: '#151514',
    title: '安装 Agent Bridge',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  attachGuards(win);
  win.loadURL(WIZARD_URL);
  return win;
}

/* ------------------------------------------------------------------ */
/* Startup                                                             */
/* ------------------------------------------------------------------ */
function startWizard() {
  initLog();
  logLine(`wizard shell (electron ${process.versions.electron})`);
  mainWindow = createWizardWindow();
  if (DEVTOOLS) {
    try { mainWindow.webContents.openDevTools({ mode: 'detach' }); } catch { /* ignore */ }
  }
}

function notifyInstallerQuit() {
  try {
    const u = new URL('/api/quit', WIZARD_URL);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', timeout: 800 }, () => {});
    req.on('error', () => {});
    req.on('timeout', () => req.destroy());
    req.end();
  } catch { /* ignore */ }
}

function showStartupError(msg) {
  logLine('startup failed: ' + msg.replace(/\s+/g, ' '));
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.loadFile(path.join(__dirname, 'error.html'), {
    query: { title: '无法启动 Agent Bridge', message: msg, log: logFile || '—' },
  }).catch(() => {});
}

async function start() {
  initLog();
  logLine(`desktop shell ${app.getVersion()} (electron ${process.versions.electron})`);
  const runtime = resolveRuntime();
  const dataDir = resolveDataDir();
  if (dataDir) logLine(`data dir override: ${dataDir}`);
  mainWindow = createWindow();
  let svc;
  try {
    svc = await ensureService(runtime, dataDir);
  } catch (e) {
    showStartupError(String((e && e.message) || e));
    return;
  }
  servicePort = svc.port;
  serviceOwned = svc.spawned;
  serviceDataDir = svc.dataDir || dataDir || '';
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Let the splash finish loading before navigating away (avoids ERR_ABORTED
  // races on a freshly installed, still-being-scanned disk).
  try { await Promise.race([mainWindow.__splashDone || Promise.resolve(), sleep(1500)]); } catch { /* ignore */ }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const url = `http://127.0.0.1:${svc.port}/`;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await mainWindow.loadURL(url);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      logLine(`loadURL attempt ${attempt + 1} failed: ${String((e && e.message) || e)}`);
      await sleep(400);
      if (!mainWindow || mainWindow.isDestroyed()) return;
    }
  }
  if (lastErr) {
    showStartupError(String((lastErr && lastErr.message) || lastErr));
    return;
  }
  startupDone = true;
  if (DEVTOOLS) {
    try { mainWindow.webContents.openDevTools({ mode: 'detach' }); } catch { /* ignore */ }
  }
}

ipcMain.on('bridge:close-window', (event) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  if (w && !w.isDestroyed()) w.close();
});

ipcMain.handle('bridge:data-dir-info', () => dataDirInfo());
ipcMain.handle('bridge:data-dir-set', async (event, opts) => {
  const res = await applyDataDir(opts || {});
  if (res && res.ok) {
    // resolve the invoke result first, then reload the window against the new service
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && servicePort) {
        mainWindow.loadURL(`http://127.0.0.1:${servicePort}/`).catch(() => {});
      }
    }, 220);
  }
  return res;
});
ipcMain.handle('bridge:pick-folder', async (event, opts) => {
  const o = opts && typeof opts === 'object' ? opts : {};
  const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  const dlgOpts = {
    title: typeof o.title === 'string' && o.title ? o.title : undefined,
    defaultPath: typeof o.defaultPath === 'string' && o.defaultPath ? o.defaultPath : undefined,
    properties: ['openDirectory', 'createDirectory'],
  };
  try {
    const res = win ? await dialog.showOpenDialog(win, dlgOpts) : await dialog.showOpenDialog(dlgOpts);
    return res && !res.canceled && res.filePaths && res.filePaths.length ? res.filePaths[0] : '';
  } catch {
    return '';
  }
});

const gotLock = WIZARD_URL ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  if (!WIZARD_URL) {
    app.on('second-instance', () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    });
  }

  app.whenReady().then(() => {
    app.setAppUserModelId(WIZARD_URL ? 'com.agentbridge.setup' : APP_USER_MODEL_ID);
    Menu.setApplicationMenu(null);
    return WIZARD_URL ? startWizard() : start();
  }).catch((e) => {
    logLine('fatal: ' + String((e && e.stack) || e));
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (WIZARD_URL) {
      // Closing the wizard window must also stop the setup process (and let it
      // delete its temp runtime folder).
      notifyInstallerQuit();
      setTimeout(() => app.quit(), 300);
      return;
    }
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    if (serviceChild) {
      const child = serviceChild;
      serviceChild = null;
      try { child.kill(); } catch { /* ignore */ }
    }
  });
}

// Last line of defence: never leave the `bridge.exe serve` child behind if the
// main process exits through an unexpected path.
process.on('exit', () => {
  if (serviceChild) {
    try { serviceChild.kill(); } catch { /* ignore */ }
  }
});
