#!/usr/bin/env node
/**
 * Management CLI for workbuddy-trigger.
 * Usable either standalone (`node .../cli.mjs <cmd>`) or embedded into main bridge CLI
 * (`bridge trigger <cmd>` via `mainCli(argv, { dataDir, io, json })`).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  stateDirFor,
  loadConfig,
  saveConfig,
  readJsonSafe,
  atomicWriteJson,
  ledgerFile,
  configFile,
  findBridgeRoot,
  runnerAuthFilePath,
  inspectRunnerAuth,
  setRouteLabel,
} from './src/paths.mjs';
import { buildTriggerStatus, PHASE_LABELS, STATUS_LABELS } from './src/status.mjs';

const META_URL = (typeof import.meta !== 'undefined' && import.meta && import.meta.url) || '';
const HERE = (typeof import.meta !== 'undefined' && import.meta && import.meta.dirname) || null;

function parseArgv(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = (argv[i + 1] && !argv[i + 1].startsWith('--')) ? argv[++i] : true;
      if (opt[k] === undefined) opt[k] = v;
      else if (Array.isArray(opt[k])) opt[k].push(v);
      else opt[k] = [opt[k], v];
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

function context(opt, defaultDataDir) {
  const dataDir = path.resolve(String(opt.dir || defaultDataDir || process.env.BRIDGE_DIR || path.join(process.cwd(), 'data')));
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  const port = Number(opt.port || cfg.port || 47831);
  return { dataDir, stateDir, cfg, port };
}

function isSeaBinary() {
  return /^bridge(\.exe)?$/i.test(path.basename(process.execPath || ''));
}

/** Node executable for spawning external .mjs scripts (process.execPath under plain node, PATH node under SEA). */
export function resolveNodeExe() {
  if (!isSeaBinary()) return process.execPath;
  return process.env.BRIDGE_NODE_EXE || process.env.NODE_EXE || 'node';
}

function candidatePluginDirs(ctx) {
  const bridgeRoot = (ctx.dataDir ? findBridgeRoot(HERE || ctx.dataDir) : null) || (HERE ? findBridgeRoot(HERE) : null);
  const installRoot = isSeaBinary() ? path.resolve(path.dirname(process.execPath), '..') : (bridgeRoot || '');
  return [
    ...(HERE ? [HERE] : []),
    path.join(ctx.dataDir, 'plugins', 'workbuddy-trigger'),
    ...(installRoot ? [path.join(installRoot, 'examples', 'plugins', 'workbuddy-trigger')] : []),
  ].filter(Boolean);
}

function resolvePluginFile(ctx, rel) {
  for (const d of candidatePluginDirs(ctx)) {
    const p = path.join(d, ...rel.split('/'));
    if (fs.existsSync(p)) return p;
  }
  return HERE ? path.join(HERE, ...rel.split('/')) : path.join(ctx.dataDir, 'plugins', 'workbuddy-trigger', ...rel.split('/'));
}

async function pingRunner(port, pathname = '/wake', method = 'POST') {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    signal: AbortSignal.timeout(1500),
  });
  return res.json();
}

function diskCfgRoutesFallback(ctx) {
  return readJsonSafe(configFile(ctx.stateDir), {}).routes || {};
}
function diskCwdFallback(routes, agent) {
  return routes[agent] && routes[agent].cwd ? routes[agent].cwd : null;
}

