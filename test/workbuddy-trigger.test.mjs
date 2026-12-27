import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { core, _internal, run as bridgeRun } from '../bin/bridge.mjs';
import { validateManifest, listPlugins, setPluginEnabled } from '../bin/plugins.mjs';
import { TriggerRunner } from '../examples/plugins/workbuddy-trigger/src/runner.mjs';
import {
  stateDirFor, saveConfig, loadConfig, activityFile, seenFile, readJsonSafe, atomicWriteJson, ledgerFile,
} from '../examples/plugins/workbuddy-trigger/src/paths.mjs';
import { mainCli } from '../examples/plugins/workbuddy-trigger/cli.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'examples', 'plugins', 'workbuddy-trigger');
const RUNNER_MJS = path.join(PLUGIN_DIR, 'src', 'runner.mjs');
const HOOK_MJS = path.join(PLUGIN_DIR, 'src', 'hook.mjs');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-wbtrig-'));
}

function setupBridge() {
  const dir = tmp();
  core.coreInit(dir);
  core.coreRegister(dir, { code: 'sender', name: 'Sender', role: 'lead', platform: 'codex' });
  core.coreRegister(dir, { code: 'workbuddy', name: 'WorkBuddy', role: 'reviewer', platform: 'workbuddy' });
  core.coreRegister(dir, { code: 'otherwb', name: 'Other WB', role: 'builder', platform: 'workbuddy' });
  return dir;
}

function installNotifierPlugin(dataDir) {
  const dest = path.join(dataDir, 'plugins', 'workbuddy-trigger');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['manifest.json', 'notify.cjs']) {
    fs.copyFileSync(path.join(PLUGIN_DIR, f), path.join(dest, f));
  }
  setPluginEnabled(dataDir, 'workbuddy-trigger', true);
  return dest;
}

/** Write a controllable mock `codebuddy` CLI script for deterministic tests. */
function writeMockCli(dir) {
  const p = path.join(dir, 'mock-codebuddy.mjs');
  fs.writeFileSync(p, [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "const argv = process.argv.slice(2);",
    "const idx = argv.indexOf('--resume');",
    "const resume = idx >= 0 ? argv[idx + 1] : null;",
    "const pidx = argv.indexOf('-p');",
    "const prompt = pidx >= 0 ? argv[pidx + 1] : '';",
    "const logFile = process.env.MOCK_LOG_FILE;",
    "let behavior = {};",
    "try { behavior = JSON.parse(fs.readFileSync(process.env.MOCK_BEHAVIOR_FILE, 'utf8')); } catch {}",
    "const convs = [];",
    "const vers = {};",
    "for (const line of prompt.split(/\\r?\\n/)) {",
    "  const m = line.match(/conv=(c-\\S+).*?\\bver=(\\d+)\\b/);",
    "  if (m) { convs.push(m[1]); vers[m[1]] = Number(m[2]); }",
    "}",
    "let seq = 1;",
    "if (process.env.MOCK_STATE_DIR) {",
    "  fs.mkdirSync(process.env.MOCK_STATE_DIR, { recursive: true });",
    "  const cf = path.join(process.env.MOCK_STATE_DIR, 'counter.txt');",
    "  seq = (Number(fs.existsSync(cf) ? fs.readFileSync(cf, 'utf8') : '0') || 0) + 1;",
    "  fs.writeFileSync(cf, String(seq));",
    "}",
    "if (logFile) fs.appendFileSync(logFile, JSON.stringify({ seq, pid: process.pid, resume, model: argv.includes('--model') ? argv[argv.indexOf('--model') + 1] : null, allowedTools: argv.includes('--allowedTools') ? argv[argv.indexOf('--allowedTools') + 1] : null, hasFork: argv.includes('--fork-session'), hasCreateMissing: argv.includes('--resume-create-missing'), convs, vers, ts: Date.now() }) + '\\n');",
    "if (behavior.markerDir) fs.writeFileSync(path.join(behavior.markerDir, `started-${seq}.json`), JSON.stringify({ seq, convs, resume }));",
    "if (behavior.mode === 'no-session-zero-exit') {",
    "  process.stderr.write(`No conversation found with session ID: ${resume}\\n`);",
    "  process.exit(0);",
    "}",
    "if (behavior.mode === 'no-session') {",
    "  process.stderr.write(`Error: session ${resume} not found (--resume failed)\\n`);",
    "  process.exit(1);",
    "}",
    "if (behavior.mode === 'auth-required-zero-exit') {",
    "  process.stderr.write('Authentication required. Please use /login command to sign in to your account\\n');",
    "  process.exit(0);",
    "}",
    "if (behavior.mode === 'history-pollution-success') {",
    "  const replies = convs.map((c) => ({ conv: c.slice(-4), subject: '回复 ' + c.slice(-4), body: '结论：历史噪声下也正常回信 (' + c + ')' }));",
    "  const arr = [",
    "    { type: 'message', role: 'user', content: [{ type: 'input_text', text: '历史报错：No conversation found with session ID: xxx；Authentication required. Please use /login command' }] },",
    "    { type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ replies }) },",
    "  ];",
    "  process.stdout.write(JSON.stringify(arr));",
    "  process.exit(0);",
    "}",
    "if (behavior.mode === 'session-missing-in-result-array') {",
    "  const arr = [{ type: 'result', subtype: 'error', is_error: true, result: `No conversation found with session ID: ${resume}` }];",
    "  process.stdout.write(JSON.stringify(arr));",
    "  process.exit(0);",
    "}",
    "const sleepMs = Number(behavior.sleepMs || 0);",
    "if (sleepMs > 0) await new Promise((r) => setTimeout(r, sleepMs));",
    "if (behavior.mode === 'fail') { process.stderr.write('mock failure\\n'); process.exit(1); }",
    "const replies = convs.map((c, i) => ({ conv: c.slice(-4), subject: '回复 ' + c.slice(-4), body: '结论：已处理第' + (i + 1) + '封 (' + c + ')\\n\\n模拟回信正文 seq=' + seq }));",
    "process.stdout.write(JSON.stringify({ type: 'result', result: JSON.stringify({ replies }) }));",
  ].join('\n'), 'utf8');
  return p;
}

function readMockLog(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function waitFor(fn, ms = 15000, label = 'condition') {
  const t0 = Date.now();
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function mkMail(dir, opts = {}) {
  return core.coreCreate(dir, {
    from: 'sender',
    to: ['workbuddy'],
    kind: 'task',
    project: 'agent-bridge',
    branch: 'main',
    task: 't1',
    subject: '测试任务',
    body: '结论：请处理这个测试\n\n正文细节',
    ...opts,
  });
}

function getLedger(dataDir) {
  return readJsonSafe(ledgerFile(stateDirFor(dataDir)), { items: {} }).items;
}

function unreadItems(dataDir, agent) {
  const st = _internal.readState(dataDir);
  const out = [];
  for (const c of st.convs.values()) {
    if (c.latest && !c.deleted && _internal.addressedTo(c.latest, agent) && c.latestVer > _internal.maxReadVer(st.readIdx, c.conv, agent)) {
      out.push({ conv: c.conv, ver: c.latestVer });
    }
  }
  return out;
}

function eventsWithMarker(dataDir, marker) {
  const st = _internal.readState(dataDir);
  return st.events.filter((e) => typeof e.body === 'string' && e.body.includes(marker));
}

function runHookSubprocess({ dataDir, stateDir, input, env: extraEnv = {} }) {
  const env = { ...process.env, BRIDGE_TRIGGER_STATE_DIR: stateDir, AGENT_BRIDGE_ROOT: ROOT, ...extraEnv };
  if (!Object.prototype.hasOwnProperty.call(extraEnv, 'BRIDGE_TRIGGER_RUNNER_CHILD')) delete env.BRIDGE_TRIGGER_RUNNER_CHILD;
  const r = spawnSync(process.execPath, [HOOK_MJS, '--dir', dataDir], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env,
    timeout: 10000,
  });
  if (r.status !== 0) throw new Error(`hook exited ${r.status}: ${r.stderr}`);
  return r.stdout.trim();
}

function baseCfg(port, sessionId, mockCli, mockLog, extra = {}) {
  return {
    port,
    pollIntervalMs: 60000,
    taskTimeoutMs: 20000,
    maxAttempts: 3,
    retryBaseMs: 150,
    staleBusyMs: 60000,
    maxParallelSessions: 2,
    permissionMode: 'acceptEdits',
    maxTurns: 10,
    requireSessionModel: false, // mock CLI does not have real WorkBuddy transcripts; strict test overrides explicitly
    triggerMode: 'json', // legacy tests exercise outer-drafted JSON contract; signal tests override explicitly
    allowedKinds: ['task', 'question'],
    autoStart: false,
    cliCommand: [process.execPath, mockCli],
    routes: sessionId ? { workbuddy: { sessionId, cwd: ROOT, enabled: true } } : {},
    ...extra,
  };
}

function seedTestAuth(dataDir) {
  atomicWriteJson(path.join(stateDirFor(dataDir), 'auth', 'workbuddy-trigger.info'), {
    auth: { accessToken: 'mock-plain-access', refreshToken: 'mock-plain-refresh', expiresAt: Date.now() + 3600000 },
  });
}

async function startInProcessRunner(dataDir, cfg, { seedAuth = true, logger } = {}) {
  if (seedAuth) seedTestAuth(dataDir);
  saveConfig(stateDirFor(dataDir), cfg);
  const runner = new TriggerRunner({ dataDir, port: 0, logger });
  await runner.start();
  // Persist actual ephemeral port into config so notifier plugin pings the right port
  saveConfig(stateDirFor(dataDir), { ...cfg, port: runner.port });
  return runner;
}

test('manifest 校验与插件发现：workbuddy-trigger 是 platforms=["workbuddy"] 的 notifier', () => {
  const m = readJsonSafe(path.join(PLUGIN_DIR, 'manifest.json'), {});
  const r = validateManifest(m);
  assert.equal(r.ok, true, JSON.stringify(r.errors || []));

  const dataDir = setupBridge();
  const dest = installNotifierPlugin(dataDir);
  const { plugins } = listPlugins({ pluginsDir: path.join(dataDir, 'plugins'), dataDir });
  const p = plugins.find((x) => x.id === 'workbuddy-trigger');
  assert.ok(p && p.status === 'ok');
  assert.equal(p.kind, 'notifier');
  assert.deepEqual(p.platforms, ['workbuddy']);
  assert.ok(dest && fs.existsSync(path.join(dest, 'notify.cjs')));
});

test('端到端真实链路（coreCreate → __notify → notifier → Runner → mock CLI → bridge create/ack）：固定 session 复用，report 跳过不自动回', { timeout: 60000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, '{}');
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-fixed-001', mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  const m1 = mkMail(dataDir, { subject: '任务一号' });
  const done1 = await waitFor(() => {
    const items = getLedger(dataDir);
    return items[`workbuddy:${m1.conv}@v1`]?.status === 'done';
  }, 20000, 'first mail done');

  assert.ok(done1);
  const m2 = mkMail(dataDir, { kind: 'question', subject: '问题二号' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${m2.conv}@v1`]?.status === 'done', 20000, 'second mail done');

  // report kind 默认不自动回信、也不点 ack，留给人工看
  const r1 = mkMail(dataDir, { kind: 'report', subject: '进度汇报' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${r1.conv}@v1`]?.status === 'skipped', 15000, 'report skipped');

  // codex 平台收件人触发不了我们的 workbuddy 插件（发给别的 platform agent）
  const other = mkMail(dataDir, { to: ['sender'], subject: '发给 codex' });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(getLedger(dataDir)[`workbuddy:${other.conv}@v1`], undefined);

  const calls = readMockLog(mockLog);
  assert.ok(calls.length >= 2, `expected >=2 LLM calls, got ${calls.length}`);
  for (const c of calls) {
    assert.equal(c.resume, 'sess-fixed-001', '每次都必须复用绑定的固定 sessionId');
    assert.equal(c.hasFork, false, '严禁 --fork-session');
    assert.equal(c.hasCreateMissing, false, '严禁 --resume-create-missing');
  }

  const st = _internal.readState(dataDir);
  const replies1 = st.events.filter((e) => e.replyTo === m1.conv && e.from === 'workbuddy');
  assert.equal(replies1.length, 1, 'm1 只应收到一封回信');
  assert.equal(replies1[0].project, 'agent-bridge');
  assert.ok(replies1[0].subject.length <= 30);
  assert.ok(_internal.maxReadVer(st.readIdx, m1.conv, 'workbuddy') >= 1, 'm1 应已写已读回执');
  assert.ok(unreadItems(dataDir, 'workbuddy').every((u) => u.conv !== m1.conv));
  assert.ok(unreadItems(dataDir, 'workbuddy').some((u) => u.conv === r1.conv), '跳过的 report 应保留在 bridge 未读中供人工查看');
});

