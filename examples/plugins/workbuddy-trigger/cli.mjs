#!/usr/bin/env node
/**
 * Management CLI for workbuddy-trigger.
 *
 * Usage (from repo root):
 *   node examples/plugins/workbuddy-trigger/cli.mjs bind workbuddy <sessionId> [--cwd <dir>]
 *   node examples/plugins/workbuddy-trigger/cli.mjs unbind workbuddy
 *   node examples/plugins/workbuddy-trigger/cli.mjs routes
 *   node examples/plugins/workbuddy-trigger/cli.mjs status
 *   node examples/plugins/workbuddy-trigger/cli.mjs start [--detach]
 *   node examples/plugins/workbuddy-trigger/cli.mjs stop
 *   node examples/plugins/workbuddy-trigger/cli.mjs install-hooks [--settings <file>] [--remove]
 *   node examples/plugins/workbuddy-trigger/cli.mjs install-startup [--remove]   (Windows 登录自启，不用 schtasks)
 *
 * Global options: --dir <bridgeDataDir> (default: ./data or BRIDGE_DIR), --port <port>
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  stateDirFor,
  loadConfig,
  saveConfig,
  readJsonSafe,
  findBridgeRoot,
  runnerAuthFilePath,
  inspectRunnerAuth,
} from './src/paths.mjs';

const HERE = import.meta.dirname;
const RUNNER_MJS = path.join(HERE, 'src', 'runner.mjs');
const HOOK_MJS = path.join(HERE, 'src', 'hook.mjs');

function parseArgv(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) { opt[k] = argv[i + 1]; i += 1; } else opt[k] = true;
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

function context(opt) {
  const dataDir = path.resolve(String(opt.dir || process.env.BRIDGE_DIR || path.join(process.cwd(), 'data')));
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  const port = Number(opt.port || cfg.port || 47831);
  return { dataDir, stateDir, cfg, port };
}

async function pingRunner(port, pathname = '/wake', method = 'POST') {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    signal: AbortSignal.timeout(1500),
  });
  return res.json();
}

function diskCfgRoutesFallback(ctx) {
  return readJsonSafe(path.join(ctx.stateDir, 'config.json'), {}).routes || {};
}
function diskCwdFallback(routes, agent) {
  return routes[agent] && routes[agent].cwd ? routes[agent].cwd : null;
}

async function cmdInstallPlugin(opt, ctx) {
  const pluginDir = path.join(ctx.dataDir, 'plugins', 'workbuddy-trigger');
  fs.mkdirSync(pluginDir, { recursive: true });
  for (const f of ['manifest.json', 'notify.cjs']) {
    fs.copyFileSync(path.join(HERE, f), path.join(pluginDir, f));
  }
  fs.cpSync(path.join(HERE, 'src'), path.join(pluginDir, 'src'), { recursive: true });
  const bridgeRoot = findBridgeRoot(HERE);
  const pluginsMod = await import(pathToFileURL(path.join(bridgeRoot, 'bin', 'plugins.mjs')).href);
  pluginsMod.setPluginEnabled(ctx.dataDir, 'workbuddy-trigger', true);
  console.log(`已安装并启用 notifier 插件到 ${pluginDir}（platforms: ["workbuddy"]）。`);
  console.log('注意：更新 examples 下的源码后需重新执行 install-plugin 同步到 data/plugins/。');
}

async function cmdBind(pos, opt, ctx) {
  const [agent, sessionArg] = pos;
  if (!agent || !/^[a-z0-9-]{2,24}$/.test(agent)) {
    throw new Error('用法：bind <agentCode> <sessionId> [--cwd <目录>]（agentCode 需为小写 2–24 位）');
  }
  const known = readJsonSafe(path.join(ctx.stateDir, 'known-sessions.json'), { sessions: {} });
  let sessionId = sessionArg;
  let cwd = opt.cwd || null;
  if (sessionArg === '--latest' || opt.latest) {
    const list = Object.values(known.sessions || {}).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    if (!list.length) throw new Error('known-sessions.json 里还没有记录到会话（确认 Hook 已安装并在目标会话里发过一句话后重试）');
    sessionId = list[0].sessionId;
    cwd = cwd || list[0].cwd || null;
  }
  if (!sessionId) throw new Error('缺少目标 sessionId（用已知 sessionId，或先装 Hook 再 bind --latest）');
  // WorkBuddy stores sessions per project cwd; prefer the cwd observed by the Hook for this sessionId.
  const knownEntry = (known.sessions || {})[sessionId];
  const effectiveCwd = cwd || (knownEntry && knownEntry.cwd) || diskCwdFallback(diskCfgRoutesFallback(ctx), agent);

  const diskCfg = readJsonSafe(path.join(ctx.stateDir, 'config.json'), {});
  if (!diskCfg.routes || typeof diskCfg.routes !== 'object') diskCfg.routes = {};
  const routeEntry = {
    platform: 'workbuddy',
    ...(diskCfg.routes[agent] || {}),
    sessionId,
    cwd: effectiveCwd || cwd || process.cwd(),
    enabled: true,
  };
  if (opt.model !== undefined) routeEntry.model = opt.model === 'follow' || opt.model === null ? null : String(opt.model);
  if (opt.tools !== undefined) routeEntry.allowedTools = String(opt.tools);
  if (opt.label !== undefined) routeEntry.label = String(opt.label);
  diskCfg.routes[agent] = routeEntry;
  saveConfig(ctx.stateDir, diskCfg);

  // Non-blocking sanity check: notifier only fires for agents registered with platform=workbuddy.
  try {
    const agentsDoc = readJsonSafe(path.join(ctx.dataDir, 'agents.json'), { agents: [] });
    const reg = (agentsDoc.agents || []).find((a) => a && a.code === agent);
    if (!reg) console.log(`提示：bridge 尚未注册身份「${agent}」，发信前请先 bridge register --code ${agent} --platform workbuddy。`);
    else if ((reg.platform || reg.runtime || '') !== 'workbuddy') {
      console.log(`⚠️ 注意：身份「${agent}」注册平台是「${reg.platform || reg.runtime}」而非 workbuddy，新邮件不会触发本插件（只能等轮询或改绑平台）。建议用 --platform workbuddy 重新注册或换身份。`);
    }
  } catch { /* best effort */ }
  try { await pingRunner(ctx.port, '/wake'); } catch { /* Runner may start later; unread stays in bridge */ }
  console.log(`已绑定：bridge「${agent}」 → 已有 session ${sessionId}（cwd: ${diskCfg.routes[agent].cwd}）。不会新建会话。`);
}

