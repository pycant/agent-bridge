#!/usr/bin/env node
/**
 * Runner 独立登录脚本 —— 请在【普通 Windows PowerShell】中运行（不要在 WorkBuddy 对话沙箱内运行）。
 *
 * 为什么需要它：
 *   桌面版 WorkBuddy 的 ~/.workbuddy/auth/workbuddy-desktop.info 中 accessToken / refreshToken 是
 *   $wbEncrypted 加密信封，解密密钥只通过桌面 sidecar 握手发给官方托管子进程。外部 Runner 拉起的
 *   内置 CLI 处于 standalone 模式（credential codec = off），无法解开桌面凭证，需要一份自己的明文 .info。
 *
 * 原理（全程使用 WorkBuddy 5.14.1 内置 CLI 官方能力，不逆向、不碰桌面加密文件）：
 *   WorkBuddy 打包的 codebuddy-lite-wb.mjs 是无头 bundle（无 TUI，/login 斜杠命令不可用），但它内置了
 *   `--serve` HTTP 登录接口（Web UI 同款）：
 *     POST /api/v1/auth/account/login   body: { method: "internal" | "external" | "iOA" | "selfhosted" }
 *       → 返回 { data: { success, authUrl } }，CLI 同时自动打开浏览器并后台轮询 OAuth 结果。
 *     GET  /api/v1/auth/account/status → { data: { authenticated, loginPending, loginError } }
 *   登录成功后由 CLI 自己把明文 token 写入 CODEBUDDY_AUTH_FILE_PATH（即 Runner 专属 .info），本脚本随后
 *   关闭临时本地 server 进程并校验文件。
 *
 * 用法：
 *   node login-standalone.mjs [--dir <bridgeDataDir>] [--method internal] [--timeout-sec 300]
 *   node login-standalone.mjs [--dir <bridgeDataDir>] --check     # 只检查当前独立凭证是否可用（不启动 CLI）
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import {
  resolveBundledCliScript,
  runnerAuthFilePath,
  inspectRunnerAuth,
  stateDirFor,
  loadConfig,
  findBridgeRoot,
} from '../src/paths.mjs';

const scriptDir = import.meta.dirname;
const bridgeRoot = findBridgeRoot(scriptDir);
const cliJs = path.join(scriptDir, '..', 'cli.mjs');

function parseArgs(argv) {
  const opt = { dir: null, method: 'internal', timeoutSec: 300, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') opt.check = true;
    else if (a === '--dir' && argv[i + 1]) { opt.dir = argv[i + 1]; i += 1; }
    else if (a === '--method' && argv[i + 1]) { opt.method = argv[i + 1]; i += 1; }
    else if (a === '--timeout-sec' && argv[i + 1]) { opt.timeoutSec = Number(argv[i + 1]) || 300; i += 1; }
  }
  return opt;
}

function printStatus(label, st) {
  console.log(`${label}: ok=${st.ok}${st.code ? ` code=${st.code}` : ''} 文件=${st.path}`);
  if (st.reason) console.log(`  原因：${st.reason}`);
  if (st.expiresAt) {
    console.log(`  accessToken 过期时间：${new Date(st.expiresAt).toLocaleString()}${st.hasRefreshToken ? '（含 refreshToken，CLI 会自动刷新）' : ''}`);
  }
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

/** Direct loopback HTTP via node:http — bypasses undici/env proxy settings completely. */
function fetchJson(port, pathname, opts = {}, timeoutMs = 8000) {
  const method = opts.method || 'GET';
  const body = opts.body || null;
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathname,
      method,
      headers: {
        'x-codebuddy-request': '1',
        connection: 'close',
        ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}),
      },
      timeout: timeoutMs,
      agent: false,
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += String(c); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* ignore */ }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 300)}`));
          return;
        }
        resolve(json && json.data !== undefined ? json.data : json);
      });
    });
    req.on('timeout', () => { req.destroy(new Error(`请求超时(${timeoutMs}ms): ${method} ${pathname}`)); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function killTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch { /* fallback */ }
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const defaultDataDir = process.env.BRIDGE_DIR || (bridgeRoot ? path.join(bridgeRoot, 'data') : path.join(process.cwd(), 'data'));
  const dataDir = path.resolve(opt.dir || defaultDataDir);
  const stateDir = stateDirFor(dataDir);
  const cfg = loadConfig(stateDir);
  const authFile = runnerAuthFilePath(stateDir, cfg);

  console.log('Bridge 数据目录：', dataDir);
  console.log('Runner 独立认证文件：', authFile);
  console.log('（会话目录仍是 ~/.workbuddy 下的 ~/.workbuddy/projects，--resume 原会话不受影响）');
  printStatus('当前独立凭证状态', inspectRunnerAuth(authFile));

  if (opt.check) process.exit(inspectRunnerAuth(authFile).ok ? 0 : 1);

  const cli = resolveBundledCliScript(cfg);
  const cfgDir = process.env.CODEBUDDY_CONFIG_DIR || process.env.WORKBUDDY_CONFIG_DIR || path.join(os.homedir(), '.workbuddy');
  const port = await reservePort();
  const env = {
    ...process.env,
    WORKBUDDY_CONFIG_DIR: cfgDir,
    CODEBUDDY_CONFIG_DIR: cfgDir,
    CODEBUDDY_AUTH_FILE_PATH: authFile,
    CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
  };
  // Standalone mode → plaintext .info; never let inherited sidecar/token handoff override file auth.
  delete env.WORKBUDDY_AT_REST_ENCRYPTION;
  delete env.CODEBUDDY_AUTH_SNAPSHOT_PATH;
  delete env.CODEBUDDY_AUTH_TOKEN;

  // Make sure loopback callbacks / local HTTP never go through accelerator proxy env vars.
  env.NO_PROXY = ['127.0.0.1', 'localhost', env.NO_PROXY || env.no_proxy || ''].filter(Boolean).join(',');
  env.no_proxy = env.NO_PROXY;
  fs.mkdirSync(path.dirname(authFile), { recursive: true });

  console.log(`\n正在启动临时本地登录服务（127.0.0.1:${port}，仅本次登录期间存在，成功后自动关闭）...`);
  const child = spawn(process.execPath, [cli, '--serve', '--port', String(port), '--host', '127.0.0.1', '--auth', 'none'], {
    cwd: bridgeRoot || process.cwd(),
    env,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog = (serverLog + String(d)).slice(-8000); });
  child.stderr.on('data', (d) => { serverLog = (serverLog + String(d)).slice(-8000); });

  let stopping = false;
  const cleanup = () => { stopping = true; killTree(child); };
  process.on('SIGINT', () => { cleanup(); console.log('\n已取消登录。'); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  try {
    // 1) Wait for HTTP server ready
    const bootDeadline = Date.now() + 45000;
    let initialStatus = null;
    let lastBootErr = null;
    while (Date.now() < bootDeadline && !stopping) {
      if (child.exitCode !== null) throw new Error(`临时 server 提前退出（code=${child.exitCode}）：${serverLog.slice(-1200)}`);
      try {
        initialStatus = await fetchJson(port, '/api/v1/auth/account/status', {}, 4000);
        break;
      } catch (e) { lastBootErr = e; await new Promise((r) => setTimeout(r, 500)); }
    }
    if (!initialStatus) throw new Error(`等待临时 server 就绪超时（最后错误：${lastBootErr?.message || lastBootErr || '无响应'}）\nserver日志：${serverLog.slice(-1200)}`);
    if (Array.isArray(initialStatus.loginMethods)) {
      console.log('支持的登录方式：' + initialStatus.loginMethods.map((m) => `${m.id}(${m.label})`).join('、'));
    }
    const allowed = ['internal', 'external', 'iOA', 'selfhosted'];
    if (!allowed.includes(opt.method)) {
      throw new Error(`不支持的 --method "${opt.method}"，可选：${allowed.join(' | ')}（国内站默认 internal）`);
    }

    // 2) Start OAuth login flow
    console.log(`\n正在请求登录授权链接（方式=${opt.method}）...`);
    const loginRes = await fetchJson(port, '/api/v1/auth/account/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: opt.method }),
    }, 30000);

    if (!loginRes || !loginRes.success) {
      throw new Error(`发起登录失败：${JSON.stringify(loginRes)}`);
    }
    console.log('✅ 已发起登录。CLI 会自动尝试打开浏览器；若没有弹出，请复制下面链接到浏览器打开：');
    console.log(`\n  ${loginRes.authUrl}\n`);
    console.log('请在浏览器中完成登录授权（脚本会自动检测，无需手动按回车）...');

    // 3) Poll until authenticated and plaintext file persisted
    const deadline = Date.now() + opt.timeoutSec * 1000;
    let lastNote = '';
    let done = false;
    while (Date.now() < deadline && !stopping) {
      await new Promise((r) => setTimeout(r, 2000));
      let st = null;
      try { st = await fetchJson(port, '/api/v1/auth/account/status'); } catch { continue; }
      if (st && st.loginError && lastNote !== st.loginError) {
        lastNote = st.loginError;
        console.log(`  [提示] 服务端返回登录状态：${st.loginError}（可继续重试授权，或 Ctrl+C 取消）`);
      }
      const fileSt = inspectRunnerAuth(authFile);
      if (st && st.authenticated && fileSt.ok) {
        done = true;
        console.log(`\n✅ 登录成功！账号：${st.account?.userName || st.account?.userId || '(已认证)'}`);
        break;
      }
    }

    if (!done) throw new Error(`在 ${opt.timeoutSec} 秒内未完成登录授权（或凭证文件未以明文写入）。`);
  } finally {
    cleanup();
  }

  // Give OS a moment to release file locks, then verify final on-disk state
  await new Promise((r) => setTimeout(r, 500));
  const finalSt = inspectRunnerAuth(authFile);
  printStatus('最终凭证校验', finalSt);
  if (!finalSt.ok) process.exit(1);

  console.log('\n🎉 Runner 独立登录凭证已就绪，现在可以启动 Runner 实测：');
  console.log(`  node "${cliJs}" start --detach --dir "${dataDir}"`);
  console.log(`  node "${cliJs}" status --dir "${dataDir}"`);
}

main().catch((e) => {
  console.error('❌ 独立登录失败：', e.message || e);
  process.exit(1);
});