test('ack --ver 精确性：处理 v1 期间收到 v2（revise），只确认 v1，v2 仍保持未读并被继续处理', { timeout: 60000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, JSON.stringify({ sleepMs: 1200 }));
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-ver-001', mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  const m1 = mkMail(dataDir, { subject: 'v1任务' });
  await waitFor(() => readMockLog(mockLog).length >= 1, 15000, 'v1 CLI started');

  // While CLI is sleeping on v1, sender revises the mail to v2 (still unread for workbuddy)
  core.coreRevise(dataDir, { actor: 'sender', conv: m1.conv, baseVer: 1, patch: { body: '结论：v2 更新了需求\n\n新增要求' } });
  await waitFor(() => _internal.maxReadVer(_internal.readState(dataDir).readIdx, m1.conv, 'workbuddy') === 1, 20000, 'only v1 acked first');

  // v2 must still be unread at the moment v1 was acked
  const v2Ledger = await waitFor(() => {
    const it = getLedger(dataDir)[`workbuddy:${m1.conv}@v2`];
    return it ? it : null;
  }, 15000, 'v2 queued in ledger');
  assert.ok(v2Ledger, 'v2 必须被记录为新的待处理项，不能被 v1 的 ack 吞掉');

  await waitFor(() => getLedger(dataDir)[`workbuddy:${m1.conv}@v2`]?.status === 'done', 20000, 'v2 done');
  assert.equal(unreadItems(dataDir, 'workbuddy').filter((u) => u.conv === m1.conv).length, 0);
});

