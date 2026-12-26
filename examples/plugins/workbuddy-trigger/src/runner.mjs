import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { buildTriggerStatus } from './status.mjs';
import {
  DEFAULTS,
  RUNNER_PROMPT_TAG,
  loadConfig,
  saveConfig,
  ledgerFile,
  activityFile,
  seenFile,
  stateDirFor,
  findBridgeRoot,
  atomicWriteJson,
  readJsonSafe,
  resolveBundledCliScript,
  runnerAuthFilePath,
  inspectRunnerAuth,
  detectLastSessionModel,
  routeConfig,
} from './paths.mjs';

const TERMINAL_STATUSES = new Set(['done', 'cancelled-self-read', 'skipped', 'superseded', 'failed']);

function now() {
  return Date.now();
}

function cIsDeletedOrMissing(st, convId) {
  const c = st.convs.get(convId);
  return !c || c.deleted;
}

function safeSubject(s, fallback) {
  const raw = String(s || fallback || '回复').replace(/\s+/g, ' ').trim() || '回复';
  return Array.from(raw).slice(0, 28).join('');
}

function keyOf(agent, conv, ver) {
  return `${agent}:${conv}@v${ver}`;
}

/** Extract a JSON object from mixed stdout (logs + json). */
export function extractJsonObject(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  try { const v = JSON.parse(s); if (v && typeof v === 'object') return v; } catch { /* try fallbacks */ }
  const lines = s.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith('{')) continue;
    try { const v = JSON.parse(line); if (v && typeof v === 'object') return v; } catch { /* next */ }
  }
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { const v = JSON.parse(s.slice(first, last + 1)); if (v && typeof v === 'object') return v; } catch { /* give up */ }
  }
  return null;
}


export function liveBatchFile(stateDir, batchId) {
  return path.join(path.resolve(stateDir), 'live', `${batchId}.jsonl`);
}

function clipText(v, max) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/** Convert one stream-json NDJSON line into compact human-readable live entries. */
export function toLiveEntries(ev) {
  if (!ev || typeof ev !== 'object') return [];
  if (ev.type === 'system') {
    if (ev.subtype === 'init') return [{ kind: 'status', text: `会话已连接${ev.model ? ' · ' + ev.model : ''}` }];
    return [];
  }
  if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
    const out = [];
    for (const b of ev.message.content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'thinking' && b.thinking) out.push({ kind: 'thinking', text: clipText(b.thinking, 600) });
      else if (b.type === 'text' && b.text) out.push({ kind: 'text', text: clipText(b.text, 1200) });
      else if (b.type === 'tool_use') {
        const inp = b.input || {};
        const cmd = inp.command || inp.cmd || inp.file_path || inp.path || inp.description || JSON.stringify(inp);
        out.push({ kind: 'tool', name: String(b.name || 'tool'), text: clipText(cmd, 360) });
      }
    }
    return out;
  }
  if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
    const out = [];
    for (const b of ev.message.content) {
      if (b && b.type === 'tool_result') {
        let c = b.content;
        if (Array.isArray(c)) c = c.map((x) => (x && typeof x.text === 'string' ? x.text : '')).filter(Boolean).join(' ');
        out.push({ kind: 'tool_result', text: clipText(c || (b.is_error ? 'ERROR' : '(ok)'), 500) });
      }
    }
    return out;
  }
  if (ev.type === 'result') {
    return [{
      kind: ev.is_error ? 'error' : 'result',
      text: clipText(ev.result || ev.error || (ev.is_error ? '执行出错' : '本轮结束'), 1000),
      durationMs: typeof ev.duration_ms === 'number' ? ev.duration_ms : undefined,
    }];
  }
  return [];
}

function appendLiveEntries(file, entries) {
  if (!entries || !entries.length) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) return;
    } catch { /* ignore stat race */ }
    const lines = entries.map((e) => JSON.stringify({ ts: now(), ...e })).join('\n') + '\n';
    fs.appendFileSync(file, lines, 'utf8');
  } catch { /* live log must never break batch execution */ }
}

export function parseRepliesFromStdout(stdout) {
  // stream-json NDJSON: find the last `type:"result"` line explicitly (its `result` string holds replies JSON)
  const linesRaw = String(stdout || '').split(/\r?\n/);
  for (let i = linesRaw.length - 1; i >= 0; i -= 1) {
    const ln = linesRaw[i].trim();
    if (!ln.startsWith('{') || !ln.includes('"result"')) continue;
    try {
      const obj = JSON.parse(ln);
      if (obj && obj.type === 'result' && typeof obj.result === 'string') {
        const inner = extractJsonObject(obj.result);
        if (inner && Array.isArray(inner.replies)) return { ok: true, replies: inner.replies };
      }
    } catch { /* next */ }
  }
  const outer = extractJsonObject(stdout);
  if (!outer) return { ok: false, error: 'stdout 中未解析到 JSON 结果' };
  if (Array.isArray(outer)) {
    for (let i = outer.length - 1; i >= 0; i -= 1) {
      const entry = outer[i];
      if (entry && typeof entry.result === 'string') {
        const innerFromArr = extractJsonObject(entry.result);
        if (innerFromArr && Array.isArray(innerFromArr.replies)) return { ok: true, replies: innerFromArr.replies };
      }
      if (entry && Array.isArray(entry.replies)) return { ok: true, replies: entry.replies };
    }
    return { ok: false, error: 'stdout 是 JSON 数组但未找到带 result 的结果项', rawResult: JSON.stringify(outer).slice(0, 500) };
  }
  if (Array.isArray(outer.replies)) return { ok: true, replies: outer.replies };
  const resultText = typeof outer.result === 'string'
    ? outer.result
    : (typeof outer.text === 'string' ? outer.text : JSON.stringify(outer));
  const inner = extractJsonObject(resultText);
  if (inner && Array.isArray(inner.replies)) return { ok: true, replies: inner.replies };
  return { ok: false, error: '结果 JSON 中缺少 replies 数组', rawResult: resultText.slice(0, 500) };
}