async function cmdUnbind(pos, ctx) {
  const agent = pos[0];
  if (!agent) throw new Error('用法：unbind <agentCode>');
  const diskCfg = readJsonSafe(path.join(ctx.stateDir, 'config.json'), { routes: {} });
  delete diskCfg.routes[agent];
  saveConfig(ctx.stateDir, diskCfg);
  console.log(`已解除 bridge「${agent}」的路由绑定。`);
}

function cmdRoutes(ctx) {
  console.log('routes（bridge 名字 → 固定 sessionId）:');
  console.log(JSON.stringify(ctx.cfg.routes, null, 2));
  const known = readJsonSafe(path.join(ctx.stateDir, 'known-sessions.json'), { sessions: {} });
  const list = Object.values(known.sessions || {}).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)).slice(0, 10);
  console.log('\n最近由 Hook 观察到的会话（可用于挑选绑定目标）：');
  for (const s of list) {
    console.log(`  ${s.sessionId}  cwd=${s.cwd || '-'}  boundAgent=${s.boundAgent || '-'}  lastSeen=${new Date(s.lastSeenAt || 0).toLocaleString()}`);
  }
}

async function cmdStatus(ctx) {
  try {
    const h = await pingRunner(ctx.port, '/health', 'GET');
    console.log('Runner 在线:', JSON.stringify(h));
  } catch {
    console.log('Runner 未在运行（可在收到邮件时由插件自动拉起，或执行 start --detach）');
  }
  const authSt = inspectRunnerAuth(runnerAuthFilePath(ctx.stateDir, loadConfig(ctx.stateDir)));
  console.log('独立登录凭证:', authSt.ok ? `可用（${authSt.path}）` : `不可用（${authSt.reason}）→ 请先运行 scripts/login-standalone.mjs --dir "${ctx.dataDir}"`);
  const ledger = readJsonSafe(path.join(ctx.stateDir, 'ledger.json'), { items: {} });
  const items = Object.values(ledger.items || {});
  const counts = {};
  for (const it of items) counts[it.status] = (counts[it.status] || 0) + 1;
  console.log('台账计数:', JSON.stringify(counts));
  for (const it of items.filter((x) => !['done', 'skipped', 'superseded'].includes(x.status)).slice(-10)) {
    console.log(`  [${it.status}] ${it.agent} conv=${it.conv} v${it.ver} from=${it.from} subject=${it.subject}${it.lastError ? ` err=${it.lastError}` : ''}`);
  }
}