test('busy 挂起 + Hook 检测到自己读过未读 → 撤销推送且之后绝不再自动发', { timeout: 60000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const stateDir = stateDirFor(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  // Mark session as manually busy (a user prompt is active without Stop)
  atomicWriteJson(activityFile(stateDir, 'sess-busy-01'), { turnActive: true, updatedAt: Date.now(), lastPromptAt: Date.now() });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-busy-01', mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  const mail = mkMail(dataDir, { subject: '忙时挂起的信' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'pending', 10000, 'item pending');
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(readMockLog(mockLog).length, 0, '会话忙时绝不应并发拉起 CLI');

  // Agent self-serves bridge digest via Bash during its busy turn → Hook records it
  runHookSubprocess({
    dataDir,
    stateDir,
    input: {
      hook_event_name: 'PostToolUse',
      session_id: 'sess-busy-01',
      tool_name: 'Bash',
      tool_input: { command: 'bridge digest --agent workbuddy' },
    },
  });
  const seen = readJsonSafe(seenFile(stateDir, 'sess-busy-01'), { events: [] });
  assert.ok(seen.events.length >= 1 && seen.events[0].items.some((x) => x.conv === mail.conv), 'Hook 应记录它看到的未读快照');

  // Trigger runner reconcile while still busy → item becomes cancelled-self-read
  await runner.reconcile();
  assert.equal(getLedger(dataDir)[`workbuddy:${mail.conv}@v1`].status, 'cancelled-self-read');

  // Turn finishes (user Agent completes its task); Runner reconciles again → must NEVER push cancelled item
  atomicWriteJson(activityFile(stateDir, 'sess-busy-01'), { turnActive: false, updatedAt: Date.now() });
  await runner.reconcile();
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(readMockLog(mockLog).length, 0, '撤掉后绝不能再自动发给这个会话');
  const itemAfter = getLedger(dataDir)[`workbuddy:${mail.conv}@v1`];
  assert.equal(itemAfter.status, 'cancelled-self-read');
  assert.equal(itemAfter.selfReadAcked, true, '自读撤单后应由 Runner 自动 ack 消除未读');
  const readsLines = fs.readFileSync(path.join(dataDir, 'reads.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(readsLines.some((r) => r.conv === mail.conv && r.agent === 'workbuddy' && Number(r.ver) >= 1), 'reads.jsonl 应记录 workbuddy 已读游标');
});

test('UserPromptSubmit Hook：用户手动发话时附带剩余未读摘要；Runner 自己的 prompt 不重复附带', { timeout: 60000 }, async () => {
  const dataDir = setupBridge();
  const stateDir = stateDirFor(dataDir);
  saveConfig(stateDir, { ...loadConfig(stateDir), routes: { workbuddy: { sessionId: 'sess-hook-001', cwd: ROOT } } });
  const mail = mkMail(dataDir, { subject: '手动接力要看的信' });

  const outHuman = runHookSubprocess({
    dataDir, stateDir,
    input: { hook_event_name: 'UserPromptSubmit', session_id: 'sess-hook-001', prompt: '我终止了旧任务，先接着处理之前的信' },
  });
  const parsed = JSON.parse(outHuman);
  assert.ok(parsed.hookSpecificOutput && parsed.hookSpecificOutput.hookEventName === 'UserPromptSubmit');
  assert.ok(parsed.hookSpecificOutput.additionalContext.includes(mail.conv.slice(-4)), '附加上下文应包含未读邮件短码 conv');
  assert.ok(!parsed.hookSpecificOutput.additionalContext.includes(mail.conv), 'Hook 摘要应使用短码而非 21 位完整 conv 以节省 token');

  const outRunner = runHookSubprocess({
    dataDir, stateDir,
    input: { hook_event_name: 'UserPromptSubmit', session_id: 'sess-hook-001', prompt: '<!-- bridge-runner-prompt -->\n处理以下邮件...' },
  });
  assert.equal(outRunner, '', 'Runner 自身的 prompt 不应被 Hook 重复注入邮件摘要');
});

test('崩溃恢复（真实子进程 kill -9）：Runner 处理中途被强杀，重启后从磁盘对账恢复，回进原 session 且不重复回信', { timeout: 90000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  const markerDir = path.join(mockDir, 'started');
  fs.mkdirSync(markerDir, { recursive: true });
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, JSON.stringify({ sleepMs: 2000, markerDir }));
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  // Pick a free port first
  const tmpRunner = new TriggerRunner({ dataDir, port: 0, logger: () => {} });
  await tmpRunner._listen();
  const fixedPort = tmpRunner.port;
  await tmpRunner.close();
  await new Promise((r) => setTimeout(r, 200));

  const cfg = baseCfg(fixedPort, 'sess-crash-001', mockCli, mockLog, { pollIntervalMs: 1000, autoStart: false });
  seedTestAuth(dataDir);
  saveConfig(stateDirFor(dataDir), cfg);

  const spawnRunnerChild = () => {
    const c = spawn(process.execPath, [RUNNER_MJS, 'start', '--dir', dataDir, '--port', String(fixedPort)], {
      env: { ...process.env, BRIDGE_DIR: dataDir, AGENT_BRIDGE_ROOT: ROOT, MOCK_LOG_FILE: mockLog, MOCK_BEHAVIOR_FILE: process.env.MOCK_BEHAVIOR_FILE },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    c.stderr.on('data', () => {});
    return c;
  };

  const c1 = spawnRunnerChild();
  t.after(() => { try { c1.kill('SIGKILL'); } catch { /* already dead */ } });

  await waitFor(() => fetch(`http://127.0.0.1:${fixedPort}/health`).then((r) => r.ok).catch(() => false), 10000, 'child1 health');
  const mail = mkMail(dataDir, { subject: '崩溃恢复测试信' });
  await fetch(`http://127.0.0.1:${fixedPort}/wake`, { method: 'POST', body: '{}' });
  await waitFor(() => fs.existsSync(path.join(markerDir, 'started-1.json')), 20000, 'task started in mock CLI');

  // HARD KILL Runner while LLM turn is running (simulate power loss / forced restart)
  c1.kill('SIGKILL');
  await new Promise((r) => c1.once('close', r));
  assert.equal(getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status, 'running', '断电瞬间台账仍是 running，尚未 ack');

  // Restart a fresh Runner process on the same port
  const c2 = spawnRunnerChild();
  t.after(() => { try { c2.kill('SIGKILL'); } catch { /* already dead */ } });
  await waitFor(() => fetch(`http://127.0.0.1:${fixedPort}/health`).then((r) => r.ok).catch(() => false), 10000, 'child2 health');

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'done', 25000, 'restarted runner finishes task');
  await fetch(`http://127.0.0.1:${fixedPort}/shutdown`, { method: 'POST' });

  const replies = eventsWithMarker(dataDir, `bridge-auto:workbuddy:${mail.conv}@v1`);
  assert.equal(replies.length, 1, '重启恢复后 bridge 上只能有这一封回信，绝不能重复');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);
  const calls = readMockLog(mockLog);
  assert.ok(calls.length >= 2 && calls.every((x) => x.resume === 'sess-crash-001' && !x.hasFork && !x.hasCreateMissing));
});

test('回信已发出但未 ack 的断电窗口：重启后不重跑模型、不重复回信，只补 ack（outbox 幂等）', { timeout: 30000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  const mail1 = mkMail(dataDir, { subject: '已回信但断电未ack' });
  const mail2 = mkMail(dataDir, { subject: '已存草稿但还没发信' });

  // Pre-seed state simulating exact crash points on disk:
  // mail1: reply already in bridge with marker, ledger still says 'drafted'
  // mail2: reply draft saved in ledger ('drafted'), bridge reply NOT created yet
  const marker1 = `bridge-auto:workbuddy:${mail1.conv}@v1`;
  core.coreCreate(dataDir, {
    from: 'workbuddy', to: ['sender'], kind: 'report', project: 'agent-bridge', branch: 'main', task: 't1',
    subject: '回复草稿', body: `结论：这是断电前已经写进 bridge 的回信\n\n<!-- ${marker1} -->`, replyTo: mail1.conv,
  });

  const lfile = ledgerFile(stateDirFor(dataDir));
  const seed = { items: {} };
  seed.items[`workbuddy:${mail1.conv}@v1`] = {
    key: `workbuddy:${mail1.conv}@v1`, agent: 'workbuddy', sessionId: 'sess-outbox', conv: mail1.conv, ver: 1,
    from: 'sender', kind: 'task', priority: 'normal', project: 'agent-bridge', branch: 'main', task: 't1',
    subject: mail1.conv, status: 'drafted', queuedAt: Date.now() - 5000, updatedAt: Date.now() - 5000,
    replyBody: '结论：这是断电前已经写进 bridge 的回信', replySubject: '回复草稿', replyConv: null,
    marker: marker1, attempts: 1,
  };
  seed.items[`workbuddy:${mail2.conv}@v1`] = {
    key: `workbuddy:${mail2.conv}@v1`, agent: 'workbuddy', sessionId: 'sess-outbox', conv: mail2.conv, ver: 1,
    from: 'sender', kind: 'task', priority: 'normal', project: 'agent-bridge', branch: 'main', task: 't1',
    subject: mail2.subject, status: 'drafted', queuedAt: Date.now() - 5000, updatedAt: Date.now() - 5000,
    replyBody: '结论：这是存在磁盘上但还没发出去的正文', replySubject: '回复草稿二', replyConv: null,
    marker: `bridge-auto:workbuddy:${mail2.conv}@v1`, attempts: 1,
  };
  atomicWriteJson(lfile, seed);

  const cfg = baseCfg(0, 'sess-outbox', mockCli, mockLog, { pollIntervalMs: 60000 });
  saveConfig(stateDirFor(dataDir), cfg);
  const runner = new TriggerRunner({ dataDir, port: 0 });
  await runner.start();
  t.after(async () => { await runner.close(); });

  await waitFor(() => {
    const it = getLedger(dataDir);
    return it[`workbuddy:${mail1.conv}@v1`]?.status === 'done' && it[`workbuddy:${mail2.conv}@v1`]?.status === 'done';
  }, 10000, 'outbox drained');

  assert.equal(eventsWithMarker(dataDir, marker1).length, 1, 'mail1 已经发过的回信绝不能重复发第二封');
  assert.equal(eventsWithMarker(dataDir, `bridge-auto:workbuddy:${mail2.conv}@v1`).length, 1);
  assert.equal(readMockLog(mockLog).length, 0, '已有草稿的任务恢复时绝不应重新调用 LLM');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);
});

test('目标 sessionId 不存在：报错挂起（failed），严禁自动新建会话，也不点 ack', { timeout: 30000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, JSON.stringify({ mode: 'no-session' }));
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-missing-999', mockCli, mockLog));
  t.after(async () => { await runner.close(); });
  const mail = mkMail(dataDir, { subject: '目标会话已删除' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'failed', 15000, 'item marked failed');

  const it = getLedger(dataDir)[`workbuddy:${mail.conv}@v1`];
  assert.equal(it.attempts, 1, 'session 不存在属于硬错误，不应盲目重试 3 次');
  assert.match(it.lastError, /--resume-create-missing/);
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, '未送达的邮件必须保留在 bridge 未读里');
  const calls = readMockLog(mockLog);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hasCreateMissing, false);
});

test('不同 agent 映射到不同 sessionId：回给谁拉起谁', { timeout: 60000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, '{}');
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  installNotifierPlugin(dataDir);
  const runner = await startInProcessRunner(dataDir, baseCfg(0, null, mockCli, mockLog, {
    routes: {
      workbuddy: { sessionId: 'sess-WB-A', cwd: ROOT, enabled: true },
      otherwb: { sessionId: 'sess-WB-B', cwd: ROOT, enabled: true },
    },
  }));
  t.after(async () => { await runner.close(); });

  const ma = mkMail(dataDir, { to: ['workbuddy'], subject: '给 A' });
  const mb = mkMail(dataDir, { to: ['otherwb'], subject: '给 B' });
  await fetch(`http://127.0.0.1:${runner.port}/wake`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await waitFor(() => {
    const it = getLedger(dataDir);
    return it[`workbuddy:${ma.conv}@v1`]?.status === 'done' && it[`otherwb:${mb.conv}@v1`]?.status === 'done';
  }, 20000, 'both routed sessions done');

  const calls = readMockLog(mockLog);
  const resumeFor = (conv) => calls.find((c) => c.convs.includes(conv))?.resume;
  assert.equal(resumeFor(ma.conv), 'sess-WB-A');
  assert.equal(resumeFor(mb.conv), 'sess-WB-B');

  // Replies go back to the original sender, and each agent acks ONLY its own mail
  const st = _internal.readState(dataDir);
  assert.ok(st.events.some((e) => e.replyTo === ma.conv && e.from === 'workbuddy'));
  assert.ok(st.events.some((e) => e.replyTo === mb.conv && e.from === 'otherwb'));
  assert.equal(_internal.maxReadVer(st.readIdx, ma.conv, 'otherwb'), -1, 'otherwb 不该替 workbuddy 的邮件写已读');
});