async function cmdInstallPlugin(opt, ctx) {
  const pluginDir = path.join(ctx.dataDir, 'plugins', 'workbuddy-trigger');
  const srcDir = resolvePluginFile(ctx, 'src').replace(/[/\\]src$/, '');
  fs.mkdirSync(pluginDir, { recursive: true });
  for (const f of ['manifest.json', 'notify.cjs', 'cli.mjs']) {
    const src = fs.existsSync(path.join(srcDir, f)) ? path.join(srcDir, f) : (HERE ? path.join(HERE, f) : src);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(pluginDir, f));
  }
  fs.cpSync(path.join(srcDir, 'src'), path.join(pluginDir, 'src'), { recursive: true });
  const scriptsDir = path.join(srcDir, 'scripts');
  if (fs.existsSync(scriptsDir)) fs.cpSync(scriptsDir, path.join(pluginDir, 'scripts'), { recursive: true });

  const bridgeRoot = findBridgeRoot(ctx.dataDir) || (HERE ? findBridgeRoot(HERE) : null);
  if (bridgeRoot && fs.existsSync(path.join(bridgeRoot, 'bin', 'plugins.mjs'))) {
    const pluginsMod = await import(pathToFileURL(path.join(bridgeRoot, 'bin', 'plugins.mjs')).href);
    pluginsMod.setPluginEnabled(ctx.dataDir, 'workbuddy-trigger', true);
  }
  return {
    data: { ok: true, pluginDir },
    text: `已安装并启用 notifier 插件到 ${pluginDir}（platforms: ["workbuddy"]）。`,
  };
}

async function cmdBind(pos, opt, ctx) {
  const [agent, sessionArg] = pos;
  if (!agent || !/^[a-z0-9-]{2,24}$/.test(agent)) {
    throw new Error('用法：bind <agentCode> <sessionId> [--cwd <目录>] [--model <id|follow>] [--tools <工具>] [--label <名>]');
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
  if (!sessionId || typeof sessionId !== 'string') throw new Error('缺少目标 sessionId（用已知 sessionId，或先装 Hook 再 bind --latest）');
  const knownEntry = (known.sessions || {})[sessionId];
  const effectiveCwd = cwd || (knownEntry && knownEntry.cwd) || diskCwdFallback(diskCfgRoutesFallback(ctx), agent);

  const diskCfg = readJsonSafe(configFile(ctx.stateDir), {});
  if (!diskCfg.routes || typeof diskCfg.routes !== 'object') diskCfg.routes = {};
  const routeEntry = {
    platform: 'workbuddy',
    ...(diskCfg.routes[agent] || {}),
    sessionId,
    cwd: effectiveCwd || cwd || process.cwd(),
    enabled: true,
  };
  if (opt.model !== undefined) routeEntry.model = opt.model === 'follow' || opt.model === 'null' || opt.model === null ? null : String(opt.model);
  if (opt.tools !== undefined) routeEntry.allowedTools = String(opt.tools);
  if (opt.label !== undefined) routeEntry.label = String(opt.label);
  if (opt['permission-mode'] !== undefined) routeEntry.permissionMode = String(opt['permission-mode']);
  if (opt.platform !== undefined) routeEntry.platform = String(opt.platform);
  if (opt['no-headless']) routeEntry.headless = false;
  else if (opt.headless !== undefined) {
    const hv = String(opt.headless);
    if (hv !== 'true' && hv !== 'false') throw new Error('--headless 只接受 true 或 false（也可用 --no-headless 关闭）');
    routeEntry.headless = hv === 'true';
  }
  if (opt['trigger-mode'] !== undefined) {
    const tm = String(opt['trigger-mode']);
    if (tm !== 'signal' && tm !== 'json') throw new Error('--trigger-mode 只接受 signal 或 json');
    routeEntry.triggerMode = tm;
  }
  diskCfg.routes[agent] = routeEntry;
  saveConfig(ctx.stateDir, diskCfg);

  const notes = [];
  try {
    const agentsDoc = readJsonSafe(path.join(ctx.dataDir, 'agents.json'), { agents: [] });
    const reg = (agentsDoc.agents || []).find((a) => a && a.code === agent);
    if (!reg) notes.push(`提示：bridge 尚未注册身份「${agent}」，发信前请先 bridge register --code ${agent} --platform workbuddy。`);
    else if ((reg.platform || reg.runtime || '') !== 'workbuddy') {
      notes.push(`注意：身份「${agent}」注册平台是「${reg.platform || reg.runtime}」而非 workbuddy，新邮件不会触发本插件（只能等轮询）。`);
    }
  } catch { /* best effort */ }
  try { await pingRunner(ctx.port, '/wake'); } catch { /* Runner may start later */ }
  const lines = [`已绑定：bridge「${agent}」 → 已有 session ${sessionId}（cwd: ${routeEntry.cwd}）。不会新建会话。`, ...notes];
  return { data: { ok: true, agent, route: routeEntry, notes }, text: lines.join('\n') };
}

async function cmdUnbind(pos, ctx) {
  const agent = pos[0];
  if (!agent) throw new Error('用法：unbind <agentCode>');
  const diskCfg = readJsonSafe(configFile(ctx.stateDir), { routes: {} });
  delete diskCfg.routes[agent];
  saveConfig(ctx.stateDir, diskCfg);
  return { data: { ok: true, agent }, text: `已解除 bridge「${agent}」的路由绑定。` };
}

function cmdLabel(ctx, args, opt) {
  const agent = args[0];
  if (!agent) throw new Error('用法：bridge trigger label <agent> <名称>（清空加 --clear）');
  const label = opt.clear ? '' : args.slice(1).join(' ');
  const r = setRouteLabel(ctx.dataDir, agent, label);
  return { data: r, text: `已${label ? '命名' : '清除命名'}：${agent} -> ${r.label}` };
}

function cmdRoutes(ctx) {
  const lines = ['routes（bridge 名字 → 固定 sessionId）:', JSON.stringify(ctx.cfg.routes, null, 2)];
  const known = readJsonSafe(path.join(ctx.stateDir, 'known-sessions.json'), { sessions: {} });
  const list = Object.values(known.sessions || {}).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)).slice(0, 10);
  lines.push('\n最近由 Hook 观察到的会话（可用于挑选绑定目标）：');
  for (const s of list) {
    lines.push(`  ${s.sessionId}  cwd=${s.cwd || '-'}  boundAgent=${s.boundAgent || '-'}  lastSeen=${new Date(s.lastSeenAt || 0).toLocaleString()}`);
  }
  return { data: { routes: ctx.cfg.routes, known: list }, text: lines.join('\n') };
}

