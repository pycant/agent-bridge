'use strict';
/*
 * agent-bridge installer runtime (single-file Node SEA exe, produced by
 * packaging/build-installers.mjs). Serves a local browser wizard, then:
 *   1. extracts the embedded payload (bridge.exe runtime + web/dist + plugin SDK
 *      + reference plugins + launcher/uninstaller) into the chosen install dir;
 *   2. optionally installs the reference plugins into the shared data dir
 *      (%LOCALAPPDATA%\agent-bridge\data\plugins);
 *   3. CLI edition: adds <installDir>\bin to the user PATH (user entry) and
 *      optionally a Start Menu shortcut;
 *      GUI edition: creates Desktop / Start Menu shortcuts for the GUI launcher;
 *   4. registers an "Apps & features" uninstall entry (HKCU, no admin needed).
 *
 * Build-time defines: __EDITION__ ("cli" | "gui"), __APP_VERSION__ ("1.0.0").
 * CLI flags for automation/tests: --no-open, --port <n>, --install-dir <path>.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const { spawn, spawnSync } = require('node:child_process');

const EDITION = typeof __EDITION__ !== 'undefined' ? __EDITION__ : 'cli';
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
const IS_CLI = EDITION === 'cli';
const EDITION_LABEL = IS_CLI ? 'CLI' : 'GUI';
const APP_NAME = IS_CLI ? 'Agent Bridge (CLI)' : 'Agent Bridge (GUI)';
const REG_KEY = IS_CLI ? 'AgentBridgeCLI' : 'AgentBridgeGUI';

const sea = (() => { try { return require('node:sea'); } catch { return null; } })();
function isSea() { return !!(sea && typeof sea.isSea === 'function' && sea.isSea()); }
function assetBuffer(key) { return Buffer.from(sea.getRawAsset(key)); }
function assetText(key) { return assetBuffer(key).toString('utf8'); }
function assetKeys() { return sea.getAssetKeys(); }
// Payload files are embedded gzip-compressed as `payload/<rel>.gz`.
function payloadKeys() {
  return assetKeys().filter((k) => k.startsWith('payload/') && k.endsWith('.gz')).map((k) => k.slice(0, -3));
}
function assetPayload(logicalKey) {
  return zlib.gunzipSync(Buffer.from(sea.getRawAsset(logicalKey + '.gz')));
}
function assetPayloadText(logicalKey) { return assetPayload(logicalKey).toString('utf8'); }

/* ------------------------------------------------------------------ */
/* CLI flags                                                           */
/* ------------------------------------------------------------------ */
const argv = process.argv.slice(2);
let NO_OPEN = argv.includes('--no-open');
let PORT_ARG = 0;
let INSTALL_DIR_PREFILL = '';
let WIZARD_DEBUG_PORT = 0;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--port' && argv[i + 1]) { PORT_ARG = Number(argv[i + 1]) || 0; i++; }
  else if (argv[i] === '--install-dir' && argv[i + 1]) { INSTALL_DIR_PREFILL = String(argv[i + 1]); i++; }
  else if (argv[i] === '--wizard-debug-port' && argv[i + 1]) { WIZARD_DEBUG_PORT = Number(argv[i + 1]) || 0; i++; }
  else if (argv[i] === '--no-open') NO_OPEN = true;
}

const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const DATA_DIR = path.join(LOCAL_APP_DATA, 'agent-bridge', 'data');
const DEFAULT_INSTALL_DIR = path.join(LOCAL_APP_DATA, 'Programs', `agent-bridge-${EDITION}`);
const APP_VERSION_SAFE = String(APP_VERSION).replace(/[^0-9A-Za-z._-]/g, '');