test('cli.mjs：bind/routes/install-hooks（备份+合并+幂等+卸载保留原有配置）', { timeout: 20000 }, async () => {
  const dataDir = setupBridge();
  const settingsPath = path.join(tmp(), 'settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({ language: 'zh-CN', hooks: { PreToolUse: [{ matcher: '^X$', hooks: [{ type: 'command', command: 'node keep.mjs' }] }] } }, null, 2), 'utf8');

  await mainCli(['install-hooks', '--dir', dataDir, '--settings', settingsPath]);
  await mainCli(['install-hooks', '--dir', dataDir, '--settings', settingsPath]); // run twice -> idempotent
  const doc = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(doc.language, 'zh-CN');
  assert.equal(doc.hooks.PreToolUse.length, 1);
  assert.equal(doc.hooks.UserPromptSubmit.length, 1);
  assert.ok(fs.readdirSync(path.dirname(settingsPath)).some((n) => n.startsWith('settings.json.bak-')), '修改配置前必须生成备份');

  await mainCli(['install-hooks', '--dir', dataDir, '--settings', settingsPath, '--remove']);
  const cleaned = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  assert.equal(cleaned.language, 'zh-CN');
  assert.equal(cleaned.hooks.PreToolUse.length, 1);
  assert.equal(cleaned.hooks.UserPromptSubmit, undefined);

  atomicWriteJson(path.join(stateDirFor(dataDir), 'known-sessions.json'), {
    sessions: { 'sess-bind-123': { sessionId: 'sess-bind-123', cwd: 'C:/original/project-dir', lastSeenAt: Date.now() } },
  });
  await mainCli(['bind', 'workbuddy', 'sess-bind-123', '--dir', dataDir, '--port', '59999']);
  const cfg = loadConfig(stateDirFor(dataDir));
  assert.equal(cfg.routes.workbuddy.sessionId, 'sess-bind-123');
  assert.equal(cfg.routes.workbuddy.cwd, 'C:/original/project-dir', 'bind 应自动继承目标会话原本的 cwd，确保 --resume 能定位到它');
});

test('Runner 未运行时收到来信：notifier 插件自动拉起独立 Runner 子进程并完成投递回信（模拟服务重启后自愈）', { timeout: 90000 }, async (t) => {
  const dataDir = setupBridge();
  const dest = installNotifierPlugin(dataDir);
  // Copy src/ alongside manifest so the notifier's autoStart path can spawn src/runner.mjs
  fs.cpSync(path.join(PLUGIN_DIR, 'src'), path.join(dest, 'src'), { recursive: true });

  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = path.join(mockDir, 'behavior.json');
  process.env.AGENT_BRIDGE_ROOT = ROOT;
  fs.writeFileSync(process.env.MOCK_BEHAVIOR_FILE, '{}');
  t.after(() => {
    delete process.env.MOCK_LOG_FILE;
    delete process.env.MOCK_BEHAVIOR_FILE;
    delete process.env.AGENT_BRIDGE_ROOT;
  });

  // Reserve a free port for the not-yet-running Runner
  const probe = new TriggerRunner({ dataDir, port: 0 });
  await probe._listen();
  const port = probe.port;
  await probe.close();
  await new Promise((r) => setTimeout(r, 200));

  seedTestAuth(dataDir);
  saveConfig(stateDirFor(dataDir), baseCfg(port, 'sess-autostart-77', mockCli, mockLog, { autoStart: true, pollIntervalMs: 5000 }));

  let runnerPid = null;
  t.after(async () => {
    try { await fetch(`http://127.0.0.1:${port}/shutdown`, { method: 'POST', signal: AbortSignal.timeout(2000) }); } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 300));
    const pf = path.join(stateDirFor(dataDir), 'runner.pid');
    if (fs.existsSync(pf)) {
      runnerPid = Number(fs.readFileSync(pf, 'utf8'));
      try { process.kill(runnerPid, 'SIGKILL'); } catch { /* already exited */ }
    }
  });

  const mail = mkMail(dataDir, { subject: 'Runner 未开时的首封信' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'done', 40000, 'auto-started runner completes reply');

  const replies = eventsWithMarker(dataDir, `bridge-auto:workbuddy:${mail.conv}@v1`);
  assert.equal(replies.length, 1);
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);
  const calls = readMockLog(mockLog);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].resume, 'sess-autostart-77');
  assert.ok(fs.existsSync(path.join(stateDirFor(dataDir), 'runner.log')), '独立 Runner 进程应写入自己的日志文件');
});

test('Hook 防误判：Runner 自己子进程的 bridge 读取不记为外部自读；runnerTurn 忙标记正确开关', { timeout: 20000 }, () => {
  const dataDir = setupBridge();
  const stateDir = stateDirFor(dataDir);
  saveConfig(stateDir, { ...loadConfig(stateDir), routes: { workbuddy: { sessionId: 'sess-guard-01', cwd: ROOT, enabled: true } } });
  const mail = mkMail(dataDir, { subject: '自读防误判测试' });

  // 1) Runner 派生的 CLI 内部跑 digest/show：绝不写入自读快照
  runHookSubprocess({
    dataDir, stateDir,
    env: { BRIDGE_TRIGGER_RUNNER_CHILD: '1' },
    input: { hook_event_name: 'PostToolUse', session_id: 'sess-guard-01', tool_name: 'Bash', tool_input: { command: 'node bin/bridge.mjs show ' + mail.conv + ' --full' } },
  });
  assert.equal(readJsonSafe(seenFile(stateDir, 'sess-guard-01'), { events: [] }).events.length, 0, 'Runner 自己的读取不得记为自读');

  // 2) 桌面/外部会话自己跑 digest：正常记录自读快照
  runHookSubprocess({
    dataDir, stateDir,
    input: { hook_event_name: 'PostToolUse', session_id: 'sess-guard-01', tool_name: 'Bash', tool_input: { command: 'bridge digest --agent workbuddy' } },
  });
  const seen = readJsonSafe(seenFile(stateDir, 'sess-guard-01'), { events: [] });
  assert.equal(seen.events.length, 1);
  assert.ok(seen.events[0].items.some((x) => x.conv === mail.conv));

  // 3) runnerTurn 标记：Runner prompt 置 true，Stop 归 false；人类 prompt 也是 false
  runHookSubprocess({ dataDir, stateDir, input: { hook_event_name: 'UserPromptSubmit', session_id: 'sess-guard-01', prompt: '<!-- bridge-runner-prompt -->\n...' } });
  assert.equal(readJsonSafe(activityFile(stateDir, 'sess-guard-01'), {}).runnerTurn, true);
  runHookSubprocess({ dataDir, stateDir, input: { hook_event_name: 'Stop', session_id: 'sess-guard-01' } });
  assert.equal(readJsonSafe(activityFile(stateDir, 'sess-guard-01'), {}).turnActive, false);
  runHookSubprocess({ dataDir, stateDir, input: { hook_event_name: 'UserPromptSubmit', session_id: 'sess-guard-01', prompt: '人工插一句话' } });
  const humanAct = readJsonSafe(activityFile(stateDir, 'sess-guard-01'), {});
  assert.equal(humanAct.turnActive, true);
  assert.equal(humanAct.runnerTurn, false);
});

test('中断恢复的边界回归：上一轮 Runner 残留的 turnActive(runnerTurn=true) 与它读 show 的 seen 记录不会卡死或误撤单', { timeout: 30000 }, async (t) => {
  const dataDir = setupBridge();
  const stateDir = stateDirFor(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  const sessionId = 'sess-crash-guard';
  const mail = mkMail(dataDir, { subject: '崩溃后绝不能丢的信' });
  // Simulate on-disk leftovers of a Runner that was SIGKILLed while its AI had just run `bridge show`
  atomicWriteJson(activityFile(stateDir, sessionId), { turnActive: true, runnerTurn: true, updatedAt: Date.now() });
  atomicWriteJson(seenFile(stateDir, sessionId), { events: [{ at: Date.now(), agent: 'workbuddy', items: [{ conv: mail.conv, ver: 1 }], via: 'show' }] });
  atomicWriteJson(ledgerFile(stateDir), {
    items: {
      [`workbuddy:${mail.conv}@v1`]: {
        key: `workbuddy:${mail.conv}@v1`, agent: 'workbuddy', conv: mail.conv, ver: 1, sessionId,
        kind: 'task', from: 'sender', subject: mail.subject, project: 'agent-bridge', branch: 'main', task: 't1', status: 'running', attempts: 1,
        queuedAt: Date.now() - 5000, updatedAt: Date.now(),
      },
    },
  });

  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog));
  t.after(async () => { await runner.close(); });
  assert.equal(runner._childEnv('workbuddy', runner.cfg()).BRIDGE_TRIGGER_RUNNER_CHILD, '1');
  assert.equal(path.basename(runner._childEnv('workbuddy', runner.cfg()).CODEBUDDY_CONFIG_DIR), '.workbuddy', '会话存储目录必须指向 .workbuddy 而非默认 .codebuddy');
  assert.equal(readJsonSafe(activityFile(stateDir, sessionId), {}).turnActive, false, '重启后应清掉已死 Runner 的残留 runnerTurn');

  try {
    await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'done', 15000, 'recovered item replied & done');
  } catch (e) {
    throw new Error(`${e.message}\nledger=${JSON.stringify(getLedger(dataDir))}\nmockLog=${JSON.stringify(readMockLog(mockLog))}`);
  }
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);
  const calls = readMockLog(mockLog);
  assert.ok(calls.length >= 1);
  assert.equal(calls[0].resume, sessionId);
});

test('CLI 退出码为 0 但 stderr 报 No conversation found with session ID：识别为会话不存在、不重试直接挂起', { timeout: 20000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  const behaviorFile = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(behaviorFile, JSON.stringify({ mode: 'no-session-zero-exit' }));
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = behaviorFile;
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const sessionId = 'sess-missing-exit0';
  const mail = mkMail(dataDir, { subject: '会话不存在的零退出码测试' });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'failed', 10000, 'failed immediately');
  const it = getLedger(dataDir)[`workbuddy:${mail.conv}@v1`];
  assert.equal(it.attempts, 1, '会话不存在应直接 failed 不进入指数退避重试');
  assert.ok(it.lastError.includes('目标 sessionId 不存在'));
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, 'bridge 未读必须保留');
});