export function formatTriggerStatusText(st, { full = false } = {}) {
  const lines = [];
  lines.push(`Runner 状态: ${st.runner.online ? `在线 (pid=${st.runner.pid}, 端口=${st.runner.port}, 正在跑的会话=${st.runner.activeSessions.length})` : '未运行 / 离线'}`);
  lines.push(`独立登录凭证: ${st.auth.ok ? '可用' : `不可用（${st.auth.reason || st.auth.code}）→ 运行 bridge trigger login`}`);
  const c = st.counts || {};
  lines.push(`投递计数: 排队中=${c.pending || 0} 处理中=${c.running || 0} 已回信=${c.done || 0} 失败=${c.failed || 0} 已跳过=${c.skipped || 0}`);
  lines.push('');
  lines.push('角色与会话状态（看会话是否被后台激活）：');
  if (!st.routes.length) lines.push('  （尚未配置任何路由）');
  for (const r of st.routes) {
    const sid = r.sessionId ? (full ? r.sessionId : r.sessionId.slice(0, 8) + '…') : '-';
    lines.push(`  [${PHASE_LABELS[r.phase] || r.phaseLabel}] ${r.label} (${r.agent}) -> 会话 ${sid} | 无头: ${r.headless !== false ? '开' : '关'} | 模型: ${r.modelLabel} | 待处理=${r.pendingCount} 失败=${r.failedCount}`);
  }
  lines.push('');
  lines.push('最近投递记录（最多 12 条）：');
  const shown = st.items.slice(0, 12);
  if (!shown.length) lines.push('  （暂无投递记录）');
  for (const it of shown) {
    const t = it.updatedAt ? new Date(it.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '-';
    const dur = it.durationMs != null ? ` ${(it.durationMs / 1000).toFixed(1)}s` : '';
    const convLabel = full ? it.conv : it.conv.slice(-4);
    const extra = it.status === 'skipped' ? ` 原因=${it.skipReason || '-'}` : it.replyConv ? ` 回信=${full ? it.replyConv : it.replyConv.slice(-4)}` : '';
    lines.push(`  [${it.statusLabel || STATUS_LABELS[it.status] || it.status}] ${t}${dur} ${it.agent} ${convLabel} ${it.kind} "${it.subject}"${it.model ? ` 模型=${it.model}` : ''}${extra}`);
    if (it.lastError) lines.push(`      错误: ${it.lastError.slice(0, 240)}`);
  }
  lines.push(`提示：bridge show <上面4位短id> 读原文/回信；bridge trigger retry --all-failed 重试失败项`);
  lines.push(`（快照时间 ${new Date(st.generatedAt).toLocaleTimeString('zh-CN', { hour12: false })}）`);
  return lines.join('\n');
}

async function cmdStatus(ctx, opt = {}) {
  const st = await buildTriggerStatus(ctx.dataDir);
  return { data: st, text: formatTriggerStatusText(st, { full: Boolean(opt.full) }) };
}

async function cmdWatch(opt, ctx, writeRaw) {
  const intervalMs = Math.max(500, Number(opt.interval || opt['interval-ms'] || 2000) || 2000);
  if (opt.once) {
    const st = await buildTriggerStatus(ctx.dataDir);
    return { data: st, text: formatTriggerStatusText(st) };
  }
  let stopped = false;
  const render = async () => {
    try {
      const st = await buildTriggerStatus(ctx.dataDir);
      const body = formatTriggerStatusText(st);
      writeRaw(`\x1b[2J\x1b[H${body}\n（每 ${(intervalMs / 1000).toFixed(1)}s 自动刷新，Ctrl+C 退出）\n`);
    } catch (e) {
      writeRaw(`刷新失败: ${e.message || e}\n`);
    }
  };
  await render();
  const timer = setInterval(() => { if (!stopped) void render(); }, intervalMs);
  const onExit = () => { stopped = true; clearInterval(timer); };
  process.once('SIGINT', onExit);
  process.once('SIGTERM', onExit);
  // Keep process alive until signal
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  return { data: { ok: true, stopped: true }, text: '已退出 watch。' };
}

function resolveRunnerScript(ctx) {
  return resolvePluginFile(ctx, 'src/runner.mjs');
}

async function cmdStart(opt, ctx) {
  const runnerScript = resolveRunnerScript(ctx);
  if (!fs.existsSync(runnerScript)) throw new Error(`找不到 Runner 脚本：${runnerScript}（请先运行 install-plugin）`);
  const nodeExe = resolveNodeExe();
  const args = [runnerScript, 'start', '--dir', ctx.dataDir, ...(opt.port ? ['--port', String(opt.port)] : [])];
  if (opt.detach) {
    const child = spawn(nodeExe, args, {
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
        return { data: { ok: false, existingPid: h.pid }, text: `注意：端口上已有正在运行的 Runner（pid=${h.pid}），刚拉起的进程（pid=${child.pid}）已自动退出。如需换代码请先 stop。` };
      }
      return { data: { ok: true, pid: child.pid }, text: `已在后台拉起 Runner（pid=${child.pid}）并确认在线，日志：<dataDir>/state/workbuddy-trigger/runner.log` };
    } catch {
      return { data: { ok: false, pid: child.pid }, text: `已发起后台 Runner（pid=${child.pid}），但 1 秒内未响应 /health，请用 status 或查看 runner.log 确认。` };
    }
  }
  const child = spawn(nodeExe, args, {
    stdio: 'inherit',
    windowsHide: false,
    env: { ...process.env, BRIDGE_DIR: ctx.dataDir },
  });
  return new Promise((resolve) => {
    child.on('exit', (code) => resolve({ data: { ok: code === 0, code }, text: null }));
  });
}

async function cmdStop(ctx) {
  try {
    await pingRunner(ctx.port, '/shutdown');
    return { data: { ok: true }, text: '已发送优雅关停指令给 Runner（正在处理中的子任务会自然收尾后退出或下次对账恢复）。' };
  } catch {
    const pidFile = path.join(ctx.stateDir, 'runner.pid');
    const pid = Number(fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8') : 0);
    if (pid) {
      try { process.kill(pid); return { data: { ok: true, pid }, text: `已向 Runner (pid=${pid}) 发送终止信号。` }; }
      catch (e) { return { data: { ok: false }, text: `终止失败：${e.message}` }; }
    }
    return { data: { ok: true, offline: true }, text: 'Runner 当前未在运行。' };
  }
}

async function cmdRetry(pos, opt, ctx) {
  const lfile = ledgerFile(ctx.stateDir);
  const ledger = readJsonSafe(lfile, { items: {} });
  if (!ledger.items || typeof ledger.items !== 'object') ledger.items = {};
  const failed = Object.values(ledger.items).filter((it) => it && it.status === 'failed');
  const all = Boolean(opt['all-failed'] || opt.all);
  let matched = [];
  if (all) matched = failed;
  else {
    const targets = pos.map((s) => String(s).trim()).filter(Boolean);
    matched = failed.filter((it) => targets.some((t) => it.conv === t || it.conv.endsWith(t) || it.key === t || (t.length === 4 && it.conv.endsWith(t))));
  }
  if (!matched.length) throw new Error('没有找到匹配的 failed 邮件（可加 --all-failed 重试全部失败项，或传 <conv/4位短id>）');
  const retried = [];
  for (const it of matched) {
    it.status = 'pending';
    it.attempts = 0;
    it.nextRetryAt = 0;
    it.updatedAt = Date.now();
    delete it.lastError;
    retried.push(it.conv);
  }
  atomicWriteJson(lfile, ledger);
  let pinged = false;
  try { await pingRunner(ctx.port, '/wake'); pinged = true; } catch { /* offline ok */ }
  return {
    data: { ok: true, retried, wakeSent: pinged },
    text: `已将 ${retried.length} 封失败邮件重置为 pending（${retried.map((c) => c.slice(-4)).join(', ')}）${pinged ? '，已通知在线 Runner 立即处理' : '（Runner 当前未在线，启动后会自动处理）'}。`,
  };
}

const CONFIG_KEYS = new Set([
  'triggerMode', 'headless', 'liveStream', 'model', 'allowedKinds', 'allowedFrom', 'allowedTools', 'permissionMode', 'port',
  'pollIntervalMs', 'taskTimeoutMs', 'maxAttempts', 'retryBaseMs', 'staleBusyMs', 'maxParallelSessions',
  'maxTurns', 'requireSessionModel', 'autoStart', 'authFilePath', 'cliScript', 'cliCommand', 'cliExtraArgs',
]);

function coerceConfigValue(key, raw) {
  if (raw === true) throw new Error(`--set 需要形如 key=value（当前键：${key}）`);
  const s = String(raw);
  if (key === 'model') return s === 'null' || s === 'follow' || s === '' ? null : s;
  if (key === 'triggerMode') {
    if (s !== 'signal' && s !== 'json') throw new Error('triggerMode 只接受 signal（极简信号自读回信）或 json（旧版外层代发 JSON）');
    return s;
  }
  if (key === 'allowedKinds' || key === 'allowedFrom') {
    if (s.trim().startsWith('[')) return JSON.parse(s);
    return s.split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (['port', 'pollIntervalMs', 'taskTimeoutMs', 'maxAttempts', 'retryBaseMs', 'staleBusyMs', 'maxParallelSessions', 'maxTurns'].includes(key)) {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error(`配置项 ${key} 需要数字，收到：${s}`);
    return n;
  }
  if (key === 'requireSessionModel' || key === 'autoStart' || key === 'headless' || key === 'liveStream') {
    if (s === 'true' || s === '1') return true;
    if (s === 'false' || s === '0') return false;
    throw new Error(`布尔配置项 ${key} 只接受 true/false`);
  }
  if (key === 'cliExtraArgs' || key === 'cliCommand') return s.trim().startsWith('[') ? JSON.parse(s) : (s ? s.split(',') : []);
  return s;
}

function cmdConfig(pos, opt, ctx) {
  const setArg = opt.set !== undefined ? (Array.isArray(opt.set) ? opt.set : [opt.set]) : pos.map((p) => p);
  const disk = readJsonSafe(configFile(ctx.stateDir), {});
  if (!setArg.length) {
    const merged = loadConfig(ctx.stateDir);
    return { data: merged, text: JSON.stringify(merged, null, 2) };
  }
  const changed = {};
  for (const kv of setArg) {
    const idx = String(kv).indexOf('=');
    if (idx <= 0) throw new Error(`无效的配置项 "${kv}"，应为 key=value`);
    const k = String(kv).slice(0, idx).trim();
    const v = String(kv).slice(idx + 1);
    if (!CONFIG_KEYS.has(k)) throw new Error(`不支持通过 config 修改键「${k}」（可改键：${[...CONFIG_KEYS].join(', ')}；路由请用 bind/unbind）`);
    const val = coerceConfigValue(k, v);
    disk[k] = val;
    changed[k] = val;
  }
  saveConfig(ctx.stateDir, disk);
  const keys = Object.keys(changed);
  return { data: { ok: true, changed }, text: `已更新配置：${keys.map((k) => `${k}=${JSON.stringify(changed[k])}`).join('，')}（Runner 下一轮自动生效）` };
}

function cmdLogin(opt, ctx) {
  const script = resolvePluginFile(ctx, 'scripts/login-standalone.mjs');
  if (!fs.existsSync(script)) throw new Error(`找不到登录脚本：${script}`);
  const args = [script, '--dir', ctx.dataDir];
  if (opt.method) args.push('--method', String(opt.method));
  if (opt.check) args.push('--check');
  if (opt.timeoutSec) args.push('--timeout-sec', String(opt.timeoutSec));
  const r = spawnSync(resolveNodeExe(), args, { stdio: 'inherit', windowsHide: false });
  const code = r.status ?? 1;
  if (opt.check) return { data: { ok: code === 0 }, text: code === 0 ? '独立登录凭证可用。' : '独立登录凭证不可用，请运行不带 --check 的 login。' };
  if (code !== 0) throw new Error(`独立登录未完成（退出码 ${code}）`);
  return { data: { ok: true }, text: null }; // child already printed detailed success output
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

function cmdInstallHooks(opt, ctx) {
  const settingsPath = path.resolve(String(opt.settings || path.join(os.homedir(), '.workbuddy', 'settings.json')));
  const dir = opt.dir || (ctx && ctx.dataDir) || process.env.BRIDGE_DIR || path.join(process.cwd(), 'data');
  const hookPath = ctx ? resolvePluginFile(ctx, 'src/hook.mjs') : (HERE ? path.join(HERE, 'src', 'hook.mjs') : path.join(path.resolve(String(dir)), 'plugins', 'workbuddy-trigger', 'src', 'hook.mjs'));
  const command = `node "${hookPath}" --dir "${path.resolve(String(dir))}"`;
  const settings = readJsonSafe(settingsPath, {});
  const next = { ...settings, hooks: mergeHooks(settings.hooks, command, Boolean(opt.remove)) };
  if (!Object.keys(next.hooks).length) delete next.hooks;

  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  if (fs.existsSync(settingsPath)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(settingsPath, `${settingsPath}.bak-${ts}`);
  }
  fs.writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { data: { ok: true, settingsPath }, text: `${opt.remove ? '已移除' : '已安装'} Hook 到 ${settingsPath}（已备份原配置，不覆盖其他配置项）。重启或新开会话后生效。` };
}

function cmdInstallStartup(opt, ctx) {
  if (process.platform !== 'win32') throw new Error('install-startup 目前只支持 Windows');
  const startupDir = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  const vbsPath = path.join(startupDir, 'bridge-workbuddy-trigger.vbs');
  if (opt.remove) {
    fs.rmSync(vbsPath, { force: true });
    return { data: { ok: true, vbsPath }, text: `已删除登录自启脚本 ${vbsPath}（当前正在运行的 Runner 可用 stop 停止）。` };
  }
  fs.mkdirSync(startupDir, { recursive: true });
  const inner = `"${resolveNodeExe()}" "${resolveRunnerScript(ctx)}" start --dir "${ctx.dataDir}"`;
  const vbs = [
    "' bridge-workbuddy-trigger hidden autostart (user logon, outside WorkBuddy GUI process tree)",
    `CreateObject("WScript.Shell").Run "${inner.replace(/"/g, '""')}", 0, False`,
    '',
  ].join('\r\n');
  fs.writeFileSync(vbsPath, vbs, 'utf8');
  return { data: { ok: true, vbsPath }, text: `已写入 Windows 登录自启脚本：${vbsPath}\n它在你下次登录 Windows 时以隐藏窗口启动 Runner（独立于 WorkBuddy 桌面端进程树，不用 schtasks）。` };
}

const HELP_TEXT = [
  'workbuddy-trigger 管理工具（也可通过 bridge trigger <命令> 调用）',
  '',
  '命令：',
  '  status [--json] [--full]          角色会话激活状态与投递进度',
  '  watch [--interval 2000] [--once]  终端实时刷新状态面板',
  '  bind <agent> <sessionId> [--model <id|follow>] [--tools ...] [--label ...]  绑定角色到已有会话',
  '  label <agent> <名称> [--clear]                 给绑定角色起别名/重命名（GUI 同步显示）',
  '  unbind <agent> | routes           解绑 / 查看路由',
  '  retry [conv或短id...] [--all-failed]  把失败的邮件重置为 pending 重新处理',
  '  config [--set key=value]...       查看或修改配置（如 allowedKinds=task,question,info）',
  '  login [--method internal] [--check]  做一次 Runner 独立浏览器授权登录 / 仅检查凭证',
  '  start [--detach] | stop           启停后台 Runner',
  '  install-plugin | install-hooks [--remove] | install-startup [--remove]',
].join('\n');

/**
 * Shared CLI entry.
 * @param {string[]} argv subcommand args (without the leading "trigger")
 * @param {{ dataDir?: string, io?: { stdout(s:string):any, stderr?(s:string):any }, json?: boolean, writeRaw?:(s:string)=>any }} [deps]
 */
export async function mainCli(argv = process.argv.slice(2), deps = {}) {
  const { pos, opt } = parseArgv(argv);
  const cmd = pos.shift() || 'help';
  if (deps.dataDir && !opt.dir) opt.dir = deps.dataDir;
  const ctx = context(opt, deps.dataDir);
  const json = Boolean(deps.json || opt.json);
  const writeOut = (s) => { if (deps.io) deps.io.stdout(s); else process.stdout.write(s); };
  const writeRaw = deps.writeRaw || ((s) => process.stdout.write(s));

  let result;
  switch (cmd) {
    case 'install-plugin': result = await cmdInstallPlugin(opt, ctx); break;
    case 'bind': result = await cmdBind(pos, opt, ctx); break;
    case 'unbind': result = await cmdUnbind(pos, ctx); break;
    case 'label': result = cmdLabel(ctx, pos, opt); break;
    case 'routes': result = cmdRoutes(ctx); break;
    case 'status': result = await cmdStatus(ctx, opt); break;
    case 'watch': result = await cmdWatch(opt, ctx, writeRaw); break;
    case 'retry': result = await cmdRetry(pos, opt, ctx); break;
    case 'config': result = cmdConfig(pos, opt, ctx); break;
    case 'login': result = cmdLogin(opt, ctx); break;
    case 'start': result = await cmdStart(opt, ctx); break;
    case 'stop': result = await cmdStop(ctx); break;
    case 'install-hooks': result = cmdInstallHooks(opt, ctx); break;
    case 'install-startup': result = await cmdInstallStartup(opt, ctx); break;
    default: result = { data: { ok: true, help: true }, text: HELP_TEXT };
  }

  if (result && result.text !== null && result.text !== undefined) {
    writeOut(json ? `${JSON.stringify(result.data, null, 2)}\n` : `${result.text}\n`);
  } else if (result && json && result.text === null) {
    // Commands with stdio child output don't emit extra JSON on top.
  }
  return { ok: true, code: 0, data: result?.data ?? { ok: true } };
}

if (META_URL && process.argv[1] && META_URL === pathToFileURL(path.resolve(process.argv[1])).href) {
  mainCli().then((r) => {
    if (r && r.data && r.data.ok === false) process.exit(1);
  }).catch((e) => { process.stderr.write(`${e.message || e}\n`); process.exit(1); });
}

export { findBridgeRoot, runnerAuthFilePath, inspectRunnerAuth };