/**
 * Minimal wake signal: no mail subjects/senders/bodies are pushed into the model conversation.
 * The resumed agent already knows bridge; it runs `bridge digest`/`show` to read and replies/acks itself.
 */
export function buildSignalPrompt(bridgeMjsPath, agentCode, unreadCount) {
  void bridgeMjsPath;
  return [
    RUNNER_PROMPT_TAG,
    `Bridge: ${unreadCount} unread mail for agent "${agentCode}". Use bridge CLI yourself (bridge digest --agent ${agentCode}, bridge show, bridge create reply, bridge ack) to read and handle it. No JSON output required.`,
  ].join('\n');
}

export function buildBatchPrompt(bridgeMjsPath, agentCode, items) {
  const lines = items.map((it, idx) =>
    `${idx + 1}. conv=${it.conv} ver=${it.ver} from=${it.from} [${it.kind}] ${JSON.stringify(it.subject)}`);
  // Progressive disclosure: minimal instruction + compact manifest; full mail fetched via show only.
  return [
    RUNNER_PROMPT_TAG,
    `以 bridge 身份「${agentCode}」处理 ${items.length} 封邮件。回信与 ack 由外层统一执行，严禁自己执行 bridge create/ack/revise/delete。`,
    ...lines,
    `逐封用 Bash 执行 node "${bridgeMjsPath}" show <conv或短id> --full 读全文并完成任务（无需处理的给一句确认）。`,
    '只输出 JSON（无代码块/多余文字，每封一条）：{"replies":[{"conv":"<conv或短id>","subject":"≤25字","body":"结论开头"}]}',
  ].join('\n');
}

export class TriggerRunner {
  constructor(opts = {}) {
    this.dataDir = path.resolve(opts.dataDir || process.env.BRIDGE_DIR);
    if (!this.dataDir) throw new Error('dataDir is required');
    this.stateDir = opts.stateDir ? path.resolve(opts.stateDir) : stateDirFor(this.dataDir);
    const bridgeRoot = opts.bridgeRoot || process.env.AGENT_BRIDGE_ROOT || findBridgeRoot(import.meta.dirname);
    if (!bridgeRoot) throw new Error('找不到 agent-bridge 仓库根目录（缺少 bin/bridge.mjs）');
    this.bridgeRoot = bridgeRoot;
    this.bridgeMjsPath = path.join(bridgeRoot, 'bin', 'bridge.mjs');
    this.portOverride = opts.port;
    this.configOverrides = opts.configOverrides || {};
    this.logger = opts.logger || (() => {});

    this.ledger = readJsonSafe(ledgerFile(this.stateDir), { items: {} });
    if (!this.ledger || typeof this.ledger.items !== 'object') this.ledger = { items: {} };

    this.active = new Map(); // sessionId -> { child, items, startedAt }
    this.inFlight = new Set();
    this._outboxChain = Promise.resolve();
    this.server = null;
    this.port = null;
    this._closed = false;
  }

  _track(promise) {
    this.inFlight.add(promise);
    promise.then(
      () => this.inFlight.delete(promise),
      (e) => { this.inFlight.delete(promise); this.logger(`unhandled task error: ${e && e.message}`); },
    );
    return promise;
  }

  async _bridgeApi() {
    if (!this._api) {
      this._api = await import(pathToFileURL(this.bridgeMjsPath).href);
    }
    return this._api;
  }

  cfg() {
    return loadConfig(this.stateDir, this.configOverrides);
  }

  saveLedger() {
    atomicWriteJson(ledgerFile(this.stateDir), this.ledger);
  }

  async start() {
    // 1) Recover interrupted items from previous Runner process
    let changed = false;
    const cfg = this.cfg();
    for (const item of Object.values(this.ledger.items)) {
      if (item.status === 'running') {
        item.status = item.replyBody ? 'drafted' : 'pending';
        item.recoveredAt = now();
        item.minSelfReadAfter = now(); // ignore self-read snapshots from the interrupted pre-restart run
        item.updatedAt = now();
        changed = true;
      }
      if (item.status === 'pending' && cfg.routes[item.agent] && cfg.routes[item.agent].sessionId) {
        const sid = cfg.routes[item.agent].sessionId;
        if (item.sessionId !== sid) { item.sessionId = sid; changed = true; }
      }
    }
    if (changed) this.saveLedger();

    // Clear leftover runner-turn busy flags from a previously killed Runner (a fresh Runner has no live children).
    // Human turns have runnerTurn === false and are never cleared here.
    for (const route of Object.values(cfg.routes || {})) {
      if (route && route.sessionId) this._clearRunnerTurnFlag(route.sessionId);
    }

    // 2) Bind local HTTP endpoint (singleton per port)
    await this._listen();

    // 3) Outbox recovery (drafted / sent items that never needed more model work)
    await this.flushOutbox();

    // 4) Initial full reconcile + periodic fallback poll
    this.pollTimer = setInterval(() => {
      const c = this.cfg();
      this._track(this.reconcile()).catch((e) => this.logger(`poll error: ${e.message}`));
      void c;
    }, Number(cfg.pollIntervalMs || DEFAULTS.pollIntervalMs));
    this._track(this.reconcile()).catch((e) => this.logger(`initial reconcile error: ${e.message}`));

    // Prune very old terminal entries (30 days) once a day
    this.pruneTimer = setInterval(() => this._prune(), 24 * 60 * 60 * 1000);
    return this;
  }