/* ------------------------------------------------------------------ */
/* State + helpers                                                     */
/* ------------------------------------------------------------------ */
const state = {
  phase: 'idle',
  installing: false,
  done: false,
  error: null,
  percent: 0,
  stepIndex: -1,
  steps: [],
  installDir: null,
  result: null,
};
let lastActivity = Date.now();
function touch() { lastActivity = Date.now(); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function stepLabels() {
  return IS_CLI
    ? [
        '准备安装目录',
        '复制运行时 (bridge.exe)',
        '写入 Web 界面与图标',
        '安装参考插件到数据目录',
        '写入卸载程序与说明',
        IS_CLI ? '添加到用户 PATH（bridge 入口）' : '写入桌面应用与卸载程序',
        IS_CLI ? '创建快捷方式并注册卸载信息' : '创建快捷方式并注册卸载信息',
      ]
    : [
        '准备安装目录',
        '复制运行时 (bridge.exe)',
        '写入 Web 界面与图标',
        '安装参考插件到数据目录',
        '写入桌面应用（Electron 窗口）与卸载程序',
        '创建桌面 / 开始菜单快捷方式',
        '注册卸载信息',
      ];
}

function sanitizeInstallDir(input) {
  const raw = String(input || DEFAULT_INSTALL_DIR).trim().replace(/^"+|"+$/g, '');
  if (!raw) throw new Error('安装路径不能为空');
  if (!path.isAbsolute(raw)) throw new Error('安装路径必须是绝对路径（例如 C:\\Users\\you\\AppData\\Local\\Programs\\agent-bridge-' + EDITION + '）');
  const dir = path.resolve(raw);
  if (/^[A-Za-z]:\\?$/.test(dir)) throw new Error('不能安装到磁盘根目录');
  const low = dir.toLowerCase().replace(/\\+$/, '');
  const forbidden = [
    path.join(process.env.WINDIR || 'C:\\Windows').toLowerCase(),
    path.join(process.env.ProgramFiles || 'C:\\Program Files').toLowerCase(),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase(),
  ];
  if (forbidden.includes(low) || low === (process.env.USERPROFILE || '').toLowerCase()) {
    throw new Error('请选择一个子目录，而不是系统目录或用户主目录');
  }
  return dir;
}

const PWSH_EXE = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function runPowerShell(script, envExtra = {}) {
  const prelude = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ';
  const r = spawnSync(
    PWSH_EXE,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', prelude + script],
    { env: { ...process.env, ...envExtra }, encoding: 'utf8', windowsHide: true },
  );
  if (r.error) throw r.error;
  if (r.status !== 0) {
    const msg = String(r.stderr || r.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ');
    throw new Error('PowerShell 步骤失败: ' + (msg || 'exit ' + r.status));
  }
  return String(r.stdout || '').trim();
}

function addToUserPath(binDir) {
  const ps = [
    '$bin = $env:AB_BIN',
    "$p = [Environment]::GetEnvironmentVariable('Path', 'User')",
    "if ($null -eq $p) { $p = '' }",
    "$parts = @($p -split ';' | Where-Object { $_ -and $_.Trim() -ne '' })",
    "$norm = $bin.TrimEnd('\\')",
    "$exists = $false",
    "foreach ($x in $parts) { if ($x.TrimEnd('\\') -ieq $norm) { $exists = $true } }",
    "if (-not $exists) { $parts = @($parts) + $bin; [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User'); Write-Output 'ADDED' } else { Write-Output 'EXISTS' }",
  ].join('; ');
  return runPowerShell(ps, { AB_BIN: binDir });
}

function makeShortcut({ desktop = false, startMenu = false, linkName, target, args, workDir, icon, description }) {
  const ps = [
    '$ws = New-Object -ComObject WScript.Shell',
    '$dirs = @()',
    "if ($env:AB_DESKTOP -eq '1') { $dirs += [Environment]::GetFolderPath('Desktop') }",
    "if ($env:AB_START -eq '1') { $dirs += [Environment]::GetFolderPath('Programs') }",
    'foreach ($d in $dirs) { if ($d) {',
    '  $p = Join-Path $d $env:AB_LINK_NAME',
    '  $sc = $ws.CreateShortcut($p)',
    '  $sc.TargetPath = $env:AB_TARGET',
    '  $sc.Arguments = $env:AB_ARGS',
    '  $sc.WorkingDirectory = $env:AB_WORKDIR',
    "  if ($env:AB_ICON) { $sc.IconLocation = $env:AB_ICON }",
    '  $sc.Description = $env:AB_DESC',
    '  $sc.Save()',
    '} }',
  ].join('; ');
  runPowerShell(ps, {
    AB_DESKTOP: desktop ? '1' : '0',
    AB_START: startMenu ? '1' : '0',
    AB_LINK_NAME: linkName,
    AB_TARGET: target,
    AB_ARGS: args || '',
    AB_WORKDIR: workDir || '',
    AB_ICON: icon || '',
    AB_DESC: description || 'Agent Bridge',
  });
}

function registerUninstall({ installDir, iconPath, uninstallPs1, estimatedKb }) {
  const ps = [
    "$base = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    '$key = Join-Path $base $env:AB_REG_KEY',
    'New-Item -Path $key -Force | Out-Null',
    'Set-ItemProperty -Path $key -Name DisplayName -Value $env:AB_REG_NAME',
    'Set-ItemProperty -Path $key -Name DisplayVersion -Value $env:AB_REG_VER',
    "Set-ItemProperty -Path $key -Name Publisher -Value 'agent-bridge'",
    'Set-ItemProperty -Path $key -Name InstallLocation -Value $env:AB_DIR',
    'Set-ItemProperty -Path $key -Name DisplayIcon -Value ($env:AB_ICON + ",0")',
    "$u = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"' + $env:AB_PS1 + '\"'",
    'Set-ItemProperty -Path $key -Name UninstallString -Value $u',
    'Set-ItemProperty -Path $key -Name NoModify -Value 1 -Type DWord',
    'Set-ItemProperty -Path $key -Name NoRepair -Value 1 -Type DWord',
    'Set-ItemProperty -Path $key -Name EstimatedSize -Value ([int]$env:AB_KB) -Type DWord',
  ].join('; ');
  runPowerShell(ps, {
    AB_REG_KEY: REG_KEY,
    AB_REG_NAME: APP_NAME,
    AB_REG_VER: APP_VERSION_SAFE,
    AB_DIR: installDir,
    AB_ICON: iconPath,
    AB_PS1: uninstallPs1,
    AB_KB: String(estimatedKb || 0),
  });
}

function copyPayloadToInstall(payloadKeys, installDir) {
  let count = 0;
  for (const key of payloadKeys) {
    const rel = key.slice('payload/'.length);
    let dest = null;
    if (rel === 'bridge.exe') dest = path.join(installDir, 'bin', 'bridge.exe');
    else if (rel === 'package.json') dest = path.join(installDir, 'package.json');
    else if (rel.startsWith('web/')) dest = path.join(installDir, 'web', 'dist', ...rel.slice('web/'.length).split('/'));
    else if (rel.startsWith('bin/') || rel.startsWith('examples/')) dest = path.join(installDir, rel);
    else if (['icon.ico', 'README.txt', 'uninstall.cmd'].includes(rel)) dest = path.join(installDir, rel);
    else if (rel.startsWith('gui/')) { if (!IS_CLI) dest = path.join(installDir, 'gui', ...rel.slice('gui/'.length).split('/')); }
    else if (rel === 'uninstall.ps1') { if (!IS_CLI) dest = path.join(installDir, rel); }
    if (!dest) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, assetPayload(key));
    count++;
  }
  return count;
}

/* ------------------------------------------------------------------ */
/* Install                                                             */
/* ------------------------------------------------------------------ */
async function performInstall(opts) {
  const labels = stepLabels();
  state.phase = 'installing';
  state.installing = true;
  state.done = false;
  state.error = null;
  state.percent = 0;
  state.stepIndex = -1;
  state.steps = labels.map((label) => ({ label, state: 'pending', note: '' }));
  state.result = null;
  state.installDir = null;
  const warnings = [];
  let idx = -1;
  async function step(fn) {
    idx += 1;
    state.stepIndex = idx;
    state.steps[idx].state = 'active';
    state.percent = Math.round((idx / labels.length) * 100);
    touch();
    await sleep(60);
    try {
      const note = await fn();
      if (note) state.steps[idx].note = note;
      state.steps[idx].state = 'done';
      state.percent = Math.round(((idx + 1) / labels.length) * 100);
      state.steps[idx + 1] && (state.stepIndex = idx + 1);
      touch();
    } catch (e) {
      state.steps[idx].state = 'error';
      state.steps[idx].note = String((e && e.message) || e);
      throw e;
    }
  }

  try {
    if (!isSea()) throw new Error('installer payload unavailable (not running as packaged exe)');
    const installDir = sanitizeInstallDir(opts.installDir);
    state.installDir = installDir;
    const opt = {
      addToPath: opts.addToPath !== false,
      desktopShortcut: opts.desktopShortcut !== false,
      startMenuShortcut: opts.startMenuShortcut !== false,
      installExamples: opts.installExamples !== false,
      launchAfter: opts.launchAfter !== false,
    };
    const keysAll = payloadKeys();
    if (!keysAll.includes('payload/bridge.exe')) throw new Error('payload missing payload/bridge.exe');

    let filesWritten = 0;
    let pluginsCopied = 0;

    await step(() => {
      if (fs.existsSync(installDir) && !fs.statSync(installDir).isDirectory()) throw new Error('目标路径已存在且不是文件夹: ' + installDir);
      fs.mkdirSync(installDir, { recursive: true });
      fs.mkdirSync(path.join(installDir, 'bin'), { recursive: true });
      fs.mkdirSync(path.join(installDir, 'web'), { recursive: true });
      // write probe
      const probe = path.join(installDir, '.write-test');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return installDir;
    });

    await step(() => {
      // runtime + package.json (+ plugin SDK under bin/)
      const keys = keysAll.filter((k) => k === 'payload/bridge.exe' || k === 'payload/package.json' || k.startsWith('payload/bin/'));
      const n = copyPayloadToInstall(keys, installDir);
      filesWritten += n;
      return 'bridge.exe (' + (assetPayload('payload/bridge.exe').length / 1048576).toFixed(0) + ' MB) + package.json';
    });

    await step(() => {
      const keys = keysAll.filter((k) => k.startsWith('payload/web/') || k === 'payload/icon.ico' || k === 'payload/README.txt');
      const n = copyPayloadToInstall(keys, installDir);
      filesWritten += n;
      return n + ' 个文件';
    });

    await step(() => {
      if (!opt.installExamples) return '已跳过（未勾选）';
      const exKeys = keysAll.filter((k) => k.startsWith('payload/examples/plugins/'));
      const existingPlugins = new Set();
      for (const k of exKeys) {
        const rel = k.slice('payload/examples/plugins/'.length);
        const pluginId = rel.split('/')[0];
        if (fs.existsSync(path.join(DATA_DIR, 'plugins', pluginId))) existingPlugins.add(pluginId);
      }
      let copied = 0, skipped = 0;
      for (const k of exKeys) {
        const rel = k.slice('payload/examples/plugins/'.length);
        const pluginId = rel.split('/')[0];
        const dest = path.join(DATA_DIR, 'plugins', ...rel.split('/'));
        // Skip a plugin folder that already existed before this install (keeps user edits on upgrade).
        if (existingPlugins.has(pluginId)) { skipped++; continue; }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, assetPayload(k));
        copied++;
      }
      pluginsCopied = copied;
      return copied ? `${copied} 个文件 → ${path.join(DATA_DIR, 'plugins')}` : (skipped ? '已存在，保留现有插件' : '无参考插件');
    });

    await step(() => {
      if (IS_CLI) {
        const ps1 = assetPayloadText('payload/uninstall.ps1')
          .replace(/%%UNINSTALL_KEY%%/g, REG_KEY)
          .replace(/%%APP_NAME%%/g, APP_NAME);
        fs.writeFileSync(path.join(installDir, 'uninstall.ps1'), ps1, 'utf8');
        return 'uninstall.cmd + uninstall.ps1';
      }
      const guiKeys = keysAll.filter((k) => k.startsWith('payload/gui/'));
      const keys = keysAll.filter((k) => k === 'payload/uninstall.ps1' || k === 'payload/uninstall.cmd');
      const n = copyPayloadToInstall(guiKeys, installDir);
      for (const k of keys) {
        const rel = k.slice('payload/'.length);
        let data = assetPayload(k);
        if (rel === 'uninstall.ps1') {
          data = Buffer.from(data.toString('utf8').replace(/%%UNINSTALL_KEY%%/g, REG_KEY).replace(/%%APP_NAME%%/g, APP_NAME), 'utf8');
        }
        const dest = path.join(installDir, rel);
        fs.writeFileSync(dest, data);
      }
      // remove a legacy root-level launcher from earlier 1.0.0 installs
      const legacyExe = path.join(installDir, 'agent-bridge-gui.exe');
      if (fs.existsSync(legacyExe)) { try { fs.unlinkSync(legacyExe); } catch { /* ignore */ } }
      return `桌面应用 gui\\agent-bridge-gui.exe（${n} 个文件）+ uninstall.cmd + uninstall.ps1`;
    });

    if (IS_CLI) {
      await step(() => {
        if (!opt.addToPath) return '已跳过（未勾选）';
        try {
          const out = addToUserPath(path.join(installDir, 'bin'));
          return out === 'ADDED' ? '已添加到用户 PATH' : '已在用户 PATH 中';
        } catch (e) {
          warnings.push('写入用户 PATH 失败: ' + (e.message || e));
          return '失败（可手动把 ' + path.join(installDir, 'bin') + ' 加入 PATH）';
        }
      });
      await step(() => {
        const doneShortcuts = [];
        try {
          if (opt.startMenuShortcut) {
            makeShortcut({
              startMenu: true,
              linkName: 'Agent Bridge CLI.lnk',
              target: path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'cmd.exe'),
              args: '/k ""' + path.join(installDir, 'bin', 'bridge.exe') + '" --help"',
              workDir: installDir,
              icon: path.join(installDir, 'icon.ico'),
              description: 'Agent Bridge CLI',
            });
            doneShortcuts.push('开始菜单');
          }
        } catch (e) {
          warnings.push('创建快捷方式失败: ' + (e.message || e));
        }
        try {
          registerUninstall({
            installDir,
            iconPath: path.join(installDir, 'icon.ico'),
            uninstallPs1: path.join(installDir, 'uninstall.ps1'),
            estimatedKb: 90 * 1024,
          });
        } catch (e) {
          warnings.push('注册卸载信息失败: ' + (e.message || e));
        }
        return doneShortcuts.length || !warnings.length ? '完成' : '部分完成（见提示）';
      });
    } else {
      await step(() => {
        const created = [];
        try {
          if (opt.desktopShortcut || opt.startMenuShortcut) {
            makeShortcut({
              desktop: opt.desktopShortcut,
              startMenu: opt.startMenuShortcut,
              linkName: 'Agent Bridge.lnk',
              target: path.join(installDir, 'gui', 'agent-bridge-gui.exe'),
              args: '',
              workDir: installDir,
              icon: path.join(installDir, 'icon.ico'),
              description: 'Agent Bridge',
            });
            if (opt.desktopShortcut) created.push('桌面');
            if (opt.startMenuShortcut) created.push('开始菜单');
          }
        } catch (e) {
          warnings.push('创建快捷方式失败: ' + (e.message || e));
        }
        return created.length ? created.join(' / ') + ' 快捷方式' : '已跳过';
      });
      await step(() => {
        try {
          registerUninstall({
            installDir,
            iconPath: path.join(installDir, 'icon.ico'),
            uninstallPs1: path.join(installDir, 'uninstall.ps1'),
            estimatedKb: 330 * 1024,
          });
          return '已注册到 Windows 应用列表';
        } catch (e) {
          warnings.push('注册卸载信息失败: ' + (e.message || e));
          return '失败（见提示）';
        }
      });
    }

    // install-info.json (best effort)
    try {
      fs.writeFileSync(
        path.join(installDir, 'install-info.json'),
        JSON.stringify({ edition: EDITION, version: APP_VERSION_SAFE, installedAt: new Date().toISOString(), options: opt, dataDir: DATA_DIR }, null, 2),
        'utf8',
      );
    } catch { /* ignore */ }

    let launched = false;
    if (!IS_CLI && opt.launchAfter) {
      try {
        launchGui(installDir);
        launched = true;
      } catch (e) {
        warnings.push('启动 GUI 失败: ' + (e.message || e));
      }
    }

    state.result = {
      edition: EDITION,
      editionLabel: EDITION_LABEL,
      version: APP_VERSION_SAFE,
      installDir,
      dataDir: DATA_DIR,
      filesWritten,
      pluginsCopied,
      pathUpdated: IS_CLI ? !!opt.addToPath && !warnings.some((w) => w.includes('PATH')) : false,
      shortcuts: {
        desktop: !IS_CLI && (opt.desktopShortcut !== false),
        startMenu: opt.startMenuShortcut !== false,
      },
      launched,
      warnings,
      cliUsage: IS_CLI
        ? ['bridge', 'bridge help --all', 'bridge register --code me', 'bridge digest --agent me', 'bridge serve --port 4173']
        : [],
      guiLaunch: IS_CLI ? '' : path.join(installDir, 'gui', 'agent-bridge-gui.exe'),
    };
    state.done = true;
    state.installing = false;
    state.phase = 'done';
    state.percent = 100;
    state.stepIndex = labels.length - 1;
    touch();
  } catch (e) {
    state.error = String((e && e.message) || e);
    state.installing = false;
    state.phase = 'error';
    touch();
  }
}