test('Runner 独立认证环境：使用 Runner 专属 auth 文件、剥离桌面加密/交接环境变量，未登录时不启动 CLI 直接挂起', { timeout: 20000 }, async (t) => {
  const dataDir = setupBridge();
  const stateDir = stateDirFor(dataDir);
  const sessionId = 'sess-auth-preflight';
  const mail = mkMail(dataDir, { subject: '未登录预检测试' });
  process.env.WORKBUDDY_AT_REST_ENCRYPTION = '1';
  process.env.CODEBUDDY_AUTH_TOKEN = 'inherited-token-should-be-stripped';
  t.after(() => { delete process.env.WORKBUDDY_AT_REST_ENCRYPTION; delete process.env.CODEBUDDY_AUTH_TOKEN; });

  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog), { seedAuth: false });
  t.after(async () => { await runner.close(); });

  const env = runner._childEnv('workbuddy', runner.cfg());
  assert.equal(env.CODEBUDDY_AUTH_FILE_PATH, path.join(stateDir, 'auth', 'workbuddy-trigger.info'));
  assert.equal(env.WORKBUDDY_AT_REST_ENCRYPTION, undefined, '必须剔除 WORKBUDDY_AT_REST_ENCRYPTION 保持 standalone 明文模式');
  assert.equal(env.CODEBUDDY_AUTH_TOKEN, undefined, '必须剔除继承来的 CODEBUDDY_AUTH_TOKEN 避免绕过独立登录态');
  assert.equal(path.basename(env.CODEBUDDY_CONFIG_DIR), '.workbuddy');

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'failed', 10000, 'preflight marks failed');
  const it = getLedger(dataDir)[`workbuddy:${mail.conv}@v1`];
  assert.equal(it.attempts, 1);
  assert.match(it.lastError, /login-standalone\.mjs/);
  assert.equal(readMockLog(mockLog).length, 0, '认证文件缺失时不应浪费子进程调用');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, '未处理邮件必须保留 bridge 未读');
});

test('CLI 退出码为 0 但 stderr 报 Authentication required：识别为登录态硬错误，不重试直接 failed 并提示登录脚本', { timeout: 20000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  const behaviorFile = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(behaviorFile, JSON.stringify({ mode: 'auth-required-zero-exit' }));
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = behaviorFile;
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const sessionId = 'sess-auth-exit0';
  const mail = mkMail(dataDir, { subject: '登录失效零退出码测试' });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'failed', 10000, 'auth-required failed immediately');
  const it = getLedger(dataDir)[`workbuddy:${mail.conv}@v1`];
  assert.equal(it.attempts, 1, 'Authentication required 不应进入 3 次空转重试');
  assert.match(it.lastError, /login-standalone\.mjs/);
  assert.equal(readMockLog(mockLog).length, 1, 'CLI 只被调用一次');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, 'bridge 未读必须保留');
});

test('误判回归：--output-format json 数组含历史中的 session not found / Authentication required 字样，但 result 成功 → 必须正常回信', { timeout: 20000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  const behaviorFile = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(behaviorFile, JSON.stringify({ mode: 'history-pollution-success' }));
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = behaviorFile;
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const mail = mkMail(dataDir, { subject: '历史污染误判回归' });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-pollution-ok', mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'done', 15000, 'item done despite error words in history');
  assert.equal(eventsWithMarker(dataDir, `bridge-auto:workbuddy:${mail.conv}@v1`).length, 1);
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);
});

test('误判回归：exit 0 但顶层 result.is_error=true 报 No conversation found → 仍识别为会话不存在不重试', { timeout: 20000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  const behaviorFile = path.join(mockDir, 'behavior.json');
  fs.writeFileSync(behaviorFile, JSON.stringify({ mode: 'session-missing-in-result-array' }));
  process.env.MOCK_LOG_FILE = mockLog;
  process.env.MOCK_BEHAVIOR_FILE = behaviorFile;
  t.after(() => { delete process.env.MOCK_LOG_FILE; delete process.env.MOCK_BEHAVIOR_FILE; });

  const mail = mkMail(dataDir, { subject: 'result数组中的会话不存在' });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, 'sess-missing-arr', mockCli, mockLog));
  t.after(async () => { await runner.close(); });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'failed', 10000, 'failed once from result error entry');
  assert.equal(getLedger(dataDir)[`workbuddy:${mail.conv}@v1`].attempts, 1);
  assert.equal(readMockLog(mockLog).length, 1);
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1);
});

test('模型跟随：默认自动取会话最近一次使用的模型传给 --model（避免把 GUI 的 kimi 切回默认 flash 模型）；显式 model 配置优先', async (t) => {
  const fakeHome = tmp();
  const cfgDir = path.join(fakeHome, '.workbuddy');
  const slugDir = path.join(cfgDir, 'projects', 'h-test-project');
  fs.mkdirSync(slugDir, { recursive: true });
  const sessionId = 'sess-model-follow-01';
  const jsonl = [
    JSON.stringify({ type: 'session-meta', sessionId, meta: { label: 'ignore-me' } }),
    JSON.stringify({ type: 'message', role: 'assistant', providerData: { requestModelId: 'hy4.1-flash', model: 'hy4.1-flash-free', usage: { inputTokens: 10 } } }),
    JSON.stringify({ type: 'message', role: 'assistant', providerData: { agent: 'compact', model: 'compact-model' } }),
    JSON.stringify({ type: 'message', role: 'assistant', providerData: { requestModelId: 'kimi-k3.2-flash', model: 'kimi-k3.2-flash-real', usage: { inputTokens: 20 } } }),
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(slugDir, `${sessionId}.jsonl`), jsonl, 'utf8');

  const prevCfgDir = process.env.CODEBUDDY_CONFIG_DIR;
  process.env.CODEBUDDY_CONFIG_DIR = cfgDir;
  t.after(() => {
    if (prevCfgDir === undefined) delete process.env.CODEBUDDY_CONFIG_DIR;
    else process.env.CODEBUDDY_CONFIG_DIR = prevCfgDir;
  });

  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const runner = new TriggerRunner({ dataDir, port: 0 });
  const cfg = baseCfg(0, sessionId, mockCli, path.join(mockDir, 'log.jsonl'), { model: null });
  const { args: autoArgs } = runner._cliInvocation('prompt', sessionId, cfg);
  assert.equal(autoArgs[autoArgs.indexOf('--model') + 1], 'kimi-k3.2-flash', '应按官方 requestModelId 优先跟随会话最后使用的模型（跳过 compact 与 session-meta）');

  const { args: pinnedArgs } = runner._cliInvocation('prompt', sessionId, { ...cfg, model: 'glm-5.1' });
  assert.equal(pinnedArgs[pinnedArgs.indexOf('--model') + 1], 'glm-5.1', 'config.json 显式 model 应优先');

  // Unknown session → no --model flag (falls back to CLI default safely)
  const { args: unknownArgs } = runner._cliInvocation('prompt', 'sess-does-not-exist', cfg);
  assert.equal(unknownArgs.includes('--model'), false);
});

test('模型硬底线：strictModel 开启时无法确认会话上次模型则拒绝拉起 CLI（绝不回退默认模型换模型）；显式 route.model 可放行', { timeout: 20000 }, async (t) => {
  const fakeHome = tmp();
  const prevCfgDir = process.env.CODEBUDDY_CONFIG_DIR;
  process.env.CODEBUDDY_CONFIG_DIR = path.join(fakeHome, '.workbuddy'); // empty projects -> detect returns null
  t.after(() => {
    if (prevCfgDir === undefined) delete process.env.CODEBUDDY_CONFIG_DIR;
    else process.env.CODEBUDDY_CONFIG_DIR = prevCfgDir;
  });

  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  const sessionId = 'sess-strict-model';
  const mail1 = mkMail(dataDir, { subject: '未知模型严禁回退测试' });
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog, { requireSessionModel: true, model: null }));
  t.after(async () => { await runner.close(); });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail1.conv}@v1`]?.status === 'failed', 10000, 'blocked without known model');
  const it1 = getLedger(dataDir)[`workbuddy:${mail1.conv}@v1`];
  assert.equal(it1.attempts, 1, '模型硬错误不应重试');
  assert.match(it1.lastError, /拒绝回退到 CLI 默认模型/);
  assert.equal(readMockLog(mockLog).length, 0, '未确认模型时绝不应启动子 CLI');

  // Route-level explicit model override lets the specialist run with its pinned model
  const cfgWithRouteModel = loadConfig(stateDirFor(dataDir));
  cfgWithRouteModel.routes.workbuddy = { ...cfgWithRouteModel.routes.workbuddy, model: 'kimi-k3.2-flash' };
  saveConfig(stateDirFor(dataDir), cfgWithRouteModel);
  const mail2 = mkMail(dataDir, { subject: '指定模型后正常放行' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail2.conv}@v1`]?.status === 'done', 15000, 'route.model allows run');
  const calls = readMockLog(mockLog);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'kimi-k3.2-flash');
});

