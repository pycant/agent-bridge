import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  stateDirFor,
  loadConfig,
  activityFile,
  seenFile,
  readJsonSafe,
  atomicWriteJson,
  findBridgeRoot,
} from './paths.mjs';
import { RUNNER_PROMPT_TAG } from './paths.mjs';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) { out[k] = argv[i + 1]; i += 1; } else out[k] = true;
    }
  }
  return out;
}

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(raw); } };
    const t = setTimeout(finish, 5000);
    if (t.unref) t.unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; });
    process.stdin.on('end', () => { clearTimeout(t); finish(); });
    process.stdin.on('error', () => { clearTimeout(t); finish(); });
  });
}

function findBoundAgent(routes, sessionId) {
  for (const [code, route] of Object.entries(routes || {})) {
    if (route && route.sessionId === sessionId && route.enabled !== false) return code;
  }
  return null;
}

function unreadBriefs(internal, state, agentCode) {
  const out = [];
  for (const c of state.convs.values()) {
    if (!c.latest || c.deleted) continue;
    if (!internal.addressedTo(c.latest, agentCode)) continue;
    if (c.latestVer <= internal.maxReadVer(state.readIdx, c.conv, agentCode)) continue;
    out.push({ conv: c.conv, ver: c.latestVer, from: c.latest.from, kind: c.latest.kind, subject: c.latest.subject });
  }
  out.sort((a, b) => b.ver - a.ver);
  return out;
}

function touchActivity(stateDir, sessionId, patch) {
  const file = activityFile(stateDir, sessionId);
  const cur = readJsonSafe(file, {});
  atomicWriteJson(file, { ...cur, ...patch, updatedAt: Date.now() });
}

function appendSeen(stateDir, sessionId, ev) {
  const file = seenFile(stateDir, sessionId);
  const doc = readJsonSafe(file, { events: [] });
  const events = Array.isArray(doc.events) ? doc.events : [];
  events.push(ev);
  while (events.length > 100) events.shift();
  atomicWriteJson(file, { events });
}