function launchGui(installDir) {
  const exe = path.join(installDir, 'gui', 'agent-bridge-gui.exe');
  if (!fs.existsSync(exe)) throw new Error('launcher not found: ' + exe);
  const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

/* ------------------------------------------------------------------ */
/* HTTP server                                                         */
/* ------------------------------------------------------------------ */
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 65536) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { resolve({}); }
    });
    req.on('error', reject);
  });
}
function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
}

function buildConfig() {
  return {
    edition: EDITION,
    editionLabel: EDITION_LABEL,
    appName: APP_NAME,
    appVersion: APP_VERSION_SAFE,
    defaultInstallDir: DEFAULT_INSTALL_DIR,
    installDir: INSTALL_DIR_PREFILL || DEFAULT_INSTALL_DIR,
    dataDir: DATA_DIR,
    regKey: REG_KEY,
    isCli: IS_CLI,
  };
}

let wizardHtmlCache = null;
function wizardHtml() {
  if (wizardHtmlCache === null) wizardHtmlCache = assetText('installer/wizard.html');
  return wizardHtmlCache;
}

/* ------------------------------------------------------------------ */
/* Native wizard window (Electron) instead of a browser tab            */
/* The GUI installer embeds the Electron runtime (payload/gui/**). On   */
/* start it extracts that runtime into a temp folder and spawns the     */
/* desktop shell with BRIDGE_WIZARD_URL=<wizard URL>, so the wizard     */
/* page opens in its own desktop window; the installer HTTP API is      */
/* unchanged. Fallback: default browser.                                */
/* ------------------------------------------------------------------ */
let wizardTempDir = '';