test('角色档案与多平台隔离：路由级 allowedKinds/allowedTools 生效，非 workbuddy 平台的路由不由本插件处理', { timeout: 30000 }, async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  fs.writeFileSync(mockLog, '');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  installNotifierPlugin(dataDir);
  core.coreRegister(dataDir, { code: 'codexbot', name: 'Codex Bot', role: 'builder', platform: 'codex' });
  const base = baseCfg(0, 'sess-role-A', mockCli, mockLog, {
    routes: {
      workbuddy: { sessionId: 'sess-role-A', cwd: ROOT, enabled: true, platform: 'workbuddy', allowedKinds: ['question'], allowedTools: 'Bash,Read,mcp__demo__query' },
      codexbot: { sessionId: 'sess-codex-1', cwd: ROOT, enabled: true, platform: 'codex' },
    },
  });
  const runner = await startInProcessRunner(dataDir, base);
  t.after(async () => { await runner.close(); });

  const mTask = mkMail(dataDir, { to: ['workbuddy'], kind: 'task', subject: '路由级类型过滤 task' });
  const mQ = mkMail(dataDir, { to: ['workbuddy'], kind: 'question', subject: '路由级工具白名单 question' });
  const mCodex = mkMail(dataDir, { to: ['codexbot'], kind: 'task', subject: '发给 codex 平台的任务' });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${mQ.conv}@v1`]?.status === 'done', 20000, 'route question done');
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mTask.conv}@v1`]?.status === 'skipped', 10000, 'route task skipped');

  const l = getLedger(dataDir);
  assert.equal(l[`workbuddy:${mTask.conv}@v1`].skipReason, 'kind-filter');
  assert.ok(!Object.keys(l).some((k) => k.startsWith('codexbot:')), '本 WorkBuddy Runner 绝不应处理 platform=codex 路由的信');
  assert.equal(readMockLog(mockLog).length, 1);
  assert.equal(readMockLog(mockLog)[0].allowedTools, 'Bash,Read,mcp__demo__query', '路由级 allowedTools（含 MCP 工具）应传给子 CLI');
  assert.equal(unreadItems(dataDir, 'codexbot').length, 1, 'codex 的信必须原样保留给 codex 插件');
});

test('反馈面板与状态接口：Runner /status、Bridge /api/workbuddy-trigger/status、CLI status --json 与 watch --once 均返回一致的会话激活阶段与邮件状态', { timeout: 30000 }, async (t) => {
  const dataDir = setupBridge();
  installNotifierPlugin(dataDir);
  const mockDir = tmp();
  const mockCli = writeMockCli(mockDir);
  const mockLog = path.join(mockDir, 'calls.jsonl');
  process.env.MOCK_LOG_FILE = mockLog;
  t.after(() => { delete process.env.MOCK_LOG_FILE; });

  const sessionId = 'sess-feedback-board';
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, mockLog, {
    routes: { workbuddy: { sessionId, cwd: ROOT, enabled: true, label: '邮箱专家', model: 'kimi-k3.2-flash' } },
  }));
  t.after(async () => { await runner.close(); });

  const mail = mkMail(dataDir, { kind: 'question', subject: '反馈面板联动测试信' });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${mail.conv}@v1`]?.status === 'done', 15000, 'mail done for status test');

  // 1) Runner native GET /status
  const rs = await fetch(`http://127.0.0.1:${runner.port}/status`).then((r) => r.json());
  assert.equal(rs.ok, true);
  assert.equal(rs.runner.online, true);
  assert.ok(rs.routes[0].label === '邮箱专家' && typeof rs.routes[0].phase === 'string');
  assert.equal(rs.items.find((x) => x.conv === mail.conv)?.status, 'done');

  // 2) Bridge HTTP API GET /api/workbuddy-trigger/status
  const { startServer } = await import('../bin/serve.mjs');
  const srv = await startServer({ dir: dataDir, port: 0, host: '127.0.0.1' });
  t.after(async () => { await srv.close(); });
  const br = await fetch(`${srv.url.replace(/\/$/, '')}/api/workbuddy-trigger/status`).then((r) => r.json());
  assert.equal(br.ok, true);
  assert.equal(br.routes[0].sessionId, sessionId);
  assert.equal(br.items.find((x) => x.conv === mail.conv)?.status, 'done');
  assert.equal(br.items.find((x) => x.conv === mail.conv)?.model, 'kimi-k3.2-flash', '台账项应记录实际使用的模型供面板展示');

  // 3) CLI status --json & watch --once subprocesses
  const cliPath = path.join(PLUGIN_DIR, 'cli.mjs');
  const jOut = spawnSync(process.execPath, [cliPath, 'status', '--json', '--dir', dataDir], { encoding: 'utf8' });
  assert.equal(jOut.status, 0, jOut.stderr);
  const jDoc = JSON.parse(jOut.stdout);
  assert.ok(jDoc.routes.length === 1 && jDoc.items.some((x) => x.conv === mail.conv));

  const wOut = spawnSync(process.execPath, [cliPath, 'watch', '--once', '--dir', dataDir], { encoding: 'utf8' });
  assert.equal(wOut.status, 0, wOut.stderr);
  assert.match(wOut.stdout, /角色与会话状态/);
  assert.match(wOut.stdout, /邮箱专家/);
  assert.ok(wOut.stdout.includes('反馈面板联动测试信') || wOut.stdout.includes('已回信确认'));

  // 4) Route offline state is derived when Runner is down (buildTriggerStatus with probeHealth=false and offline)
  const { buildTriggerStatus } = await import('../examples/plugins/workbuddy-trigger/src/status.mjs');
  const offSt = await buildTriggerStatus(dataDir, { probeHealth: false });
  assert.equal(offSt.routes[0].phase, 'offline');
});

test('bridge trigger 集成进主 CLI：bind/config/retry/status --json/watch --once/help 通过 run() 注入 io 全部走通', async (t) => {
  const dataDir = setupBridge();
  const call = async (args, opts = {}) => {
    let stdout = '';
    let stderr = '';
    const fullArgs = args.includes('--dir') ? args : [...args, '--dir', dataDir];
    const r = await bridgeRun(fullArgs, { ...opts, stdout: (s) => { stdout += String(s); }, stderr: (s) => { stderr += String(s); } });
    return { code: r.code, ok: r.ok, stdout, stderr, data: r.data };
  };

  // 1) help topic & --help flag
  const h1 = await call(['help', 'trigger']);
  assert.equal(h1.code, 0);
  assert.match(h1.stdout, /trigger <status\|watch\|/);
  const hall = await call(['help', '--all']);
  assert.match(hall.stdout, /trigger <status/);

  // 2) bind with role options
  core.coreRegister(dataDir, { code: 'wb-role-test', name: 'Role', role: 'expert', platform: 'workbuddy' });
  const b = await call(['trigger', 'bind', 'wb-role-test', 'sess-trig-cli-01', '--model', 'kimi-k3.2-flash', '--tools', 'Bash,mcp__x__run', '--label', '测试角色']);
  assert.equal(b.code, 0, b.stderr);
  assert.match(b.stdout, /已绑定/);
  const cfgAfterBind = loadConfig(stateDirFor(dataDir));
  assert.equal(cfgAfterBind.routes['wb-role-test'].model, 'kimi-k3.2-flash');
  assert.equal(cfgAfterBind.routes['wb-role-test'].allowedTools, 'Bash,mcp__x__run');

  // 3) config --set with repeated --set options (array preservation)
  const cRes = await call(['trigger', 'config', '--set', 'allowedKinds=task,question,info', '--set', 'model=follow']);
  assert.equal(cRes.code, 0, cRes.stderr);
  const cfgAfterSet = loadConfig(stateDirFor(dataDir));
  assert.deepEqual(cfgAfterSet.allowedKinds, ['task', 'question', 'info']);
  assert.equal(cfgAfterSet.model, null);

  // 4) retry failed items (by short id and --all-failed)
  const mail = mkMail(dataDir, { subject: '需要重试的失败信' });
  const lf = ledgerFile(stateDirFor(dataDir));
  const seed = readJsonSafe(lf, { items: {} });
  seed.items[`workbuddy:${mail.conv}@v1`] = {
    key: `workbuddy:${mail.conv}@v1`, agent: 'workbuddy', conv: mail.conv, ver: 1, sessionId: 'sess-trig-cli-01',
    kind: 'task', from: 'sender', subject: mail.subject, status: 'failed', attempts: 3, lastError: 'previous failure', updatedAt: Date.now(),
  };
  atomicWriteJson(lf, seed);
  const rById = await call(['trigger', 'retry', mail.conv.slice(-4)]);
  assert.equal(rById.code, 0, rById.stderr);
  assert.equal(getLedger(dataDir)[`workbuddy:${mail.conv}@v1`].status, 'pending');
  assert.equal(getLedger(dataDir)[`workbuddy:${mail.conv}@v1`].attempts, 0);

  // nothing left failed -> --all-failed returns usage error code 1
  const rNone = await call(['trigger', 'retry', '--all-failed']);
  assert.equal(rNone.code, 1);
  assert.match(rNone.stderr, /E_USAGE/);

  // 5) status --json parses cleanly and watch --once works via run() io
  const stJson = await call(['trigger', 'status', '--json']);
  assert.equal(stJson.code, 0, stJson.stderr);
  const parsed = JSON.parse(stJson.stdout);
  assert.ok(parsed.routes.length >= 1 && Array.isArray(parsed.items));

  const w = await call(['trigger', 'watch', '--once']);
  assert.equal(w.code, 0, w.stderr);
  assert.match(w.stdout, /角色与会话状态/);
});

test('route label: setRouteLabel + bridge trigger label renames and clears role label', async () => {
  const { setRouteLabel, loadConfig, stateDirFor } = await import('../examples/plugins/workbuddy-trigger/src/paths.mjs');
  const { mainCli } = await import('../examples/plugins/workbuddy-trigger/cli.mjs');
  const dataDir = setupBridge();
  const stateDir = stateDirFor(dataDir);
  saveConfig(stateDir, { ...loadConfig(stateDir), routes: { workbuddy: { sessionId: 'sess-label-1', cwd: ROOT } } });

  setRouteLabel(dataDir, 'workbuddy', '前端专家');
  assert.equal(loadConfig(stateDir).routes.workbuddy.label, '前端专家');

  const lines = [];
  const io = { stdout(s) { lines.push(s); }, stderr() {} };
  await mainCli(['label', 'workbuddy', '后端专家'], { dataDir, io });
  assert.equal(loadConfig(stateDir).routes.workbuddy.label, '后端专家');

  assert.throws(() => setRouteLabel(dataDir, 'no-such-agent', 'x'), /未找到路由绑定/);
  await mainCli(['label', 'workbuddy', '--clear'], { dataDir, io });
  assert.equal(loadConfig(stateDir).routes.workbuddy.label, undefined);
});