async function handle(input, opts) {
  const event = String(input.hook_event_name || input.event || '');
  const sessionId = String(input.session_id || '').trim();
  if (!sessionId) return '';

  const stateDir = opts.stateDir;
  const dataDir = opts.dataDir;
  const cfg = loadConfig(stateDir, opts.configOverrides || {});
  const agentForSession = findBoundAgent(cfg.routes, sessionId);

  if (event === 'SessionStart') {
    const knownFile = path.join(stateDir, 'known-sessions.json');
    const known = readJsonSafe(knownFile, { sessions: {} });
    if (!known.sessions || typeof known.sessions !== 'object') known.sessions = {};
    const prev = known.sessions[sessionId] || { firstSeenAt: Date.now() };
    known.sessions[sessionId] = { ...prev, sessionId, cwd: input.cwd || process.cwd(), lastSeenAt: Date.now(), boundAgent: agentForSession };
    atomicWriteJson(knownFile, known);
    touchActivity(stateDir, sessionId, { turnActive: false });
    return '';
  }

  if (event === 'UserPromptSubmit') {
    const prompt = String(input.prompt || '');
    const isRunnerPrompt = prompt.includes(RUNNER_PROMPT_TAG);
    touchActivity(stateDir, sessionId, {
      turnActive: true,
      runnerTurn: isRunnerPrompt,
      ...(isRunnerPrompt ? {} : { lastPromptAt: Date.now() }),
    });
    if (!agentForSession || isRunnerPrompt) return '';

    const { _internal } = await import(pathToFileURL(path.join(opts.bridgeRoot, 'bin', 'bridge.mjs')).href);
    const st = _internal.readState(dataDir);
    const ledger = readJsonSafe(path.join(stateDir, 'ledger.json'), { items: {} });
    const ledgerItems = Object.values((ledger && ledger.items) || {});
    const unread = unreadBriefs(_internal, st, agentForSession).filter((u) => {
      const inRun = ledgerItems.some((it) => it.conv === u.conv && it.ver === u.ver && ['running', 'drafted', 'sent'].includes(it.status));
      return !inRun;
    });
    if (!unread.length) return '';
    const lines = unread.slice(0, 10).map((u) => `- ${u.conv.slice(-4)} (${u.conv}) v${u.ver} [${u.kind}] ${u.from}: ${u.subject}`);
    const text = [
      `【bridge 未读提醒】本会话绑定的 bridge 身份是「${agentForSession}」，当前有 ${unread.length} 封未读邮件（以下是自动触发器尚未完成的条目）：`,
      ...lines,
      `如需处理：用 Bash 执行 node "${path.join(opts.bridgeRoot, 'bin', 'bridge.mjs')}" show <conv> --full 读全文；回信请用 create --as ${agentForSession} --reply-to <原conv>（回信标题≤30字，正文第一行结论，并保留 --project/--branch/--task 与原文一致），处理完成后执行 bridge ack --agent ${agentForSession} --conv <conv> --ver <版本号> 写已读回执。`,
    ].join('\n');
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } });
  }

  if (event === 'Stop') {
    if (agentForSession || fs.existsSync(activityFile(stateDir, sessionId))) {
      touchActivity(stateDir, sessionId, { turnActive: false, runnerTurn: false, lastStopAt: Date.now() });
    }
    return '';
  }

  if (event === 'PostToolUse') {
    // Never treat reads made by the Runner's own headless CLI turn as "user/agent self-served outside queue":
    // otherwise a crash right after `bridge show` would cancel the interrupted mail forever on restart,
    // and an exploratory `digest` inside a batch would silently drop other queued mails.
    if (process.env.BRIDGE_TRIGGER_RUNNER_CHILD === '1') return '';
    const toolName = String(input.tool_name || '');
    const ti = input.tool_input || {};
    let isBridgeRead = false;
    let cmd = '';

    if (toolName === 'Bash' || toolName === 'shell' || toolName === 'run_command') {
      cmd = String(ti.command || ti.cmd || '');
      if (cmd.includes('bridge') && /\b(digest|inbox|show)\b/.test(cmd)) isBridgeRead = true;
    } else if (/bridge|mcp/i.test(toolName) && /digest|show/i.test(toolName)) {
      isBridgeRead = true;
    }

    if (agentForSession) touchActivity(stateDir, sessionId, { lastBridgeTurnActivityAt: Date.now() });
    if (!isBridgeRead) return '';

    const { _internal } = await import(pathToFileURL(path.join(opts.bridgeRoot, 'bin', 'bridge.mjs')).href);
    const st = _internal.readState(dataDir);

    // Which agent identities did this read target?
    const agents = new Set();
    const reAgent = /--agent(?:=|\s+)["']?([a-z0-9-]{2,24})["']?/g;
    let m;
    while ((m = reAgent.exec(cmd)) !== null) agents.add(m[1]);
    if (!agents.size && agentForSession) agents.add(agentForSession);

    if (/\b(digest|inbox)\b/.test(cmd) || !cmd) {
      for (const ag of agents) {
        const items = unreadBriefs(_internal, st, ag).map((u) => ({ conv: u.conv, ver: u.ver }));
        if (items.length) appendSeen(stateDir, sessionId, { at: Date.now(), agent: ag, items, via: 'digest' });
      }
    } else if (/\bshow\b/.test(cmd)) {
      const mShow = cmd.match(/\bshow\s+["']?([a-zA-Z0-9-]{4,64})["']?/);
      const token = mShow ? mShow[1] : null;
      if (token) {
        for (const c of st.convs.values()) {
          if (c.conv === token || c.conv.endsWith(token)) {
            const targets = agents.size ? [...agents] : (agentForSession ? [agentForSession] : []);
            for (const ag of targets) {
              appendSeen(stateDir, sessionId, { at: Date.now(), agent: ag, items: [{ conv: c.conv, ver: c.latestVer }], via: 'show' });
            }
          }
        }
      }
    }
    return '';
  }

  return '';
}

export async function runHookCli(argv = process.argv.slice(2), env = process.env) {
  const a = parseArgs(argv);
  const dataDir = path.resolve(String(a.dir || env.BRIDGE_TRIGGER_DATA_DIR || env.BRIDGE_DIR || 'H:/agent-bridge/data'));
  const stateDir = env.BRIDGE_TRIGGER_STATE_DIR ? path.resolve(env.BRIDGE_TRIGGER_STATE_DIR) : (a['state-dir'] ? path.resolve(a['state-dir']) : stateDirFor(dataDir));
  const bridgeRoot = env.AGENT_BRIDGE_ROOT || findBridgeRoot(import.meta.dirname);
  const raw = await readStdin();
  let input = {};
  try { input = JSON.parse(raw || '{}'); } catch { input = {}; }
  return handle(input, { dataDir, stateDir, bridgeRoot });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runHookCli().then((out) => {
    if (out) process.stdout.write(`${out}\n`);
    process.exit(0);
  }).catch(() => {
    // Hooks must never break the user's conversation on internal error
    process.exit(0);
  });
}
