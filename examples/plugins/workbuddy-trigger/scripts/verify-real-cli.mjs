#!/usr/bin/env node
/**
 * 真模型 / 登录态连通性探针 —— 请在【普通 Windows PowerShell】（WorkBuddy 对话沙箱之外）运行。
 *
 * 用法：
 *   node H:/agent-bridge/examples/plugins/workbuddy-trigger/scripts/verify-real-cli.mjs
 *   node .../verify-real-cli.mjs --session <一个已有的测试sessionId> [--cwd <该会话原始目录>] [--dir <bridge数据目录>]
 *
 * 第一步始终用 --no-session-persistence（不会在你的会话列表里新建任何会话）。
 * 传了 --session 才做第二步：对指定已有 sessionId 跑一次 --resume（不 fork、不新建）。
 * 注意：WorkBuddy 按 cwd 分组存放会话，--resume 必须在会话原始 cwd 下启动；未传 --cwd 时会自动从 Hook 记录的 known-sessions.json / 路由表里查。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { resolveBundledCliScript, runnerAuthFilePath, inspectRunnerAuth, stateDirFor, loadConfig } from '../src/paths.mjs';

function resolveSessionCwd(sessionId, explicitCwd, dataDir) {
  if (explicitCwd) return { cwd: path.resolve(explicitCwd), source: '--cwd 指定' };
  const stateDir = stateDirFor(dataDir);
  try {
    const known = JSON.parse(fs.readFileSync(path.join(stateDir, 'known-sessions.json'), 'utf8'));
    const entry = known && known.sessions && known.sessions[sessionId];
    if (entry && entry.cwd) return { cwd: entry.cwd, source: 'Hook known-sessions.json' };
  } catch { /* ignore */ }
  try {
    const cfg = loadConfig(stateDir);
    for (const r of Object.values(cfg.routes || {})) {
      if (r && r.sessionId === sessionId && r.cwd) return { cwd: r.cwd, source: '路由表 config.json' };
    }
  } catch { /* ignore */ }
  return { cwd: process.cwd(), source: '当前目录（未查到原始 cwd，若找不到会话请显式传 --cwd）' };
}

function runCli(cliScript, args, env, cwd, timeoutMs = 90000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [cliScript, ...args], {
      env,
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += String(c); });
    child.stderr.on('data', (c) => { err += String(c); });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, ms: Date.now() - t0, out, err });
    });
  });
}

function extractResultText(stdout) {
  try {
    const j = JSON.parse(stdout.trim());
    if (j && typeof j.result === 'string') return j.result;
    return JSON.stringify(j);
  } catch {
    const lines = stdout.trim().split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try { const j = JSON.parse(lines[i]); if (j && typeof j.result === 'string') return j.result; } catch { /* next */ }
    }
    return stdout.trim().slice(-500);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const valOf = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  const targetSession = valOf('--session');
  const explicitCwd = valOf('--cwd');
  const dataDir = path.resolve(valOf('--dir') || process.env.BRIDGE_DIR || 'H:/agent-bridge/data');

  console.log('当前 node：', process.execPath, process.version);
  const cli = resolveBundledCliScript();
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  const auth = runnerAuthFilePath(stateDir, cfg);
  const authSt = inspectRunnerAuth(auth);
  const cfgDir = process.env.CODEBUDDY_CONFIG_DIR || process.env.WORKBUDDY_CONFIG_DIR || path.join(process.env.USERPROFILE || '', '.workbuddy');
  console.log('CLI 路径：', cli);
  console.log('CODEBUDDY_CONFIG_DIR / WORKBUDDY_CONFIG_DIR：', cfgDir);
  console.log('CODEBUDDY_AUTH_FILE_PATH（Runner 独立凭证）：', auth);
  console.log('独立凭证预检：', authSt.ok ? 'OK' : `${authSt.code} - ${authSt.reason}`);

  const env = {
    ...process.env,
    WORKBUDDY_CONFIG_DIR: cfgDir,
    CODEBUDDY_CONFIG_DIR: cfgDir,
    CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
    CODEBUDDY_AUTH_FILE_PATH: auth,
  };
  delete env.WORKBUDDY_AT_REST_ENCRYPTION;
  delete env.CODEBUDDY_AUTH_SNAPSHOT_PATH;
  delete env.CODEBUDDY_AUTH_TOKEN;

  console.log('\n[1/2] 测试无头模型调用（--no-session-persistence，不落盘新会话）...');
  const r1 = await runCli(cli, [
    '-p', '请只回复两个字：通了。不要调用任何工具。',
    '--no-session-persistence', '--output-format', 'json', '--max-turns', '1',
  ], env, process.cwd());
  console.log(`退出码=${r1.code}，耗时=${r1.ms}ms`);
  if (r1.code === 0 && !/Authentication required/i.test(r1.out + r1.err)) {
    console.log('模型返回：', extractResultText(r1.out));
    console.log('✅ 登录态与模型调用正常。');
  } else {
    console.log('⚠️ 调用未成功。输出片段：\n', (r1.out + '\n' + r1.err).slice(-1200));
    console.log(`如果是 Authentication required：请先在普通 PowerShell 运行 node "${fileURLToPath(new URL('./login-standalone.mjs', import.meta.url))}" --dir "${dataDir}" 完成一次浏览器授权登录。`);
    process.exit(1);
  }

  if (targetSession) {
    const { cwd, source } = resolveSessionCwd(targetSession, explicitCwd, dataDir);
    console.log(`\n[2/2] 测试对已有会话 --resume ${targetSession}（不 fork、不新建；cwd=${cwd}，来源=${source}）...`);
    const r2 = await runCli(cli, [
      '-p', '这是桥接触发器的会话复用测试，请只回复四个字：会话正常。不要调用任何工具。',
      '--resume', targetSession, '--output-format', 'json', '--max-turns', '1',
    ], env, cwd);
    console.log(`退出码=${r2.code}，耗时=${r2.ms}ms`);
    console.log('模型返回：', extractResultText(r2.out));
    if (r2.code === 0 && !/Authentication required|No conversation found/i.test(r2.out + r2.err)) console.log('✅ 指定 sessionId 复用正常。');
    else console.log('⚠️ --resume 失败：请确认该 sessionId 的原始项目目录（可用 --cwd 显式指定）、Runner 独立登录态有效，且桌面端未同时占用该会话。');
  } else {
    console.log('\n（可选）下一步若要验证指定会话复用，加参数：--session <已有sessionId>');
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