async function cmdStart(opt, ctx) {
  if (opt.detach) {
    const child = spawn(process.execPath, [RUNNER_MJS, 'start', '--dir', ctx.dataDir, ...(opt.port ? ['--port', String(opt.port)] : [])], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, BRIDGE_DIR: ctx.dataDir },
    });
    child.unref();
    await new Promise((r) => setTimeout(r, 900));
    try {
      const h = await pingRunner(ctx.port, '/health', 'GET');
      if (h.pid !== child.pid) {
        console.log(`注意：端口上已有正在运行的 Runner（pid=${h.pid}），刚拉起的进程（pid=${child.pid}）已自动退出。如需换代码请先用 stop 停止旧进程。`);
        return;
      }
      console.log(`已在后台拉起 Runner（pid=${child.pid}）并确认在线，日志：<dataDir>/state/workbuddy-trigger/runner.log`);
    } catch {
      console.log(`已发起后台 Runner（pid=${child.pid}），但 1 秒内未响应 /health，请用 status 或查看 runner.log 确认。`);
    }
    return;
  }
  const child = spawn(process.execPath, [RUNNER_MJS, 'start', '--dir', ctx.dataDir, ...(opt.port ? ['--port', String(opt.port)] : [])], {
    stdio: 'inherit',
    windowsHide: false,
    env: { ...process.env, BRIDGE_DIR: ctx.dataDir },
  });
  child.on('exit', (code) => process.exit(code || 0));
}