  _prune() {
    const cutoff = now() - 30 * 24 * 60 * 60 * 1000;
    let dirty = false;
    for (const [k, it] of Object.entries(this.ledger.items)) {
      if (TERMINAL_STATUSES.has(it.status) && (it.updatedAt || 0) < cutoff) {
        delete this.ledger.items[k];
        dirty = true;
      }
    }
    if (dirty) this.saveLedger();
  }

  _listen() {
    const cfg = this.cfg();
    const port = this.portOverride !== undefined ? this.portOverride : cfg.port;
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/health') {
          const counts = {};
          for (const it of Object.values(this.ledger.items)) counts[it.status] = (counts[it.status] || 0) + 1;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, pid: process.pid, port: this.port, activeSessions: [...this.active.keys()], counts }));
          return;
        }
        if (req.method === 'GET' && req.url === '/status') {
          buildTriggerStatus(this.dataDir, { stateDir: this.stateDir, probeHealth: false }).then((st) => {
            st.runner = { ...st.runner, online: true, pid: process.pid, port: this.port, activeSessions: [...this.active.keys()] };
            for (const r of st.routes) {
              if (r.enabled && this.active.has(r.sessionId)) { r.phase = 'running'; r.phaseLabel = '后台已激活·处理中'; }
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(st));
          }).catch((e) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: e.message })); });
          return;
        }
        if (req.method === 'POST' && req.url === '/shutdown') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, shuttingDown: true }));
          setTimeout(() => {
            this.close({ killChildren: false }).then(() => process.exit(0));
          }, 50);
          return;
        }
        if (req.method === 'POST' && req.url === '/wake') {
          let body = '';
          req.on('data', (c) => { if (body.length < 65536) body += String(c); });
          req.on('end', () => {
            res.writeHead(202, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, accepted: true }));
            setTimeout(() => { this._track(this.reconcile()); }, 25);
          });
          return;
        }
        res.writeHead(404); res.end('not found');
      });
      srv.once('error', (e) => reject(e));
      srv.listen(port, '127.0.0.1', () => {
        this.server = srv;
        this.port = srv.address().port;
        resolve();
      });
    });
  }

  async close({ killChildren = true } = {}) {
    this._closed = true;
    clearInterval(this.pollTimer);
    clearInterval(this.pruneTimer);
    try {
      const pf = path.join(this.stateDir, 'runner.pid');
      if (fs.existsSync(pf) && fs.readFileSync(pf, 'utf8').trim() === String(process.pid)) fs.rmSync(pf, { force: true });
    } catch { /* ignore */ }
    if (this.server) await new Promise((r) => this.server.close(r));
    if (killChildren) {
      for (const run of this.active.values()) {
        try { run.child && run.child.kill('SIGKILL'); } catch { /* ignore */ }
      }
    }
  }

  async whenIdle(timeoutMs = 30000) {
    const t0 = now();
    for (;;) {
      // Flush microtasks so newly chained tasks register in inFlight
      await new Promise((r) => setTimeout(r, 30));
      if (this.inFlight.size === 0) {
        await new Promise((r) => setTimeout(r, 30));
        if (this.inFlight.size === 0) return true;
      }
      if (now() - t0 > timeoutMs) throw new Error(`whenIdle timed out after ${timeoutMs}ms`);
    }
  }

  async reconcile() {
    if (this._closed) return;
    if (this._reconcilePromise) {
      this._reconcileAgain = true;
      return this._reconcilePromise;
    }
    this._reconcilePromise = (async () => {
      do {
        this._reconcileAgain = false;
        await this._reconcileOnce();
      } while (this._reconcileAgain && !this._closed);
    })().finally(() => { this._reconcilePromise = null; });
    return this._track(this._reconcilePromise);
  }

  async _reconcileOnce() {
    const cfg = this.cfg();
    const { core, _internal } = await this._bridgeApi();
    const st = _internal.readState(this.dataDir);
    let dirty = false;

    for (const [agentCode, routeRaw] of Object.entries(cfg.routes)) {
      const route = routeRaw || {};
      if (route.enabled === false) continue;
      // Multi-platform route isolation: this plugin only drives WorkBuddy routes. Routes for
      // codex / claude-code / deepseek-harness are left to their own trigger plugins/Runners.
      if ((route.platform || 'workbuddy') !== 'workbuddy') continue;
      const unreadConvs = [];
      for (const c of st.convs.values()) {
        if (!c.latest || c.deleted) continue;
        if (!_internal.addressedTo(c.latest, agentCode)) continue;
        if (c.latestVer <= _internal.maxReadVer(st.readIdx, c.conv, agentCode)) continue;
        unreadConvs.push(c);
      }

      for (const c of unreadConvs) {
        const l = c.latest;
        const key = keyOf(agentCode, c.conv, c.latestVer);
        if (this.ledger.items[key]) continue;
        let status = 'pending';
        let skipReason = null;
        const rcfg = routeConfig(cfg, route);
        if (!rcfg.allowedKinds.includes(l.kind)) { status = 'skipped'; skipReason = 'kind-filter'; }
        else if (rcfg.allowedFrom.length && !rcfg.allowedFrom.includes(l.from)) { status = 'skipped'; skipReason = 'from-filter'; }
        this.ledger.items[key] = {
          key,
          agent: agentCode,
          sessionId: route.sessionId || null,
          conv: c.conv,
          ver: c.latestVer,
          from: l.from,
          kind: l.kind,
          priority: l.priority || 'normal',
          project: l.project || '',
          branch: l.branch || '',
          task: l.task || '',
          subject: l.subject || '',
          status,
          skipReason,
          queuedAt: now(),
          updatedAt: now(),
          attempts: 0,
          nextRetryAt: 0,
          replyBody: null,
          replyConv: null,
          marker: `bridge-auto:${agentCode}:${c.conv}@v${c.latestVer}`,
        };
        dirty = true;
      }

      // Pending-item lifecycle: external ack, superseded version, or self-read cancellation
      for (const item of Object.values(this.ledger.items)) {
        if (item.agent !== agentCode || item.status !== 'pending') continue;
        if (route.sessionId && item.sessionId !== route.sessionId) {
          item.sessionId = route.sessionId;
          dirty = true;
        }
        const c = st.convs.get(item.conv);
        if (!c || c.deleted) {
          item.status = 'done'; item.note = 'conv-deleted'; item.updatedAt = now(); dirty = true; continue;
        }
        if (item.ver <= _internal.maxReadVer(st.readIdx, item.conv, agentCode)) {
          item.status = 'done'; item.note = 'acked-externally'; item.updatedAt = now(); dirty = true; continue;
        }
        if (c.latestVer > item.ver) {
          // A newer version exists; the new conv@latestVer item was just created above.
          item.status = 'superseded'; item.supersededBy = c.latestVer; item.updatedAt = now(); dirty = true; continue;
        }
        // User rule: if Agent itself read this mail via bridge CLI during its own work, drop queued push forever.
        // Exception: when headless wake is OFF (hook-only mode), reading via `bridge show` after a Hook
        // reminder is the INTENDED main flow — do not cancel or pre-ack; keep pending until the agent acks.
        const itemHeadless = routeConfig(cfg, route).headless !== false;
        if (item.sessionId && itemHeadless && this.wasSelfRead(item)) {
          item.status = 'cancelled-self-read';
          item.cancelledAt = now();
          item.updatedAt = now();
          dirty = true;
        }
      }

      // Self-read cancelled items: ack for this agent cursor once so the mail stops
      // haunting the Hook / digest unread list forever (it was taken over by desktop human).
      for (const item of Object.values(this.ledger.items)) {
        if (item.agent !== agentCode || item.status !== 'cancelled-self-read' || item.selfReadAcked) continue;
        try {
          if (cIsDeletedOrMissing(_internal.readState(this.dataDir), item.conv) || item.ver <= _internal.maxReadVer(st.readIdx, item.conv, agentCode)) {
            item.selfReadAcked = true;
            if (!item.note) item.note = 'self-read-acked';
            dirty = true;
            continue;
          }
          core.coreAck(this.dataDir, { agent: agentCode, convInput: item.conv, ver: item.ver });
          item.selfReadAcked = true;
          if (!item.note) item.note = 'self-read-acked';
          item.updatedAt = now();
          dirty = true;
        } catch (e) {
          item.lastError = `自读撤单消未读失败: ${e.message}`;
          dirty = true;
        }
      }

      // Headless mode off: never spawn background CLI for this route. Mails remain pending
      // on bridge until the desktop session handles them (prompted by Hook on human prompt) or acks.
      if (routeConfig(cfg, route).headless === false) continue;

      // Launch batches for ready sessions (serial per sessionId, bounded global parallelism)
      if (!route.sessionId) continue;
      if (this.active.has(route.sessionId)) continue;
      if (this.isSessionTurnActive(route.sessionId, cfg)) continue;
      if (this.active.size >= Number(cfg.maxParallelSessions || DEFAULTS.maxParallelSessions)) continue;

      const ready = Object.values(this.ledger.items)
        .filter((it) => it.agent === agentCode && it.status === 'pending' && now() >= (it.nextRetryAt || 0))
        .sort((a, b) => a.queuedAt - b.queuedAt);
      if (ready.length) {
        this._track(this.runBatch(agentCode, route, ready, cfg)).catch((e) => {
          this.logger(`batch error (${agentCode}): ${e.message}`);
        });
        dirty = true; // runBatch synchronously flips statuses to running before first await
      }
    }

    if (dirty) this.saveLedger();
  }

  wasSelfRead(item) {
    const doc = readJsonSafe(seenFile(this.stateDir, item.sessionId), { events: [] });
    const events = Array.isArray(doc.events) ? doc.events : [];
    const minAt = Math.max(item.queuedAt - 1500, item.minSelfReadAfter || 0);
    for (const ev of events) {
      if (ev.agent !== item.agent) continue;
      if ((ev.at || 0) < minAt) continue; // read must happen after arrival (and after crash recovery) of this item
      if (Array.isArray(ev.items) && ev.items.some((e) => e.conv === item.conv && Number(e.ver) >= item.ver)) return true;
    }
    return false;
  }

  _clearRunnerTurnFlag(sessionId) {
    try {
      const file = activityFile(this.stateDir, sessionId);
      const doc = readJsonSafe(file, null);
      if (doc && doc.runnerTurn === true && doc.turnActive === true) {
        atomicWriteJson(file, { ...doc, turnActive: false, runnerTurn: false, updatedAt: now() });
      }
    } catch { /* best effort */ }
  }

  isSessionTurnActive(sessionId, cfg) {
    const doc = readJsonSafe(activityFile(this.stateDir, sessionId), null);
    if (!doc || doc.turnActive !== true) return false;
    const staleMs = Number(cfg.staleBusyMs || DEFAULTS.staleBusyMs);
    return now() - (doc.updatedAt || 0) < staleMs;
  }

  _configDir() {
    return process.env.CODEBUDDY_CONFIG_DIR || process.env.WORKBUDDY_CONFIG_DIR || path.join(os.homedir(), '.workbuddy');
  }

  _resolveModelForSession(sessionId, cfg) {
    if (cfg.model && String(cfg.model).trim()) return String(cfg.model).trim();
    try { return detectLastSessionModel(sessionId, this._configDir()); } catch { return null; }
  }

  _cliInvocation(prompt, sessionId, cfg) {
    const baseCmd = Array.isArray(cfg.cliCommand) && cfg.cliCommand.length
      ? [...cfg.cliCommand]
      : [process.execPath, resolveBundledCliScript(cfg)];
    const model = this._resolveModelForSession(sessionId, cfg);
    const tail = [
      '-p', prompt,
      '--resume', sessionId,
      ...(model ? ['--model', model] : []),
      '--output-format', cfg.liveStream !== false ? 'stream-json' : 'json',
      '--permission-mode', cfg.permissionMode || 'bypassPermissions',
      ...(cfg.allowedTools ? ['--allowedTools', String(cfg.allowedTools)] : []),
      '--max-turns', String(cfg.maxTurns || DEFAULTS.maxTurns),
      ...(Array.isArray(cfg.cliExtraArgs) ? cfg.cliExtraArgs : []),
    ];
    // HARD RULE: never create a new session or fork a session
    return { file: baseCmd[0], args: [...baseCmd.slice(1), ...tail] };
  }

  _childEnv(agentCode, cfg) {
    const env = {
      ...process.env,
      BRIDGE_DIR: this.dataDir,
      BRIDGE_AS: agentCode,
      BRIDGE_TRIGGER_STATE_DIR: this.stateDir,
      BRIDGE_TRIGGER_RUNNER_CHILD: '1',
      // Bind this child environment to a single bridge identity + session: bridge CLI
      // rejects any write (--as/--agent/--from) attempting another identity (E_FORBIDDEN).
      BRIDGE_BOUND_AGENT: agentCode,
      BRIDGE_BOUND_SESSION: String((cfg.routes && cfg.routes[agentCode] && cfg.routes[agentCode].sessionId) || ''),
      CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
      // Session storage home dir resolves ONLY via CODEBUDDY_CONFIG_DIR (default brand dir is ~/.codebuddy);
      // WorkBuddy desktop stores sessions under ~/.workbuddy. Keep both vars aligned to .workbuddy.
      CODEBUDDY_CONFIG_DIR: this._configDir(),
      WORKBUDDY_CONFIG_DIR: this._configDir(),
      // Runner's own plaintext auth file (not desktop's $wbEncrypted workbuddy-desktop.info)
      CODEBUDDY_AUTH_FILE_PATH: runnerAuthFilePath(this.stateDir, cfg),
    };
    // Ensure standalone credential mode (plaintext codec) so the Runner can read/refresh its own .info.
    // Never let inherited sidecar handoff / custom token vars override file auth.
    delete env.WORKBUDDY_AT_REST_ENCRYPTION;
    delete env.CODEBUDDY_AUTH_SNAPSHOT_PATH;
    delete env.CODEBUDDY_AUTH_TOKEN;
    try { fs.mkdirSync(path.dirname(env.CODEBUDDY_AUTH_FILE_PATH), { recursive: true }); } catch { /* ignore */ }
    return env;
  }

  _authLoginHint() {
    const script = fileURLToPath(new URL('../scripts/login-standalone.mjs', import.meta.url));
    return `请在普通 PowerShell 运行一次独立登录（自动打开浏览器授权，完成后自动退出）：node "${script}" --dir "${this.dataDir}"，完成后重启 Runner。`;
  }

  async runBatch(agentCode, route, items, cfgArg) {
    const sessionId = route.sessionId;
    const baseCfg = cfgArg || this.cfg();
    const cfg = routeConfig(baseCfg, route);
    if (cfg.headless === false) return;
    if (!sessionId || this.active.has(sessionId)) return;
    const batchId = crypto.randomBytes(6).toString('hex');
    const startedAt = now();
    for (const it of items) {
      it.status = 'running';
      it.batchId = batchId;
      it.startedAt = startedAt;
      it.updatedAt = startedAt;
    }
    this.saveLedger();

    const run = { sessionId, agentCode, items, startedAt, child: null, batchId };
    this.active.set(sessionId, run);

    try {
      const authPath = runnerAuthFilePath(this.stateDir, cfg);
      const authSt = inspectRunnerAuth(authPath);
      if (!authSt.ok) {
        const msg = `Runner 独立登录态不可用（${authSt.reason}；文件=${authPath}）。${this._authLoginHint()}`;
        this.logger(`batch preflight auth failed: ${authSt.code} ${authPath}`);
        for (const it of items) {
          it.attempts += 1;
          it.status = 'failed';
          it.lastError = msg;
          it.updatedAt = now();
        }
        this.saveLedger();
        return;
      }

      const signalMode = cfg.triggerMode !== 'json';
      const prompt = signalMode
        ? buildSignalPrompt(this.bridgeMjsPath, agentCode, items.length)
        : buildBatchPrompt(this.bridgeMjsPath, agentCode, items);
      const { file, args } = this._cliInvocation(prompt, sessionId, cfg);
      const modelIdx = args.indexOf('--model');
      const modelUsed = modelIdx >= 0 ? args[modelIdx + 1] : null;
      // HARD RULE: never silently change the session's model (e.g. Kimi -> default Hunyuan). Fail closed
      // rather than launch `--resume` without `--model` when we cannot confirm the previous model.
      if (!modelUsed && cfg.requireSessionModel !== false) {
        this.logger(`batch ${batchId} blocked: session model unknown, refusing to fall back to CLI default`);
        for (const it of items) {
          it.attempts += 1;
          it.status = 'failed';
          it.lastError = `未能确认会话 ${sessionId} 上次使用的模型（已拒绝回退到 CLI 默认模型，防止擅自换模型）。请在 config.json 的 routes.${agentCode}.model 或全局 model 显式指定模型后重置重试。`;
          it.updatedAt = now();
        }
        this.saveLedger();
        return;
      }
      const liveFile = liveBatchFile(this.stateDir, batchId);
      appendLiveEntries(liveFile, [{ kind: 'status', text: `批次 ${batchId.slice(0, 6)} 启动 · 模型 ${modelUsed || '会话默认'} · 处理 ${items.length} 封未读` }]);
      this.logger(`batch ${batchId} launching session=${sessionId} model=${modelUsed || '(cli-default)'}`);
      for (const it of items) { it.model = modelUsed || null; it.updatedAt = now(); }
      this.saveLedger();
      const timeoutMs = Number(cfg.taskTimeoutMs || DEFAULTS.taskTimeoutMs);
      const execRes = await new Promise((resolve) => {
        let child;
        try {
          child = spawn(file, args, {
            cwd: route.cwd || this.bridgeRoot || this.dataDir,
            env: this._childEnv(agentCode, cfg),
            shell: false,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        } catch (e) {
          resolve({ code: -1, stdout: '', stderr: String(e.message || e), timedOut: false });
          return;
        }
        run.child = child;
        let stdout = '';
        let stderr = '';
        let stdoutBuf = '';
        let timedOut = false;
        const drainLiveLines = (flush = false) => {
          const lines = stdoutBuf.split(/\r?\n/);
          const tail = lines.pop() || '';
          stdoutBuf = flush ? '' : tail;
          if (flush && tail.trim().startsWith('{')) { try { appendLiveEntries(liveFile, toLiveEntries(JSON.parse(tail.trim()))); } catch { /* ignore */ } }
          for (const ln of lines) {
            const t = ln.trim();
            if (!t.startsWith('{')) continue;
            try { appendLiveEntries(liveFile, toLiveEntries(JSON.parse(t))); } catch { /* partial/non-json line */ }
          }

        };
        child.stdout.on('data', (c) => {
          const str = String(c);
          if (stdout.length < 8 * 1024 * 1024) stdout += str;
          if (cfg.liveStream !== false) { stdoutBuf += str; drainLiveLines(false); }
        });
        child.stderr.on('data', (c) => { if (stderr.length < 2 * 1024 * 1024) stderr += String(c); });
        const timer = setTimeout(() => {
          timedOut = true;
          try { child.kill('SIGKILL'); } catch { /* ignore */ }
        }, timeoutMs);
        child.on('error', (e) => { stderr += `\nspawn error: ${e.message}`; });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (cfg.liveStream !== false) {
            drainLiveLines(true);

          }
          resolve({ code: code === null ? -1 : code, stdout, stderr, timedOut });
        });
      });

      // Persist full raw stdout/stderr of this batch for post-mortem diagnosis
      try {
        const runDir = path.join(this.stateDir, 'runs');
        fs.mkdirSync(runDir, { recursive: true });
        const outFile = path.join(runDir, `${batchId}.json`);
        atomicWriteJson(outFile, {
          batchId, agentCode, sessionId, startedAt, finishedAt: now(),
          code: execRes.code, timedOut: execRes.timedOut,
          stdout: execRes.stdout, stderr: execRes.stderr,
        });
        for (const it of items) it.lastRunFile = outFile;
        this.logger(`batch ${batchId} exit=${execRes.code} timedOut=${execRes.timedOut} stdoutLen=${execRes.stdout.length} stderrLen=${execRes.stderr.length} dump=${outFile}`);
      } catch (e) { this.logger(`write run dump failed: ${e.message}`); }

      // Release turn-active marker only if no newer human prompt arrived while we ran
      const actFile = activityFile(this.stateDir, sessionId);
      const curAct = readJsonSafe(actFile, {});
      if (!curAct.lastPromptAt || curAct.lastPromptAt <= startedAt) {
        atomicWriteJson(actFile, { ...curAct, turnActive: false, updatedAt: now(), lastRunnerFinishAt: now() });
      }

      // Parse success first: resumed-session stdout (--output-format json array) embeds full conversation
      // history, which may legitimately contain strings like "session not found" or "Authentication required".
      // Error classification must therefore NEVER scan successful stdout — only stderr and result.is_error payloads.
      const parsed = (!signalMode && !execRes.timedOut && execRes.code === 0)
        ? parseRepliesFromStdout(execRes.stdout)
        : (signalMode ? { ok: true } : { ok: false, error: `退出码=${execRes.code} timedOut=${execRes.timedOut}` });

      if (signalMode || !parsed.ok) {
        let resultEntryText = '';
        try {
          const arr = JSON.parse(execRes.stdout);
          if (Array.isArray(arr)) {
            const lastRes = [...arr].reverse().find((e) => e && e.type === 'result');
            if (lastRes) resultEntryText = `${lastRes.is_error ? 'ERROR ' : ''}${lastRes.result || lastRes.error || ''}`;
          } else if (arr && typeof arr.result === 'string') {
            resultEntryText = `${arr.is_error ? 'ERROR ' : ''}${arr.result}`;
          }
        } catch {
          // NDJSON stream-json fallback: last `type:"result"` line
          const lns = execRes.stdout.split(/\r?\n/);
          for (let i = lns.length - 1; i >= 0; i -= 1) {
            const ln = lns[i].trim();
            if (!ln.startsWith('{')) continue;
            try {
              const o = JSON.parse(ln);
              if (o && o.type === 'result') { resultEntryText = `${o.is_error ? 'ERROR ' : ''}${o.result || o.error || ''}`; break; }
            } catch { /* next */ }
          }
        }
        // Only include raw stdout in error scanning when it is small (standalone error text, not a full transcript array)
        const smallRawOut = execRes.stdout.trim().length > 0 && execRes.stdout.trim().length < 2000 ? execRes.stdout : '';
        const diagText = `${execRes.stderr}\n${resultEntryText}\n${smallRawOut}`;

        const sessionMissing = /no conversation found with session id|session[^\n]{0,80}(?:not found|does not exist|not exist|unknown session|不存在)|unknown session id/i.test(diagText);
        if (sessionMissing) {
          for (const it of items) {
            it.attempts += 1;
            it.status = 'failed';
            it.lastError = `目标 sessionId 不存在（已禁用 --resume-create-missing，绝不自动新建会话） | 错误输出: ${diagText.trim().slice(0, 300)}`;
            it.updatedAt = now();
          }
          this.saveLedger();
          return;
        }

        const authRequired = /Authentication required|Authentication failed|Please use \/login command/i.test(diagText);
        if (authRequired) {
          const tailErr = (execRes.stderr.trim() || resultEntryText.trim()).slice(-200);
          for (const it of items) {
            it.attempts += 1;
            it.status = 'failed';
            it.lastError = `Runner 独立登录态缺失或已失效，CLI 要求登录（不自动重试）。${this._authLoginHint()}${tailErr ? ` | 错误输出: ${tailErr}` : ''}`;
            it.updatedAt = now();
          }
          this.saveLedger();
          return;
        }

        if (signalMode) {
          await this._settleSignalBatch(items, execRes, timeoutMs, cfg);
          return;
        }

        if (execRes.timedOut || execRes.code !== 0) {
          const errSnippet = diagText.trim().slice(-600) || execRes.stdout.trim().slice(-400);
          const reason = execRes.timedOut
            ? `任务超时（>${timeoutMs}ms）被终止 | stderr/stdout: ${errSnippet}`
            : `CLI 退出码 ${execRes.code}: ${errSnippet}`;
          for (const it of items) this._failOrRetry(it, reason, cfg);
          this.saveLedger();
          return;
        }

        const tailOut = execRes.stdout.trim().slice(-500) || '(stdout为空)';
        const tailErr = execRes.stderr.trim().slice(-200);
        for (const it of items) this._failOrRetry(it, `解析模型输出失败: ${parsed.error} | stdout末尾: ${tailOut}${tailErr ? ` | stderr末尾: ${tailErr}` : ''}`, cfg);
        this.saveLedger();
        return;
      }

      const replies = parsed.replies || [];
      const usedReply = new Set();
      for (const it of items) {
        let match = replies.find((r, idx) => !usedReply.has(idx) && r && r.conv && (String(r.conv) === it.conv || it.conv.endsWith(String(r.conv))));
        if (match) {
          usedReply.add(replies.indexOf(match));
        } else if (items.length === 1 && replies.length === 1) {
          match = replies[0];
        }
        if (match && typeof match.body === 'string' && match.body.trim()) {
          it.replyBody = match.body.trim();
          it.replySubject = safeSubject(match.subject, `回复：${it.subject}`);
          it.status = 'drafted';
          it.updatedAt = now();
        } else {
          this._failOrRetry(it, '模型未返回该邮件的有效回信正文', cfg);
        }
      }
      this.saveLedger();
      await this.flushOutbox();
    } finally {
      this.active.delete(sessionId);
      this._clearRunnerTurnFlag(sessionId);
      // Drain any further items queued while we ran (respecting self-read / busy checks)
      if (!this._closed) {
        setTimeout(() => { this._track(this.reconcile()); }, 20);
      }
    }
  }

  /**
   * Signal-mode settlement: the woken session reads/replies/acks via bridge itself, so its own ack
   * cursor (or deletion) is the ground truth — never draft/create replies on its behalf, and never
   * fail a mail just because stdout was not JSON. Un-acked items retry with backoff up to maxAttempts.
   */
  async _settleSignalBatch(items, execRes, timeoutMs, cfg) {
    const { _internal } = await this._bridgeApi();
    const st = _internal.readState(this.dataDir);
    const cleanExit = !execRes.timedOut && execRes.code === 0;
    const tail = (execRes.stderr.trim() || execRes.stdout.trim()).slice(-300);
    for (const it of items) {
      const c = st.convs.get(it.conv);
      if (!c || c.deleted) {
        it.status = 'done'; it.note = 'conv-deleted'; it.lastError = null; it.doneAt = now(); it.updatedAt = now();
        continue;
      }
      if (it.ver <= _internal.maxReadVer(st.readIdx, it.conv, it.agent)) {
        it.status = 'done'; it.note = 'self-acked'; it.lastError = null; it.doneAt = now(); it.updatedAt = now();
        continue;
      }
      const reason = !cleanExit
        ? (execRes.timedOut
          ? `信号唤醒超时（>${timeoutMs}ms）且邮件仍未 ack | ${tail}`
          : `信号唤醒 CLI 退出码 ${execRes.code} 且邮件仍未 ack | ${tail}`)
        : '信号唤醒已结束但邮件仍未 ack（被唤醒方可能尚未处理完），退避后再次提醒';
      this._failOrRetry(it, reason, cfg);
    }
    this.saveLedger();
  }

  _failOrRetry(item, reason, cfg) {
    item.attempts = (item.attempts || 0) + 1;
    item.lastError = String(reason || 'unknown').slice(0, 1200);
    item.updatedAt = now();
    const maxAttempts = Number(cfg.maxAttempts || DEFAULTS.maxAttempts);
    if (item.attempts >= maxAttempts) {
      item.status = 'failed';
    } else {
      item.status = 'pending';
      const base = Number(cfg.retryBaseMs || DEFAULTS.retryBaseMs);
      item.nextRetryAt = now() + Math.min(base * (2 ** (item.attempts - 1)), 60000);
    }
  }

  /** Serialize outbox flushing so a drafted item can never be created twice concurrently. */
  flushOutbox() {
    this._outboxChain = this._outboxChain.then(() => this._doFlushOutbox()).catch((e) => {
      this.logger(`flushOutbox error: ${e.message}`);
    });
    return this._outboxChain;
  }

  async _doFlushOutbox() {
    const { core, _internal } = await this._bridgeApi();
    let dirty = false;

    // 1) Resume interrupted 'sent' items -> just ack, never re-create
    for (const item of Object.values(this.ledger.items)) {
      if (item.status !== 'sent') continue;
      try {
        const st = _internal.readState(this.dataDir);
        const c = st.convs.get(item.conv);
        if (c && !c.deleted && item.ver > _internal.maxReadVer(st.readIdx, item.conv, item.agent)) {
          core.coreAck(this.dataDir, { agent: item.agent, convInput: item.conv, ver: item.ver });
        }
        item.status = 'done';
        item.doneAt = now();
        item.updatedAt = now();
      } catch (e) {
        item.lastError = `补 ack 失败: ${e.message}`;
        item.updatedAt = now();
        continue;
      }
      dirty = true;
      this.saveLedger();
    }

    // 2) Drafted items: verify on bridge first, then create (if needed) -> ack
    for (const item of Object.values(this.ledger.items)) {
      if (item.status !== 'drafted') continue;
      const st = _internal.readState(this.dataDir);
      const c = st.convs.get(item.conv);
      if (!c || c.deleted || item.ver <= _internal.maxReadVer(st.readIdx, item.conv, item.agent)) {
        item.status = 'done';
        item.note = c && c.deleted ? 'conv-deleted' : 'acked-externally';
        item.updatedAt = now();
        this.saveLedger();
        continue;
      }

      let existingReplyConv = null;
      for (const ev of st.events) {
        if (ev && ev.from === item.agent && typeof ev.body === 'string' && ev.body.includes(item.marker)) {
          existingReplyConv = ev.conv;
        }
      }

      try {
        if (existingReplyConv) {
          item.replyConv = existingReplyConv;
          item.status = 'sent';
        } else {
          const created = core.coreCreate(this.dataDir, {
            from: item.agent,
            to: [item.from],
            kind: 'report',
            project: item.project,
            branch: item.branch,
            task: item.task,
            priority: item.priority || 'normal',
            replyTo: item.conv,
            subject: safeSubject(item.replySubject, `回复：${item.subject}`),
            body: `${item.replyBody}\n\n<!-- ${item.marker} -->`,
          });
          item.replyConv = created.conv;
          item.status = 'sent';
        }
        item.updatedAt = now();
        this.saveLedger(); // durably record 'sent' BEFORE ack
      } catch (e) {
        item.lastError = `回信写入 bridge 失败: ${e.message}`;
        item.updatedAt = now();
        // Keep 'drafted' and retry sending later (without re-running LLM)
        this.saveLedger();
        continue;
      }

      try {
        core.coreAck(this.dataDir, { agent: item.agent, convInput: item.conv, ver: item.ver });
        item.status = 'done';
        item.doneAt = now();
        item.updatedAt = now();
        this.saveLedger();
      } catch (e) {
        item.lastError = `ack 失败: ${e.message}`;
        item.updatedAt = now();
        this.saveLedger();
      }
    }
    if (dirty) this.saveLedger();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] === 'start' || args[0] === 'run' ? args.shift() : 'start';
  void cmd;
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const dataDir = path.resolve(opt('--dir', process.env.BRIDGE_DIR || 'H:/agent-bridge/data'));
  const portArg = opt('--port', null);
  const stateDir = opt('--state-dir', null) || undefined;
  const bridgeRoot = opt('--repo-root', process.env.AGENT_BRIDGE_ROOT || undefined) || undefined;
  const logDir = stateDir || stateDirFor(dataDir);
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'runner.log');
  const log = (msg) => {
    try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`, 'utf8'); } catch { /* ignore */ }
  };

  const runner = new TriggerRunner({
    dataDir,
    port: portArg !== null ? Number(portArg) : undefined,
    stateDir,
    bridgeRoot,
    logger: log,
  });
  try {
    await runner.start();
    fs.writeFileSync(path.join(logDir, 'runner.pid'), String(process.pid), 'utf8');
    log(`runner started pid=${process.pid} port=${runner.port} dataDir=${dataDir}`);
  } catch (e) {
    log(`runner start failed: ${e.code || ''} ${e.message}`);
    process.exit(e.code === 'EADDRINUSE' ? 0 : 1);
  }

  const shutdown = async (sig) => {
    log(`received ${sig}, shutting down`);
    try { await runner.close({ killChildren: true }); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