function installerLog(msg) {
  try {
    const base = path.join(LOCAL_APP_DATA, 'agent-bridge');
    fs.mkdirSync(base, { recursive: true });
    fs.appendFileSync(path.join(base, 'installer.log'), `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch { /* ignore */ }
}

// Delete leftover wizard runtimes from installers that were closed abruptly.
function cleanupStaleWizardDirs() {
  try {
    const prefix = 'agent-bridge-setup-';
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!name.startsWith(prefix)) continue;
      const pid = Number(name.slice(prefix.length));
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) continue;
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (alive) continue;
      try { fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true, maxRetries: 2 }); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

let wizardCleanupBusy = false;
let wizardCleanupWaiters = [];

function cleanupWizardTemp(done) {
  if (done) wizardCleanupWaiters.push(done);
  if (wizardCleanupBusy) return; // another call is already retrying; callers wait for it
  const dir = wizardTempDir;
  wizardTempDir = '';
  if (!dir) {
    const waiting = wizardCleanupWaiters.splice(0);
    waiting.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
    return;
  }
  wizardCleanupBusy = true;
  let attempts = 0;
  let lastErr = '';
  const finish = (ok) => {
    installerLog(ok ? ('temp removed after ' + attempts + ' tries') : ('temp remove gave up: ' + dir + (lastErr ? ' — ' + lastErr : '')));
    wizardCleanupBusy = false;
    const waiting = wizardCleanupWaiters.splice(0);
    waiting.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  };
  const step = () => {
    attempts++;
    try {
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
      lastErr = '';
    } catch (e) {
      lastErr = String((e && e.message) || e);
      if (attempts === 1) installerLog('temp remove attempt 1 failed: ' + lastErr.replace(/\s+/g, ' ').slice(0, 200));
    }
    let remains = false;
    try { remains = fs.existsSync(dir); } catch { remains = false; }
    if (!remains) return finish(true);
    if (attempts >= 60) return finish(false);
    setTimeout(step, attempts < 10 ? 500 : 1000);
  };
  step();
}
// Last-resort best effort (normal paths call cleanupWizardTemp(cb) before exiting).
process.on('exit', () => {
  if (!wizardTempDir) return;
  try { fs.rmSync(wizardTempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

function tryOpenNativeWizard(url) {
  if (IS_CLI) return false; // CLI installer does not embed the Electron runtime
  const base = path.join(os.tmpdir(), 'agent-bridge-setup-' + process.pid);
  try {
    cleanupStaleWizardDirs();
    const keys = payloadKeys().filter((k) => k.startsWith('payload/gui/'));
    if (!keys.length) return false;
    fs.rmSync(base, { recursive: true, force: true });
    const t0 = Date.now();
    for (const k of keys) {
      const rel = k.slice('payload/gui/'.length);
      const dest = path.join(base, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, assetPayload(k));
    }
    const exe = path.join(base, 'agent-bridge-gui.exe');
    if (!fs.existsSync(exe)) throw new Error('wizard runtime missing');
    wizardTempDir = base;
    const args = [];
    if (WIZARD_DEBUG_PORT) args.push('--remote-debugging-port=' + WIZARD_DEBUG_PORT);
    const child = spawn(exe, args, {
      cwd: base,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: { ...process.env, BRIDGE_WIZARD_URL: url },
    });
    child.on('error', () => {});
    child.unref();
    console.log(`wizard window opened (native Electron, ${Date.now() - t0} ms)`);
    installerLog('native wizard opened in ' + (Date.now() - t0) + ' ms (temp ' + base + ')');
    return true;
  } catch (e) {
    console.log('native wizard unavailable, falling back to browser: ' + String((e && e.message) || e));
    installerLog('native wizard failed: ' + String((e && e.message) || e));
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    wizardTempDir = '';
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  touch();
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      const html = wizardHtml();
      const buf = Buffer.from(html, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
      res.end(buf);
      return;
    }
    if (req.method === 'GET' && p === '/api/config') return sendJson(res, 200, buildConfig());
    if (req.method === 'GET' && p === '/api/health') return sendJson(res, 200, { ok: true, app: 'agent-bridge-installer', edition: EDITION, version: APP_VERSION_SAFE, phase: state.phase });
    if (req.method === 'GET' && p === '/api/status') {
      return sendJson(res, 200, {
        phase: state.phase,
        installing: state.installing,
        done: state.done,
        error: state.error,
        percent: state.percent,
        stepIndex: state.stepIndex,
        steps: state.steps,
        installDir: state.installDir,
        result: state.result,
      });
    }
    if (req.method === 'POST' && p === '/api/install') {
      if (state.installing) return sendJson(res, 409, { ok: false, error: '安装正在进行中' });
      const body = await readBody(req);
      performInstall(body || {}); // async; wizard polls /api/status
      return sendJson(res, 202, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/launch') {
      if (IS_CLI || !state.result) return sendJson(res, 400, { ok: false, error: 'nothing to launch' });
      try {
        launchGui(state.result.installDir);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: String(e.message || e) });
      }
    }
    if (req.method === 'POST' && p === '/api/quit') {
      sendJson(res, 200, { ok: true });
      setTimeout(() => {
        try { server.close(); } catch { /* ignore */ }
        installerLog('quit requested');
        cleanupWizardTemp(() => process.exit(0));
      }, 120);
      return undefined;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (e) {
    try { sendJson(res, 500, { ok: false, error: String((e && e.message) || e) }); } catch { /* ignore */ }
  }
});

server.on('error', (err) => {
  // Port busy -> try ephemeral.
  if (err && err.code === 'EADDRINUSE' && PORT_ARG) {
    server.listen(0, '127.0.0.1');
    return;
  }
  console.error('installer server error:', err && err.message);
  process.exit(1);
});

server.on('listening', () => {
  const addr = server.address();
  const port = addr && typeof addr === 'object' ? addr.port : PORT_ARG;
  const url = `http://127.0.0.1:${port}/`;
  console.log(`agent-bridge installer (${EDITION_LABEL} ${APP_VERSION_SAFE}) wizard: ${url}`);
  let openedNative = false;
  if (!NO_OPEN || WIZARD_DEBUG_PORT) openedNative = tryOpenNativeWizard(url);
  if (!NO_OPEN && !openedNative) {
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    } catch { /* user can open the URL manually */ }
  }
});

// Auto-exit when abandoned (15 min without a request; 5 min after done + idle).
setInterval(() => {
  const idle = Date.now() - lastActivity;
  if (idle > 15 * 60 * 1000 || (state.done && idle > 3 * 60 * 1000)) {
    try { server.close(); } catch {}
    cleanupWizardTemp(() => process.exit(0));
  }
}, 15000).unref();

if (PORT_ARG) server.listen(PORT_ARG, '127.0.0.1');
else server.listen(0, '127.0.0.1');