test('极简信号模式 triggerMode=signal：提示词只传未读信号（不含主题/正文/JSON契约），子模型自读自回自 ack 后标 done 且外层不代发', async (t) => {
  const { buildSignalPrompt } = await import('../examples/plugins/workbuddy-trigger/src/runner.mjs');
  const { routeConfig: rc } = await import('../examples/plugins/workbuddy-trigger/src/paths.mjs');
  const dataDir = setupBridge();

  // Unit: default mode is signal, route-level override works, prompt carries zero mail context
  const defaultCfg = loadConfig(stateDirFor(dataDir));
  assert.equal(defaultCfg.triggerMode, 'signal');
  assert.equal(rc(defaultCfg, { triggerMode: 'json' }).triggerMode, 'json');
  assert.equal(rc(defaultCfg, { triggerMode: 'bogus' }).triggerMode, 'signal');
  const sp = buildSignalPrompt(path.join(ROOT, 'bin', 'bridge.mjs'), 'workbuddy', 2);
  assert.ok(sp.includes('<!-- bridge-runner-prompt -->'));
  assert.ok(sp.includes('2 unread'));
  assert.ok(!/replies|conv=|subject/i.test(sp), 'signal prompt must not contain JSON contract or mail manifest');

  // Hook must not inject extra unread context into Runner's own signal prompt
  const hookOut = runHookSubprocess({
    dataDir, stateDir: stateDirFor(dataDir),
    input: { hook_event_name: 'UserPromptSubmit', session_id: 'sess-signal-e2e', prompt: sp },
  });
  assert.equal(hookOut, '');

  const bridgeMjs = path.join(ROOT, 'bin', 'bridge.mjs');
  const mockDir = tmp();
  const mockCli = path.join(mockDir, 'signal-mock.mjs');
  const logFile = path.join(mockDir, 'prompts.log');
  fs.writeFileSync(mockCli, [
    "import fs from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    `const bridgeMjs = ${JSON.stringify(bridgeMjs)};`,
    `const prompt = process.argv[process.argv.indexOf('-p') + 1] || '';`,
    `fs.appendFileSync(${JSON.stringify(logFile)}, prompt + '\\n---\\n');`,
    "const b = (args) => execFileSync(process.execPath, [bridgeMjs, ...args], { encoding: 'utf8', env: process.env });",
    "const d = JSON.parse(b(['digest', '--agent', 'workbuddy', '--json', '--all', '--limit', '20']));",
    "for (const item of (d.items || []).filter((x) => x.unread)) {",
    "  b(['show', item.conv, '--full']);",
    `  b(['create', '--as', 'workbuddy', '--to', item.from, '--kind', 'report', '--reply-to', item.conv, '--subject', ('回复:' + item.subject).slice(0, 28), '--body', '子模型自主回信 ' + item.short, '--project', item.project || 'p', '--branch', item.branch || 'main', '--task', item.task || 't']);`,
    "  b(['ack', '--agent', 'workbuddy', '--conv', item.conv, '--ver', String(item.version)]);",
    "}",
    "process.stdout.write('plain text done, not json');",
  ].join('\n'), 'utf8');

  const sessionId = 'sess-signal-e2e';
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, logFile, { triggerMode: 'signal', pollIntervalMs: 300 }));
  t.after(async () => { await runner.close(); });

  const m1 = mkMail(dataDir, { subject: '机密主题Alpha' });
  const m2 = mkMail(dataDir, { subject: '机密主题Beta' });

  await waitFor(() => {
    const l = getLedger(dataDir);
    return l[`workbuddy:${m1.conv}@v1`]?.status === 'done' && l[`workbuddy:${m2.conv}@v1`]?.status === 'done';
  }, 15000, 'both signal mails done');

  const l = getLedger(dataDir);
  assert.equal(l[`workbuddy:${m1.conv}@v1`].note, 'self-acked');
  assert.equal(l[`workbuddy:${m2.conv}@v1`].note, 'self-acked');
  assert.equal(l[`workbuddy:${m1.conv}@v1`].replyConv || null, null, '外层不应代写 replyConv');

  // Child replied exactly once per mail, with its own body (no outer marker wrapper)
  const r1 = _internal.readState(dataDir).events.filter((e) => e.replyTo === m1.conv && e.from === 'workbuddy');
  const r2 = _internal.readState(dataDir).events.filter((e) => e.replyTo === m2.conv && e.from === 'workbuddy');
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 0);

  // Prompt log never leaked subjects or conv ids
  const loggedPrompts = fs.readFileSync(logFile, 'utf8');
  assert.ok(!loggedPrompts.includes('机密主题Alpha') && !loggedPrompts.includes('机密主题Beta'));
  assert.ok(!loggedPrompts.includes(m1.conv));
});

test('极简信号模式容错与退避：未 ack 的项按 maxAttempts 退避重试直至 failed；已自行 ack 的部分项立即 done 不重试；stdout 非 JSON 不判解析失败', async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = path.join(mockDir, 'signal-lazy-mock.mjs');
  const bridgeMjs = path.join(ROOT, 'bin', 'bridge.mjs');
  const counterFile = path.join(mockDir, 'count.txt');
  // Only acks the first mail on the very first run; never acks the second mail.
  fs.writeFileSync(mockCli, [
    "import fs from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    `const cf = ${JSON.stringify(counterFile)};`,
    "const n = (fs.existsSync(cf) ? Number(fs.readFileSync(cf, 'utf8')) : 0) + 1;",
    "fs.writeFileSync(cf, String(n));",
    `const bridgeMjs = ${JSON.stringify(bridgeMjs)};`,
    "const b = (args) => execFileSync(process.execPath, [bridgeMjs, ...args], { encoding: 'utf8', env: process.env });",
    "const d = JSON.parse(b(['digest', '--agent', 'workbuddy', '--json', '--limit', '20']));",
    "const unread = (d.items || []).filter((x) => x.unread);",
    "if (n === 1 && unread.length) {",
    "  b(['ack', '--agent', 'workbuddy', '--conv', unread[0].conv, '--ver', String(unread[0].version)]);",
    "}",
    "process.stdout.write('free-form answer without replies json');",
  ].join('\n'), 'utf8');

  const sessionId = 'sess-signal-retry';
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, null, {
    triggerMode: 'signal',
    pollIntervalMs: 300,
    maxAttempts: 2,
    retryBaseMs: 250,
  }));
  t.after(async () => { await runner.close(); });

  const mA = mkMail(dataDir, { subject: 'A' });
  const mB = mkMail(dataDir, { subject: 'B' });
  // Find which conv was acked on first run by sorting conv id (unread[0] order from digest)
  await waitFor(() => {
    const l = getLedger(dataDir);
    const statuses = [l[`workbuddy:${mA.conv}@v1`], l[`workbuddy:${mB.conv}@v1`]];
    return statuses.some((x) => x && x.status === 'failed') && statuses.some((x) => x && x.status === 'done');
  }, 15000, 'one done one failed after maxAttempts');

  const l = getLedger(dataDir);
  const doneItem = [l[`workbuddy:${mA.conv}@v1`], l[`workbuddy:${mB.conv}@v1`]].find((x) => x.status === 'done');
  const failedItem = [l[`workbuddy:${mA.conv}@v1`], l[`workbuddy:${mB.conv}@v1`]].find((x) => x.status === 'failed');
  assert.equal(doneItem.note, 'self-acked');
  assert.equal(doneItem.attempts, 0, '首轮已自行 ack 的项 attempts 不应增加');
  assert.equal(failedItem.attempts, 2);
  assert.match(failedItem.lastError, /仍未 ack/);
  // Outer never created a reply for either item
  const replies = _internal.readState(dataDir).events.filter((e) => e.from === 'workbuddy' && e.replyTo);
  assert.equal(replies.length, 0);
});

test('trigger config --set triggerMode 与 bind --trigger-mode 校验与生效', async () => {
  const dataDir = setupBridge();
  const io = { stdout() {}, stderr() {} };
  const ctx = { dataDir, io };
  await mainCli(['config', '--set', 'triggerMode=signal'], ctx);
  assert.equal(loadConfig(stateDirFor(dataDir)).triggerMode, 'signal');
  await assert.rejects(mainCli(['config', '--set', 'triggerMode=bad'], ctx), /triggerMode/);
  await mainCli(['bind', 'workbuddy', 'sess-tm-route-01', '--trigger-mode', 'json'], ctx);
  assert.equal(loadConfig(stateDirFor(dataDir)).routes.workbuddy.triggerMode, 'json');
  await assert.rejects(mainCli(['bind', 'workbuddy', 'sess-tm-route-01', '--trigger-mode', 'bad'], ctx), /--trigger-mode/);
});