async function cmdStop(ctx) {
  try {
    await pingRunner(ctx.port, '/shutdown');
    console.log('已发送优雅关停指令给 Runner（正在处理中的子任务会自然收尾后退出或下次对账恢复）。');
  } catch {
    const pidFile = path.join(ctx.stateDir, 'runner.pid');
    const pid = Number(fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8') : 0);
    if (pid) {
      try { process.kill(pid); console.log(`已向 Runner (pid=${pid}) 发送终止信号。`); } catch (e) { console.log(`终止失败：${e.message}`); }
    } else console.log('Runner 当前未在运行。');
  }
}

function mergeHooks(existingHooks, command, remove) {
  const hooks = { ...(existingHooks || {}) };
  const events = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Stop'];
  const isOurs = (entry) => JSON.stringify(entry).includes('workbuddy-trigger') && entry && JSON.stringify(entry).includes('hook.mjs');
  for (const ev of events) {
    let list = Array.isArray(hooks[ev]) ? hooks[ev].filter((g) => !(remove && isOurs(g))) : [];
    if (!remove) {
      list = list.filter((g) => !isOurs(g));
      const group = { hooks: [{ type: 'command', command, timeout: 10 }] };
      if (ev === 'PostToolUse') group.matcher = 'Bash|mcp__.*';
      list.push(group);
    }
    if (list.length) hooks[ev] = list; else delete hooks[ev];
  }
  void command;
  return hooks;
}

function cmdInstallHooks(opt) {
  const settingsPath = path.resolve(String(opt.settings || path.join(os.homedir(), '.workbuddy', 'settings.json')));
  const dir = opt.dir || process.env.BRIDGE_DIR || path.join(process.cwd(), 'data');
  const command = `node "${HOOK_MJS}" --dir "${path.resolve(String(dir))}"`;
  const settings = readJsonSafe(settingsPath, {});
  const next = { ...settings, hooks: mergeHooks(settings.hooks, command, Boolean(opt.remove)) };
  if (!Object.keys(next.hooks).length) delete next.hooks;

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  if (fs.existsSync(settingsPath)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(settingsPath, `${settingsPath}.bak-${ts}`);
    console.log(`已备份原配置到 ${settingsPath}.bak-${ts}`);
  }
  fs.writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  console.log(`${opt.remove ? '已移除' : '已安装'} Hook 到 ${settingsPath}（不会覆盖其他配置项）。重启或新开会话后生效。`);
}

function cmdInstallStartup(opt, ctx) {
  if (process.platform !== 'win32') throw new Error('install-startup 目前只支持 Windows');
  const startupDir = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const vbsPath = path.join(startupDir, 'bridge-workbuddy-trigger.vbs');
  if (opt.remove) {
    fs.rmSync(vbsPath, { force: true });
    console.log(`已删除登录自启脚本 ${vbsPath}（当前正在运行的 Runner 可用 stop 停止）。`);
    return;
  }
  fs.mkdirSync(startupDir, { recursive: true });
  const inner = `"${process.execPath}" "${RUNNER_MJS}" start --dir "${ctx.dataDir}"`;
  const vbs = [
    "' bridge-workbuddy-trigger hidden autostart (user logon, outside WorkBuddy GUI process tree)",
    `CreateObject("WScript.Shell").Run "${inner.replace(/"/g, '""')}", 0, False`,
    '',
  ].join('\r\n');
  fs.writeFileSync(vbsPath, vbs, 'utf8');
  console.log(`已写入 Windows 登录自启脚本：${vbsPath}`);
  console.log('它在你下次登录 Windows 时以隐藏窗口启动 Runner（完全独立于 WorkBuddy 桌面端进程树，不用 schtasks）。');
}

export async function mainCli(argv = process.argv.slice(2)) {
  const { pos, opt } = parseArgv(argv);
  const cmd = pos.shift() || 'help';
  const ctx = context(opt);

  switch (cmd) {
    case 'install-plugin': return cmdInstallPlugin(opt, ctx);
    case 'bind': return cmdBind(pos, opt, ctx);
    case 'unbind': return cmdUnbind(pos, ctx);
    case 'routes': return cmdRoutes(ctx);
    case 'status': return cmdStatus(ctx);
    case 'start': return cmdStart(opt, ctx);
    case 'stop': return cmdStop(ctx);
    case 'install-hooks': return cmdInstallHooks(opt);
    case 'install-startup': return cmdInstallStartup(opt, ctx);
    default:
      console.log('workbuddy-trigger 管理工具\n');
      console.log('命令：install-plugin | bind <agent> <sessionId> | bind <agent> --latest | unbind <agent> | routes | status | start [--detach] | stop');
      console.log('      install-hooks [--remove] | install-startup [--remove]');
      console.log('通用参数：--dir <bridgeData目录>  --port <端口>');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  mainCli().catch((e) => { console.error(e.message || e); process.exit(1); });
}

export { findBridgeRoot };