test('headless=false 关闭无头模式：绝不拉起子 CLI，未读留在 bridge 由 Hook 在人工发话时提醒；外部 ack 标 done；重新开启后恢复拉起', async (t) => {
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = path.join(mockDir, 'should-not-run.mjs');
  const mockLog = path.join(mockDir, 'calls.log');
  const bridgeMjs = path.join(ROOT, 'bin', 'bridge.mjs');
  fs.writeFileSync(mockCli, [
    "import fs from 'node:fs';",
    "import { execFileSync } from 'node:child_process';",
    `const logFile = ${JSON.stringify(mockLog)};`,
    "fs.appendFileSync(logFile, 'run|');",
    `const bridgeMjs = ${JSON.stringify(bridgeMjs)};`,
    "const b = (args) => execFileSync(process.execPath, [bridgeMjs, ...args], { encoding: 'utf8', env: process.env });",
    "const d = JSON.parse(b(['digest', '--agent', 'workbuddy', '--json', '--limit', '20']));",
    "for (const x of (d.items || []).filter((i) => i.unread)) b(['ack', '--agent', 'workbuddy', '--conv', x.conv, '--ver', String(x.version)]);",
    "process.stdout.write('self acked');",
  ].join('\n'), 'utf8');

  const sessionId = 'sess-headless-off';
  const cfg = baseCfg(0, sessionId, mockCli, mockLog, { headless: false, triggerMode: 'signal', pollIntervalMs: 250 });
  const runner = await startInProcessRunner(dataDir, cfg);
  t.after(async () => { await runner.close(); });

  const m1 = mkMail(dataDir, { subject: '无头关闭不应拉起' });
  // Give Runner several poll cycles to (incorrectly) launch if the flag is ignored
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(fs.existsSync(mockLog) ? readMockLog(mockLog).length : 0, 0, 'headless=false 时绝不能拉起子 CLI');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, '邮件应保持未读');
  const ledgerBefore = getLedger(dataDir)[`workbuddy:${m1.conv}@v1`];
  assert.equal(ledgerBefore.status, 'pending');

  const st = (await (await fetch(`http://127.0.0.1:${runner.port}/status`)).json());
  assert.equal(st.headless, false);
  assert.equal(st.routes[0].headless, false);
  const { derivePhase, PHASE_LABELS } = await import('../examples/plugins/workbuddy-trigger/src/status.mjs');
  assert.equal(derivePhase({ route: { sessionId }, runner: { online: true, activeSessions: [] }, activity: null, staleBusyMs: 60000, nowMs: Date.now(), headless: false }), 'hook-only');
  assert.equal(PHASE_LABELS['hook-only'], '无头已关·发话时提醒');

  // Hook still reminds the human's desktop session about unread mail when they submit a prompt
  const hookOut = runHookSubprocess({
    dataDir, stateDir: stateDirFor(dataDir),
    input: { hook_event_name: 'UserPromptSubmit', session_id: sessionId, prompt: '我来看看邮件' },
  });
  const parsedHook = JSON.parse(hookOut);
  assert.ok(parsedHook.hookSpecificOutput.additionalContext.includes('无头关闭不应拉起'));

  // Finish simulated human turn so busy-tracking does not hold the next batch
  runHookSubprocess({
    dataDir, stateDir: stateDirFor(dataDir),
    input: { hook_event_name: 'Stop', session_id: sessionId },
  });

  // Self-read via bridge show after Hook reminder is the INTENDED flow in headless=false:
  // it must NOT cancel the item and must NOT auto-ack on behalf of the agent.
  runHookSubprocess({
    dataDir, stateDir: stateDirFor(dataDir),
    input: { hook_event_name: 'PostToolUse', session_id: sessionId, tool_name: 'Bash', tool_input: { command: `node "H:/agent-bridge/bin/bridge.mjs" show ${m1.conv} --full` } },
  });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(getLedger(dataDir)[`workbuddy:${m1.conv}@v1`].status, 'pending', 'headless=false 下自读不撤单');
  assert.equal(unreadItems(dataDir, 'workbuddy').length, 1, 'headless=false 下未自行 ack 前不能提前消未读');

  // External ack (user handled it in desktop session) settles pending item to done
  core.coreAck(dataDir, { agent: 'workbuddy', convInput: m1.conv, ver: 1 });
  await waitFor(() => getLedger(dataDir)[`workbuddy:${m1.conv}@v1`]?.status === 'done', 5000, 'external ack settles pending item');

  // Re-enable headless -> next mail wakes the mock CLI again
  const { setHeadless } = await import('../examples/plugins/workbuddy-trigger/src/paths.mjs');
  setHeadless(dataDir, true);
  const m2 = mkMail(dataDir, { subject: '重新开启无头' });
  try {
    await waitFor(() => getLedger(dataDir)[`workbuddy:${m2.conv}@v1`]?.status === 'done', 15000, 're-enabled headless processes new mail');
  } catch (e) {
    throw new Error(`${e.message} | ledger=${JSON.stringify(Object.values(getLedger(dataDir)).map((i) => ({ c: i.conv.slice(-4), s: i.status, err: i.lastError, att: i.attempts })))}`);
  }
});

test('stream-json 实时流：toLiveEntries 提取思考/工具/返回，parseRepliesFromStdout 兼容 NDJSON，直播文件与状态接口实时可读', async (t) => {
  const { toLiveEntries, parseRepliesFromStdout } = await import('../examples/plugins/workbuddy-trigger/src/runner.mjs');
  const { buildTriggerStatus } = await import('../examples/plugins/workbuddy-trigger/src/status.mjs');

  const toolEvents = toLiveEntries({ type: 'assistant', message: { content: [
    { type: 'thinking', thinking: '先读一下未读邮件' },
    { type: 'tool_use', name: 'Bash', input: { command: 'bridge digest --agent workbuddy' } },
  ] } });
  assert.equal(toolEvents.length, 2);
  assert.equal(toolEvents[0].kind, 'thinking');
  assert.equal(toolEvents[1].kind, 'tool');
  assert.match(toolEvents[1].text, /bridge digest/);
  assert.equal(toLiveEntries({ type: 'system', subtype: 'usage_update' }).length, 0, 'usage_update 噪音不刷屏');
  const resEntries = toLiveEntries({ type: 'result', subtype: 'success', is_error: false, result: '完成', duration_ms: 1234 });
  assert.equal(resEntries[0].kind, 'result');

  const ndjson = [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '处理中' }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ replies: [{ conv: 'abcd', subject: 's', body: 'b' }] }) }),
  ].join('\n');
  const pr = parseRepliesFromStdout(ndjson);
  assert.equal(pr.ok, true, JSON.stringify(pr));
  assert.equal(pr.replies[0].body, 'b');

  // E2E: stream-json mock emits NDJSON progressively and self-acks via bridge; status.live exposes steps
  const dataDir = setupBridge();
  const mockDir = tmp();
  const mockCli = path.join(mockDir, 'stream-mock.mjs');
  const bridgeMjs = path.join(ROOT, 'bin', 'bridge.mjs');
  fs.writeFileSync(mockCli, [
    "import { execFileSync } from 'node:child_process';",
    "const sleep = (ms) => new Promise((r) => setTimeout(r, ms));",
    `const bridgeMjs = ${JSON.stringify(bridgeMjs)};`,
    "process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', model: 'mock-model' }) + '\\n');",
    "process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'LIVE-THINK-步骤一：查看未读' }] } }) + '\\n');",
    "await sleep(200);",
    "const b = (args) => execFileSync(process.execPath, [bridgeMjs, ...args], { encoding: 'utf8', env: process.env });",
    "const d = JSON.parse(b(['digest', '--agent', 'workbuddy', '--json']));",
    "for (const x of (d.items || []).filter((i) => i.unread)) b(['ack', '--agent', 'workbuddy', '--conv', x.conv, '--ver', String(x.version)]);",
    "process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'LIVE-DONE 已全部确认', duration_ms: 500 }) + '\\n');",
  ].join('\n'), 'utf8');

  const sessionId = 'sess-stream-live';
  const runner = await startInProcessRunner(dataDir, baseCfg(0, sessionId, mockCli, null, {
    triggerMode: 'signal',
    liveStream: true,
    pollIntervalMs: 250,
  }));
  t.after(async () => { await runner.close(); });
  const m1 = mkMail(dataDir, { subject: '直播流测试信' });

  await waitFor(() => getLedger(dataDir)[`workbuddy:${m1.conv}@v1`]?.status === 'done', 15000, 'signal batch with stream-json settles done');
  const st = await buildTriggerStatus(dataDir, { probeHealth: false });
  assert.ok(st.live, 'status.live should be present');
  assert.equal(st.live.batchId.length, 12);
  const texts = st.live.entries.map((e) => e.text).join('\n');
  assert.ok(texts.includes('LIVE-THINK-步骤一：查看未读'), 'live log contains thinking event: ' + texts);
  assert.ok(texts.includes('LIVE-DONE 已全部确认'), 'live log contains result event: ' + texts);
});

test('notify.cjs 自动拉起 Runner 时优先用源码仓库最新 runner.mjs（避免拉起 data/plugins 里过期的旧副本）', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const notifyMod = require('../examples/plugins/workbuddy-trigger/notify.cjs');
  // Repo data dir resolves to repo examples/.../src/runner.mjs
  const repoResolved = notifyMod.resolveRunnerScriptPath(path.join(ROOT, 'data', 'plugins', 'workbuddy-trigger'), path.join(ROOT, 'data'));
  assert.equal(repoResolved, path.join(ROOT, 'examples', 'plugins', 'workbuddy-trigger', 'src', 'runner.mjs'));
  // Standalone non-repo data dir falls back to installed plugin copy
  const iso = tmp();
  const pluginDir = path.join(iso, 'plugins', 'workbuddy-trigger');
  const fallback = notifyMod.resolveRunnerScriptPath(pluginDir, path.join(iso, 'data'));
  assert.equal(fallback, path.join(pluginDir, 'src', 'runner.mjs'));
});
