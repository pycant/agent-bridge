#!/usr/bin/env node
// agent-bridge (bridge) — file-based conversation bridge for AI agents and humans.
// Forked from crewmail (c) 2026 Nyankoro2856, MIT License. See LICENSE and docs/DESIGN notes.
// Single-file CLI + MCP server. Zero dependencies, Node built-ins only.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import readline from 'node:readline';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const KINDS = new Set(['info', 'question', 'report', 'task', 'decision_request', 'ack']);
const PRIORITIES = new Set(['normal', 'high']);
const HEARTBEAT_STATUSES = new Set(['active', 'idle', 'blocked', 'done']);
const SUBJECT_LIMIT = 30;
const BODY_LIMIT = 8000;
const WORD_LIMIT = 80;
const DESC_LIMIT = 200;
const RESERVED_CODES = new Set(['ALL', 'HUMAN', 'SYSTEM', 'BRIDGE']);
const CODE_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
// Platforms an agent can run on (collected at registration). Free-form values are accepted too.
export const KNOWN_PLATFORMS = ['workbuddy', 'claude-code', 'codex', 'cursor', 'windsurf', 'cline', 'gemini-cli', 'copilot'];
const PLATFORM_RE = /^[a-z0-9][a-z0-9._-]{0,23}$/;
function normPlatform(v) { return String(v ?? '').trim().toLowerCase(); }
function platformFromRuntime(rt) {
  const s = normPlatform(rt);
  return PLATFORM_RE.test(s) ? s : '';
}
const WINDOW_SIZE = 300;
const WINDOW_OVERLAP = 20;
// Candidate recall ranking (continuous): score = 0.60*context + 0.25*mention + 0.15*recency
const CANDIDATE_LIMIT_DEFAULT = 3;
const CANDIDATE_FLOOR = 0.30;
const SCORE_W = { context: 0.60, mention: 0.25, recency: 0.15 };
const RECENCY_HALF_LIFE_H = 72;
const MENTION_STOP_TOKENS = new Set(['agent', 'agents', 'assistant', 'the', 'and', 'for', 'bot']);
const DEFAULT_WATCH_INTERVAL_MS = 2000;
const MCP_PROTOCOL_VERSION = '2025-06-18';
const MCP_KNOWN_OLDER_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26']);
const EXIT_CODES = {
  E_USAGE: 1, E_VALIDATION: 1, E_DUPLICATE_NAME: 1, E_NOT_REGISTERED: 1, E_BUSY: 1,
  E_DIR: 2, E_CONFLICT: 3, E_NOT_FOUND: 4, E_NOT_IMPLEMENTED: 5, E_FORBIDDEN: 6, E_INTERNAL: 1
};
const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:password|passwd|pwd|api[_-]?key|secret|token)\s*[:=]\s*\S{6,}/i
];

const FIELD_SCHEMA = [
  { key: 'project', label: '项目', required: true, max: WORD_LIMIT, hint: '项目别名，如 studio / thesis / job / general' },
  { key: 'branch', label: '分支', required: true, max: WORD_LIMIT, hint: '工作分支，如 ep/demo-31s；无分支填 -' },
  { key: 'task', label: '任务', required: true, max: WORD_LIMIT, hint: '任务 id，如 p0-env' },
  { key: 'from', label: '发件', required: true, max: 24, hint: '你的注册名；用户为 HUMAN；create 时可用 --as 代替' },
  { key: 'to', label: '收件', required: false, max: 0, hint: '已注册名，逗号分隔；可用 ALL / HUMAN；与 toDesc 至少其一' },
  { key: 'toDesc', label: '对象描述', required: false, max: DESC_LIMIT, hint: '不知道收件人是谁时写描述' },
  { key: 'kind', label: '类型', required: true, enum: [...KINDS], hint: 'info | question | report | task | decision_request | ack' },
  { key: 'subject', label: '标题', required: true, max: SUBJECT_LIMIT, hint: '≤30 字，一句话说清"什么事"' },
  { key: 'body', label: '正文', required: true, max: BODY_LIMIT, hint: '第一行写结论/请求，细节在后' },
  { key: 'priority', label: '优先级', required: false, enum: [...PRIORITIES], hint: 'normal | high' },
  { key: 'replyTo', label: '回复哪条', required: false, max: 64, hint: '被回复的 conv（回复=新对话，不要改别人的对话）' }
];

const SPEC_SHORT = [
  'agent-bridge WRITE SPEC (short)',
  'Required:',
  '- project / branch / task: project, branch, task id (each <=80 chars; no branch = -)',
  '- from: your registered name (or HUMAN); on create, --as implies --from',
  '- to or toDesc: registered recipients (comma-sep, or ALL / HUMAN) or --to-desc "description" (at least one)',
  '- kind: info | question | report | task | decision_request | ack',
  '- subject: title, <=30 chars, what it is about',
  '- body: <=8000 chars; first line = conclusion/request, details after',
  'Optional: priority=normal|high; --reply-to <conv>; --reason <text> (revise/delete)',
  'Template:',
  '  bridge create --as <you> --to <name> --kind task \\',
  '    --project <P> --branch <BR> --task <T> \\',
  '    --subject "<title <=30>" --body "Conclusion: ...\\nDetails: ..."',
  'Hard rules:',
  '- edit your own conversation: revise --conv <C> --base-ver <latest v> (not create)',
  '- reply to others: create --reply-to <conv>; never revise a conversation you do not own',
  '- no secrets; unknown recipient -> use --to-desc, do not guess --to',
  'Full spec: bridge spec --full'
].join('\n');

const SPEC_FULL = [
  'agent-bridge WRITE SPEC (full)',
  '',
  '1. WHY',
  '- Default view shows one summary line (project/branch/task, from->to, kind, subject, version). The subject decides whether someone opens it; the first body line decides whether the first 300 chars answer what you need.',
  '- Context is limited: one conversation = one topic. Keep long docs/tables in the project repo; put only conclusion, acceptance and paths in the message.',
  '',
  '2. FIELDS AND LIMITS',
  '- project / branch / task: required, non-empty, <=80 chars, no control chars. digest/search rank by these. Use - when there is no branch.',
  '- from: sender; must be a registered, active agent (or HUMAN). Defaults to --as on create.',
  '- to: comma-separated registered names; ALL = broadcast (alone); HUMAN = user decision queue. Unregistered names are rejected; use --to-desc instead.',
  '- toDesc: e.g. --to-desc "the agent that renders". Such conversations enter no default unread list; find them with digest --unrouted.',
  '- kind: task (handoff) / question (needs reply) / report (status, notice) / decision_request (needs HUMAN) / info / ack.',
  '- subject: <=30 code points (CJK, emoji count as 1); hard limit, shown on the summary line.',
  '- body: <=8000 code points; first line = conclusion or request; use short sections.',
  '- replyTo: conv being replied to; a reply is a NEW conversation and never edits the other one.',
  '',
  '3. VERSIONS AND PERMISSIONS (why you were rejected)',
  '- revise requires --base-ver = current latest version (vN on the digest line or show header). Otherwise E_CONFLICT (exit 3) with currentVer/currentActor/currentTs. Re-read with show, then write against the latest.',
  '- revise is allowed for the owner, the direct manager of the owner, HUMAN, or holders of grant(revise); otherwise E_FORBIDDEN (exit 6). Request: bridge request-perm --conv C --scope revise --as <you> --note "why"; or owner/HUMAN runs grant.',
  '- delete / restore need the owner, HUMAN or grant(delete). delete = tombstone version; old versions stay readable; restore brings the last live version back.',
  '- A new version is a full snapshot: omitted fields are carried over from the previous version.',
  '',
  '4. VALIDATION CODES',
  '  required, too_long, invalid, not_registered, retired, all_combined, duplicate, not_found, secret_suspected',
  '- Failures return details[] ({field, code, message, expected, got, hint}). A 2nd consecutive failure by the same agent appends this page.',
  '',
  '5. EXAMPLE (valid)',
  '  node bin/bridge.mjs create --as studio-dev --to main --kind task \\',
  '    --project studio --branch ep/demo-31s --task p0-env \\',
  '    --subject "README and AGENTS entries" \\',
  '    --body "Conclusion: add README.md and AGENTS.md.\\nDetails: README for users, AGENTS for agents."',
  '',
  '6. QUICK REFERENCE',
  '  ack:    ack --agent <you> --all',
  '  search: search --as <you> --text "kw"',
  '  read:   show <conv> [--next | --range a-b | --full | --ver N]'
].join('\n');

// Packaged builds (Node SEA): the CLI/runtime executable is named `bridge.exe`
// and lives at <installRoot>/bin/bridge.exe. The desktop (GUI) edition ships an
// Electron shell at <installRoot>/gui/agent-bridge-gui.exe that spawns this exe.
const EXE_BASENAME = path.basename(process.execPath || '');
const IS_BRIDGE_EXE = /^bridge(\.exe)?$/i.test(EXE_BASENAME);
const IS_PACKAGED_EXE = IS_BRIDGE_EXE;
const scriptPath = IS_PACKAGED_EXE ? process.execPath : fileURLToPath(import.meta.url);
const scriptDir = path.dirname(scriptPath);
const packageJsonPath = path.join(scriptDir, '..', 'package.json');

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// ---------------------------------------------------------------------------
// Errors & small utilities
// ---------------------------------------------------------------------------

class BridgeError extends Error {
  constructor(code, message, { hint, details, exitCode } = {}) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.hint = hint;
    this.details = details;
    this.exitCode = exitCode ?? EXIT_CODES[code] ?? 1;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function randHex(bytes = 2) {
  return crypto.randomBytes(bytes).toString('hex');
}

function makeEventId() {
  return `e-${Date.now()}-${randHex(2)}`;
}

function makeConvId() {
  return `c-${Date.now()}-${randHex(2)}`;
}

function shortConv(conv) {
  const s = String(conv ?? '');
  const i = s.lastIndexOf('-');
  return i >= 0 ? s.slice(i + 1) : s.slice(-4);
}

function cleanStr(value) {
  if (value === undefined || value === null || value === true) return '';
  return String(value).trim();
}

function toInt(value) {
  if (value === undefined || value === null || value === true || value === '') return NaN;
  const s = String(value).trim().replace(/^v/i, '');
  if (!/^\d+$/.test(s)) return NaN;
  return Number.parseInt(s, 10);
}

function cpLen(value) {
  return Array.from(String(value ?? '')).length;
}

function cpSlice(value, a, b) {
  return Array.from(String(value ?? '')).slice(a, b).join('');
}

function splitCsv(value) {
  return String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function normCode(value) {
  return String(value ?? '').trim().toLowerCase();
}

function normActor(value) {
  const s = String(value ?? '').trim();
  if (s.toUpperCase() === 'HUMAN') return 'HUMAN';
  return s.toLowerCase();
}

function normRecipient(value) {
  const s = String(value ?? '').trim();
  const u = s.toUpperCase();
  if (u === 'ALL' || u === 'HUMAN') return u;
  return s.toLowerCase();
}

function actorObj(name) {
  return { name, kind: name === 'HUMAN' ? 'human' : 'agent' };
}

function splitScopes(value) {
  if (value === undefined || value === null || value === true) return undefined;
  return splitCsv(String(value)).map((s) => s.toLowerCase());
}

function scanSecrets(text) {
  return SECRET_PATTERNS.some((re) => re.test(String(text ?? '')));
}

function writeJsonAtomic(filePath, value) {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${randHex(3)}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function appendJsonLine(filePath, value) {
  fs.appendFileSync(filePath, `${JSON.stringify(value)}\n`, 'utf8');
}

function readJsonLines(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  const records = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') records.push(parsed);
    } catch {
      // Broken JSONL lines must not crash the CLI.
    }
  }
  return records;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock(dir, fn) {
  const lockPath = path.join(dir, '.lock');
  let fd = null;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      fd = fs.openSync(lockPath, 'wx');
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 10000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        // lock disappeared or is unreadable: retry
      }
      sleepSync(20);
    }
  }
  if (fd === null) {
    throw new BridgeError('E_BUSY', `data dir locked: ${lockPath}`, { hint: 'retry later; if no process is writing, delete .lock' });
  }
  try {
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, ts: nowIso() }));
    return fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

function parseArgv(argv) {
  const args = [...argv];
  const command = args.shift();
  const options = {};
  const positionals = [];
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = args[i + 1];
    let value = true;
    if (next !== undefined && !next.startsWith('--')) {
      value = next;
      i += 1;
    }
    if (options[key] === undefined) options[key] = value;
    else if (Array.isArray(options[key])) options[key].push(value);
    else options[key] = [options[key], value];
  }
  return { command, options, positionals };
}

function requireOption(options, key) {
  const value = options[key];
  if (value === undefined || value === true || value === '') {
    throw new BridgeError('E_USAGE', `missing --${key}`);
  }
  return String(value);
}

function optionalStr(options, key) {
  const value = options[key];
  if (value === undefined || value === true) return undefined;
  return String(value);
}

// CLI --as beats env BRIDGE_AS; both mean "the actor performing this write".
function asOption(options) {
  const v = optionalStr(options, 'as');
  if (v !== undefined) return v;
  const env = process.env.BRIDGE_AS;
  if (env === undefined || env === null) return undefined;
  const s = String(env).trim();
  return s === '' ? undefined : s;
}

function requireAs(options) {
  const v = asOption(options);
  if (v === undefined) throw new BridgeError('E_USAGE', 'missing --as (or env BRIDGE_AS)', { hint: 'first run: bridge register --code <name>; then pass --as <name> (or set BRIDGE_AS)' });
  return v;
}

// ---------------------------------------------------------------------------
// Data dir & storage
// ---------------------------------------------------------------------------

function defaultDataDir() {
  if (IS_PACKAGED_EXE) {
    // Shared per-user data dir for both installers (CLI + GUI editions).
    if (process.env.BRIDGE_DATA_DIR) return path.resolve(process.env.BRIDGE_DATA_DIR);
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(local, 'agent-bridge', 'data');
  }
  return path.resolve(scriptDir, '..', 'data');
}

function resolveDataDir(options) {
  if (options.dir !== undefined && options.dir !== true) return path.resolve(String(options.dir));
  if (process.env.BRIDGE_DIR) return path.resolve(process.env.BRIDGE_DIR);
  return defaultDataDir();
}

function ensureDataFiles(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [
    ['agents.json', '{\n  "agents": []\n}\n'],
    ['mail.jsonl', ''],
    ['reads.jsonl', ''],
    ['perms.jsonl', '']
  ];
  for (const [name, init] of files) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) fs.writeFileSync(p, init, 'utf8');
  }
}

function readAgents(dir) {
  const p = path.join(dir, 'agents.json');
  if (!fs.existsSync(p)) return { agents: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!parsed || !Array.isArray(parsed.agents)) return { agents: [] };
    // Legacy rows (registered before `platform` existed) stored the platform in `runtime`.
    for (const a of parsed.agents) {
      if (!a || typeof a !== 'object') continue;
      if (typeof a.platform === 'string' && a.platform.trim()) a.platform = normPlatform(a.platform);
      else a.platform = platformFromRuntime(a.runtime);
    }
    return parsed;
  } catch {
    return { agents: [] };
  }
}

function writeAgents(dir, doc) {
  writeJsonAtomic(path.join(dir, 'agents.json'), doc);
}

// Signature cache: dir -> { sig, state }. sig = mtimeMs+ctimeMs+size of the four data files.
// Parsing is skipped while the files are unchanged (big win for the long-running `serve`); CLI one-shots are unaffected.
const stateCache = new Map();

function fileSig(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
  } catch {
    return '-';
  }
}

function stateSignature(dir) {
  return ['agents.json', 'mail.jsonl', 'reads.jsonl', 'perms.jsonl']
    .map((name) => fileSig(path.join(dir, name)))
    .join('|');
}

function clearStateCache() {
  stateCache.clear();
}

function readState(dir) {
  const sig = stateSignature(dir);
  const cached = stateCache.get(dir);
  if (cached && cached.sig === sig) return cached.state;
  const agentsDoc = readAgents(dir);
  const agents = Array.isArray(agentsDoc.agents) ? agentsDoc.agents : [];
  const events = readJsonLines(path.join(dir, 'mail.jsonl'));
  const reads = readJsonLines(path.join(dir, 'reads.jsonl'));
  const perms = readJsonLines(path.join(dir, 'perms.jsonl'));
  const convs = foldConversations(events);
  const readIdx = readIndexOf(reads);
  const state = { agentsDoc, agents, events, reads, readIdx, perms, convs };
  stateCache.set(dir, { sig, state });
  return state;
}

function foldConversations(events) {
  const map = new Map();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || typeof ev.conv !== 'string') continue;
    let c = map.get(ev.conv);
    if (!c) {
      c = { conv: ev.conv, versions: [], owner: null, createdAt: null };
      map.set(ev.conv, c);
    }
    c.versions.push(ev);
  }
  for (const c of map.values()) {
    c.versions.sort((a, b) => (Number(a.ver) || 0) - (Number(b.ver) || 0));
    const createEv = c.versions.find((v) => v.type === 'create');
    c.owner = createEv ? (createEv.owner || createEv.actor?.name || createEv.from) : null;
    c.createdAt = createEv ? createEv.ts : c.versions[0]?.ts ?? null;
    c.latest = c.versions[c.versions.length - 1] ?? null;
    c.latestVer = c.latest ? Number(c.latest.ver) || 0 : 0;
    c.deleted = c.latest?.type === 'delete';
    c.updatedAt = c.latest?.ts ?? c.createdAt;
    c.replyTo = createEv?.replyTo ?? null;
    c.participants = new Set();
    for (const v of c.versions) {
      if (v.from) c.participants.add(v.from);
      if (Array.isArray(v.to)) for (const x of v.to) c.participants.add(x);
    }
  }
  return map;
}

function toListOf(v) {
  return Array.isArray(v?.to) ? v.to.map(normRecipient).filter(Boolean) : [];
}

function addressedTo(latest, agent) {
  const to = toListOf(latest);
  return to.includes('ALL') || to.includes(agent);
}

// conv -> agent -> max acked version. Built once per readState so unread checks are O(1).
function readIndexOf(reads) {
  const idx = new Map();
  for (const r of reads) {
    if (!r || typeof r.conv !== 'string' || !r.agent) continue;
    const v = Number(r.ver);
    if (!Number.isFinite(v)) continue;
    let m = idx.get(r.conv);
    if (!m) { m = new Map(); idx.set(r.conv, m); }
    const prev = m.get(r.agent);
    if (prev === undefined || v > prev) m.set(r.agent, v);
  }
  return idx;
}

function maxReadVer(idx, conv, agent) {
  const m = idx.get(conv);
  if (!m) return -1;
  const v = m.get(agent);
  return v === undefined ? -1 : v;
}

function briefOf(c, state, agent, addressed, unread) {
  const latest = c.latest;
  const isAddressed = addressed === undefined ? addressedTo(latest, agent) : addressed;
  const isUnread = unread === undefined ? isAddressed && c.latestVer > maxReadVer(state.readIdx, c.conv, agent) : unread;
  return {
    conv: c.conv,
    short: shortConv(c.conv),
    ts: latest.ts,
    project: latest.project ?? '',
    branch: latest.branch ?? '',
    task: latest.task ?? '',
    from: latest.from ?? '',
    to: toListOf(latest),
    toDesc: latest.toDesc ?? null,
    kind: latest.kind ?? '',
    subject: latest.subject ?? '',
    version: c.latestVer,
    deleted: c.deleted,
    addressed: isAddressed,
    unread: isUnread
  };
}

function formatTsShort(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts ?? '');
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function toText(to, toDesc) {
  const list = Array.isArray(to) ? to : [];
  if (list.length) return list.join(',');
  return toDesc ? `(${toDesc})` : '';
}

function formatBriefLine(b) {
  const flag = b.deleted ? '[deleted]' : (b.candidate ? '[candidate]' : (b.addressed && b.unread ? '[unread]' : '[read]'));
  let extra = '';
  if (b.candidate && b.rank) {
    const m = b.rank.match || {};
    const letters = `${m.project ? 'P' : ''}${m.branch ? 'B' : ''}${m.task ? 'T' : ''}${m.mention ? '@me' : ''}` || '-';
    extra = ` · ${Number(b.score).toFixed(2)} ${letters}`;
  }
  return `${flag} ${shortConv(b.conv)} · ${formatTsShort(b.ts)} · ${b.project}/${b.branch} · ${b.task} · ${b.from}→${toText(b.to, b.toDesc)} · ${b.kind} · ${b.subject} · v${b.version}${extra}`;
}

function resolveConvMaybe(convs, q) {
  const raw = String(q ?? '').trim();
  if (!raw) return null;
  const s = raw.toLowerCase();
  const ids = [...convs.keys()];
  if (convs.has(raw)) return raw;
  const direct = ids.find((id) => id.toLowerCase() === s);
  if (direct) return direct;
  const matches = ids.filter((id) => id.toLowerCase().startsWith(s) || id.toLowerCase().endsWith(`-${s}`));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new BridgeError('E_USAGE', `ambiguous conversation prefix: ${raw}`, { hint: `candidates: ${matches.join(', ')}` });
  }
  return null;
}

function resolveConv(convs, q) {
  const r = resolveConvMaybe(convs, q);
  if (!r) throw new BridgeError('E_NOT_FOUND', `conversation not found: ${q ?? ''}`, { hint: 'use digest or search to find the conv id' });
  return r;
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

function foldGrants(perms, conv, nowMs = Date.now()) {
  const eff = { revise: new Map(), delete: new Map() };
  for (const p of perms) {
    if (!p || p.conv !== conv) continue;
    const scopes = Array.isArray(p.scopes) ? p.scopes : [];
    if (p.type === 'grant') {
      const exp = p.expiresAt ? Date.parse(p.expiresAt) : Infinity;
      for (const s of scopes) if (eff[s]) eff[s].set(p.grantee, exp);
    } else if (p.type === 'revoke') {
      for (const s of scopes) if (eff[s]) eff[s].delete(p.grantee);
    }
  }
  for (const s of Object.keys(eff)) {
    for (const [g, exp] of eff[s]) if (Number.isFinite(exp) && exp <= nowMs) eff[s].delete(g);
  }
  return eff;
}

function effectiveAcl(c, agents, perms) {
  const owner = c.owner;
  const ownerAgent = agents.find((a) => a.code === owner);
  let manager = null;
  if (ownerAgent && ownerAgent.manager) {
    const m = agents.find((a) => a.code === ownerAgent.manager);
    if (m && m.status !== 'retired') manager = m.code;
  }
  const grants = foldGrants(perms, c.conv);
  const revise = new Set(['HUMAN']);
  const del = new Set(['HUMAN']);
  if (owner) { revise.add(owner); del.add(owner); }
  if (manager) revise.add(manager);
  for (const g of grants.revise.keys()) revise.add(g);
  for (const g of grants.delete.keys()) del.add(g);
  return { owner, manager, revise: [...revise], delete: [...del] };
}

function requireActiveActor(state, actor) {
  if (actor === 'HUMAN') return;
  const a = state.agents.find((x) => x.code === actor);
  if (!a || a.status === 'retired') {
    throw new BridgeError('E_FORBIDDEN', `invalid or retired actor: ${actor || '(missing)'}`, { hint: 'register/resume first, or act as HUMAN', details: { actor: actor || null } });
  }
}

function assertAllowed(actor, action, acl, conv) {
  if (actor === 'HUMAN') return;
  const list = action === 'revise' ? acl.revise : acl.delete;
  if (!list.includes(actor)) {
    const hint = action === 'revise'
      ? `only owner (${acl.owner}), manager (${acl.manager || 'none'}) or HUMAN may revise; request: bridge request-perm --conv ${conv} --scope revise --as ${actor} --note "why"`
      : `only owner (${acl.owner}) or HUMAN may delete/restore; request: bridge request-perm --conv ${conv} --scope delete --as ${actor} --note "why"`;
    throw new BridgeError('E_FORBIDDEN', `${actor} may not ${action} ${shortConv(conv)}`, { hint, details: { conv, owner: acl.owner, manager: acl.manager, actor } });
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateContent(state, raw, { forRevise = false } = {}) {
  const errors = [];
  const add = (field, code, message, extra = {}) => errors.push({ field, code, message, ...extra });
  const reqStr = (field, value, max) => {
    const s = cleanStr(value);
    if (!s) { add(field, 'required', `${field} is required`); return undefined; }
    if (cpLen(s) > max) add(field, 'too_long', `${field} too long: max ${max} chars (got ${cpLen(s)})`, { expected: max, got: cpLen(s) });
    if (/[\u0000-\u001f\u007f]/.test(s)) add(field, 'control_chars', `${field} must not contain control chars`);
    return s;
  };
  const project = reqStr('project', raw.project, WORD_LIMIT);
  const branch = reqStr('branch', raw.branch, WORD_LIMIT);
  const task = reqStr('task', raw.task, WORD_LIMIT);

  const from = normActor(raw.from);
  if (!from) add('from', 'required', 'from is required (your registered name or HUMAN)', { hint: 'for create, --as implies --from' });
  else if (!forRevise && from !== 'HUMAN') {
    const a = state.agents.find((x) => x.code === from);
    if (!a) add('from', 'not_registered', `sender not registered: ${from}`, { hint: `register --code ${from} first` });
    else if (a.status === 'retired') add('from', 'retired', `sender retired: ${from}`);
  }

  let to = [];
  if (raw.to !== undefined && raw.to !== null && raw.to !== '') {
    const arr = Array.isArray(raw.to) ? raw.to : splitCsv(raw.to);
    to = arr.map(normRecipient).filter(Boolean);
  }
  if (to.includes('ALL') && to.length > 1) add('to', 'all_combined', 'ALL cannot be combined with other recipients');
  if (to.length > 1 && new Set(to).size !== to.length) add('to', 'duplicate', 'duplicate recipients');
  for (const r of to) {
    if (r === 'ALL' || r === 'HUMAN') continue;
    if (!CODE_RE.test(r)) { add('to', 'invalid', `invalid recipient name: ${r}`); continue; }
    const a = state.agents.find((x) => x.code === r);
    if (!a) add('to', 'not_registered', `recipient not registered: ${r}`, { hint: 'use --to-desc "description" or register it first' });
    else if (a.status === 'retired') add('to', 'retired', `recipient retired: ${r}`);
  }

  let toDesc = cleanStr(raw.toDesc) || null;
  if (toDesc && cpLen(toDesc) > DESC_LIMIT) add('toDesc', 'too_long', `toDesc too long: max ${DESC_LIMIT} chars`);
  if (to.length === 0 && !toDesc) add('to', 'required', 'to or toDesc is required (recipient or target description)');

  const kind = cleanStr(raw.kind);
  if (!kind) add('kind', 'required', 'kind is required', { expected: [...KINDS].join('|') });
  else if (!KINDS.has(kind)) add('kind', 'invalid', `invalid kind: ${kind}`, { expected: [...KINDS].join('|') });

  const subject = cleanStr(raw.subject);
  if (!subject) add('subject', 'required', 'subject (title) is required (max 30 chars, what it is about)');
  else if (cpLen(subject) > SUBJECT_LIMIT) {
    add('subject', 'too_long', `subject too long: max ${SUBJECT_LIMIT} chars (got ${cpLen(subject)})`, { expected: SUBJECT_LIMIT, got: cpLen(subject), hint: `shorten to <=${SUBJECT_LIMIT} chars; put details in body` });
  }

  const body = raw.body === undefined || raw.body === null ? '' : String(raw.body);
  if (!body.trim()) add('body', 'required', 'body is required; first line = conclusion/request');
  else if (cpLen(body) > BODY_LIMIT) add('body', 'too_long', `body too long: max ${BODY_LIMIT} chars (got ${cpLen(body)})`, { expected: BODY_LIMIT, got: cpLen(body) });

  const priority = cleanStr(raw.priority) || 'normal';
  if (!PRIORITIES.has(priority)) add('priority', 'invalid', `invalid priority: ${priority}`, { expected: [...PRIORITIES].join('|') });

  let replyTo = raw.replyTo === undefined || raw.replyTo === null || raw.replyTo === '' ? null : String(raw.replyTo).trim();
  if (replyTo) {
    const r = resolveConvMaybe(state.convs, replyTo);
    if (!r) add('replyTo', 'not_found', `replyTo conversation not found: ${replyTo}`);
    else replyTo = r;
  }

  if (scanSecrets(`${subject ?? ''}\n${body}`)) {
    add('body', 'secret_suspected', 'possible secret in text (sk- / ghp_ / password= / PRIVATE KEY / AKIA)', { hint: 'remove secrets and retry' });
  }

  if (errors.length) {
    throw new BridgeError('E_VALIDATION', `validation failed: ${errors.map((e) => e.field).filter(Boolean).join(', ') || 'fix errors'}`, {
      details: errors,
      hint: 'fix per details; run bridge spec; a 2nd consecutive failure prints the full spec'
    });
  }
  return { project, branch, task, from, to, toDesc, kind, subject, body, priority, replyTo };
}

// ---------------------------------------------------------------------------
// Spec progressive disclosure
// ---------------------------------------------------------------------------

function specStatePath(dir) {
  return path.join(dir, 'state', 'spec-fails.json');
}

function bumpSpecFail(dir, agent) {
  const p = specStatePath(dir);
  let m = {};
  try { m = JSON.parse(fs.readFileSync(p, 'utf8')) || {}; } catch { m = {}; }
  m[agent] = (Number(m[agent]) || 0) + 1;
  fs.mkdirSync(path.dirname(p), { recursive: true });
  writeJsonAtomic(p, m);
  return m[agent];
}

function resetSpecFail(dir, agent) {
  const p = specStatePath(dir);
  if (!fs.existsSync(p)) return;
  try {
    const m = JSON.parse(fs.readFileSync(p, 'utf8')) || {};
    if (m[agent]) {
      delete m[agent];
      writeJsonAtomic(p, m);
    }
  } catch { /* ignore */ }
}

function withSpecDisclosure(dir, actor, fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof BridgeError && e.code === 'E_VALIDATION') {
      const key = actor || 'unknown';
      const count = bumpSpecFail(dir, key);
      e.specFailCount = count;
      if (count >= 2) e.specText = SPEC_FULL;
    }
    throw e;
  }
}

function coreSpec(full = false) {
  return { level: full ? 'full' : 'short', text: full ? SPEC_FULL : SPEC_SHORT };
}

// ---------------------------------------------------------------------------
// Core operations
// ---------------------------------------------------------------------------

function coreInit(dir) {
  fs.mkdirSync(dir, { recursive: true });
  ensureDataFiles(dir);
  return { dir };
}

function bumpLastSeen(state, name, ts) {
  if (!name || name === 'HUMAN') return;
  const a = state.agentsDoc.agents.find((x) => x.code === name);
  if (a) a.lastSeenAt = ts;
}

function coreRegister(dir, { code, name, runtime, platform, model, role, scopes, manager, resume = false }) {
  return withLock(dir, () => {
    const doc = readAgents(dir);
    const c = normCode(code);
    if (!c) throw new BridgeError('E_VALIDATION', 'missing --code', { details: [{ field: 'code', code: 'required', message: 'code is required (2-24 chars: lowercase letters/digits/hyphen)' }] });
    if (!CODE_RE.test(c)) {
      throw new BridgeError('E_VALIDATION', `invalid name: ${c}`, { details: [{ field: 'code', code: 'invalid', message: 'name must be 2-24 chars: lowercase letters/digits/hyphen, starting alphanumeric', expected: '^[a-z0-9][a-z0-9-]{1,23}$', got: c }] });
    }
    if (RESERVED_CODES.has(c.toUpperCase())) {
      throw new BridgeError('E_VALIDATION', `reserved name: ${c.toUpperCase()}`, { details: [{ field: 'code', code: 'reserved', message: `reserved: ${[...RESERVED_CODES].join(', ')}` }] });
    }
    const existing = doc.agents.find((a) => a.code === c);
    if (existing && existing.status === 'retired') {
      throw new BridgeError('E_VALIDATION', `name retired and cannot be reused: ${c}`, { details: [{ field: 'code', code: 'retired', message: 'retired names are never reused; pick another name' }] });
    }
    if (existing && !resume) {
      throw new BridgeError('E_DUPLICATE_NAME', `name already registered: ${c}`, { hint: 'if this is you, add --resume; otherwise pick another name', details: { code: c, registeredAt: existing.registeredAt, role: existing.role } });
    }

    let mgr = existing?.manager ?? null;
    const mRaw = optionalStr({ manager }, 'manager');
    if (mRaw !== undefined) {
      const mi = normCode(mRaw);
      if (mi === 'none' || mi === '-') {
        mgr = null;
      } else {
        if (mi === c) throw new BridgeError('E_VALIDATION', 'manager cannot be self', { details: [{ field: 'manager', code: 'self', message: 'manager must not point to self' }] });
        const m = doc.agents.find((a) => a.code === mi);
        if (!m) throw new BridgeError('E_VALIDATION', `manager not registered: ${mi}`, { details: [{ field: 'manager', code: 'not_registered', message: 'manager must be a registered, active agent', got: mi }] });
        if (m.status === 'retired') throw new BridgeError('E_VALIDATION', `manager retired: ${mi}`, { details: [{ field: 'manager', code: 'retired', message: 'manager is retired' }] });
        let cur = m;
        const seen = new Set([c]);
        while (cur && cur.manager) {
          if (cur.manager === c) {
            throw new BridgeError('E_VALIDATION', `manager chain cycle: ${mi} -> ... -> ${c}`, { details: [{ field: 'manager', code: 'cycle', message: 'manager chain must not contain a cycle' }] });
          }
          if (seen.has(cur.manager)) break;
          seen.add(cur.manager);
          cur = doc.agents.find((a) => a.code === cur.manager);
        }
        mgr = mi;
      }
    }

    // Platform: required at registration. `--platform` wins; `--runtime` is kept as a
    // compatibility alias for the platform; existing agents keep/backfill theirs.
    const platRaw = optionalStr({ platform }, 'platform');
    const rtRaw = optionalStr({ runtime }, 'runtime');
    const platCand = platRaw !== undefined ? platRaw : (rtRaw !== undefined ? rtRaw : (existing?.platform || existing?.runtime || ''));
    const plat = normPlatform(platCand);
    if (!plat) {
      throw new BridgeError('E_VALIDATION', 'missing platform', {
        hint: `pass --platform <name> (e.g. ${KNOWN_PLATFORMS.join(', ')}; custom values allowed)`,
        details: [{ field: 'platform', code: 'required', message: 'platform is required at registration', expected: KNOWN_PLATFORMS.join('|') }]
      });
    }
    if (!PLATFORM_RE.test(plat)) {
      throw new BridgeError('E_VALIDATION', `invalid platform: ${platCand}`, {
        hint: 'platform must be 1-24 chars: lowercase letters, digits, . _ - (start with a letter/digit)',
        details: [{ field: 'platform', code: 'invalid', message: 'platform must match ^[a-z0-9][a-z0-9._-]{0,23}$', expected: '^[a-z0-9][a-z0-9._-]{0,23}$', got: platCand }]
      });
    }

    const ts = nowIso();
    const next = {
      code: c,
      name: name ?? existing?.name ?? c,
      runtime: rtRaw !== undefined ? rtRaw : (existing?.runtime ?? ''),
      platform: plat,
      model: model ?? existing?.model ?? '',
      role: role ?? existing?.role ?? '',
      scopes: scopes !== undefined ? scopes : (existing?.scopes ?? []),
      manager: mgr,
      registeredAt: existing?.registeredAt || ts,
      lastSeenAt: ts,
      status: existing?.status || 'active',
      note: existing?.note
    };
    if (existing) doc.agents[doc.agents.findIndex((a) => a.code === c)] = next;
    else doc.agents.push(next);
    writeAgents(dir, doc);
    return next;
  });
}

function coreRetire(dir, { code, actor }) {
  const c = normCode(code);
  const who = normActor(actor);
  if (!c) throw new BridgeError('E_USAGE', 'missing --code');
  return withLock(dir, () => {
    const doc = readAgents(dir);
    const target = doc.agents.find((x) => x.code === c);
    if (!target) throw new BridgeError('E_NOT_FOUND', `not registered: ${c}`);
    if (who !== 'HUMAN' && who !== c) throw new BridgeError('E_FORBIDDEN', `only ${c} itself or HUMAN can retire ${c}`, { hint: `use --as ${c} or --as HUMAN` });
    target.status = 'retired';
    target.lastSeenAt = nowIso();
    writeAgents(dir, doc);
    return target;
  });
}

/* ---------------------------------------------------------------------------
 * Platform reminder plugins (kind="notifier")
 * Mail writes call scheduleNotify(): if <dataDir>/plugins holds any enabled
 * notifier plugin (manifest kind:"notifier"), a detached hidden command
 * `bridge __notify` runs bin/notify.mjs which matches each recipient agent's
 * platform to plugins and executes them (see docs/gui/plugin-spec.md §notifier).
 * ------------------------------------------------------------------------- */
function notifyTargetsOf(state, from, to) {
  const out = [];
  const seen = new Set();
  const add = (code) => {
    const c = normActor(code);
    if (!c || c === from || c === 'HUMAN' || c === 'ALL' || seen.has(c)) return;
    const a = state.agents.find((x) => x.code === c);
    if (!a || a.status === 'retired') return;
    seen.add(c);
    out.push(c);
  };
  const list = Array.isArray(to) ? to : [];
  for (const t of list) add(t);
  if (list.includes('ALL')) for (const a of state.agents) add(a.code);
  return out;
}

function dirHasNotifierPlugin(dir) {
  try {
    const pdir = path.join(dir, 'plugins');
    if (!fs.existsSync(pdir)) return false;
    for (const ent of fs.readdirSync(pdir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const mp = path.join(pdir, ent.name, 'manifest.json');
      try {
        if (!fs.existsSync(mp) || fs.statSync(mp).size > 16 * 1024) continue;
        const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
        if (m && typeof m === 'object' && m.kind === 'notifier') return true;
      } catch { /* unreadable manifest: ignore */ }
    }
  } catch { /* ignore */ }
  return false;
}

function scheduleNotify(dir, targets, trigger = {}) {
  if (!targets || targets.length === 0) return;
  if (String(process.env.BRIDGE_NO_NOTIFY || '') === '1') return;
  if (!dirHasNotifierPlugin(dir)) return;
  try {
    const args = [scriptPath, '__notify', '--dir', dir, '--targets', targets.join(','), '--conv', trigger.conv || '', '--trigger', trigger.type || 'create'];
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch { /* reminders are best-effort */ }
}

function coreCreate(dir, input) {
  return withLock(dir, () => {
    const state = readState(dir);
    const content = validateContent(state, {
      project: input.project,
      branch: input.branch,
      task: input.task,
      from: input.from,
      to: input.to,
      toDesc: input.toDesc,
      kind: input.kind,
      subject: input.subject,
      body: input.body,
      priority: input.priority,
      replyTo: input.replyTo
    });
    const ts = nowIso();
    const ev = {
      id: makeEventId(),
      ts,
      type: 'create',
      conv: makeConvId(),
      ver: 1,
      baseVer: 0,
      actor: actorObj(content.from),
      owner: content.from,
      replyTo: content.replyTo,
      project: content.project,
      branch: content.branch,
      task: content.task,
      from: content.from,
      to: content.to,
      toDesc: content.toDesc,
      kind: content.kind,
      subject: content.subject,
      body: content.body,
      priority: content.priority
    };
    if (input.perm && typeof input.perm === 'object') ev.perm = { conv: input.perm.conv, scope: input.perm.scope };
    appendJsonLine(path.join(dir, 'mail.jsonl'), ev);
    bumpLastSeen(state, content.from, ts);
    writeAgents(dir, state.agentsDoc);
    resetSpecFail(dir, content.from);
    scheduleNotify(dir, notifyTargetsOf(state, content.from, content.to), { conv: ev.conv, type: 'create' });
    return ev;
  });
}

function conflictError(conv, c) {
  const l = c.latest;
  return new BridgeError('E_CONFLICT', `version conflict: ${shortConv(conv)} is at v${c.latestVer}`, {
    hint: `re-read (bridge show ${conv}) then retry with --base-ver ${c.latestVer}`,
    details: { conv, currentVer: c.latestVer, currentActor: l.actor?.name ?? null, currentTs: l.ts }
  });
}

function requireBaseVer(conv, c, baseVer) {
  const bv = toInt(baseVer);
  if (!Number.isFinite(bv)) throw new BridgeError('E_USAGE', 'missing/invalid --base-ver (current latest version, e.g. 2)');
  if (bv !== c.latestVer) throw conflictError(conv, c);
}

function coreRevise(dir, { actor, conv: convInput, baseVer, patch = {}, reason }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as (your registered name)');
  return withLock(dir, () => {
    const state = readState(dir);
    requireActiveActor(state, who);
    const conv = resolveConv(state.convs, convInput);
    const c = state.convs.get(conv);
    const acl = effectiveAcl(c, state.agents, state.perms);
    assertAllowed(who, 'revise', acl, conv);
    if (c.deleted) {
      throw new BridgeError('E_VALIDATION', 'conversation is deleted; restore first', {
        details: [{ field: 'conv', code: 'deleted', message: `latest v${c.latestVer} is a tombstone` }],
        hint: `bridge restore --conv ${conv} --base-ver ${c.latestVer} --as <owner|HUMAN>`
      });
    }
    requireBaseVer(conv, c, baseVer);
    const latest = c.latest;
    const merged = {
      project: latest.project, branch: latest.branch, task: latest.task, from: latest.from,
      to: latest.to, toDesc: latest.toDesc, kind: latest.kind, subject: latest.subject,
      body: latest.body, priority: latest.priority, replyTo: latest.replyTo
    };
    for (const k of ['project', 'branch', 'task', 'to', 'toDesc', 'kind', 'subject', 'body', 'priority']) {
      if (patch[k] !== undefined) merged[k] = patch[k];
    }
    const content = validateContent(state, merged, { forRevise: true });
    const ts = nowIso();
    const ev = {
      id: makeEventId(),
      ts,
      type: 'revise',
      conv,
      ver: c.latestVer + 1,
      baseVer: c.latestVer,
      actor: actorObj(who),
      owner: c.owner,
      replyTo: content.replyTo,
      project: content.project,
      branch: content.branch,
      task: content.task,
      from: content.from,
      to: content.to,
      toDesc: content.toDesc,
      kind: content.kind,
      subject: content.subject,
      body: content.body,
      priority: content.priority
    };
    if (reason) ev.reason = reason;
    appendJsonLine(path.join(dir, 'mail.jsonl'), ev);
    bumpLastSeen(state, who, ts);
    writeAgents(dir, state.agentsDoc);
    resetSpecFail(dir, who);
    scheduleNotify(dir, notifyTargetsOf(state, who, content.to), { conv, type: 'revise' });
    return ev;
  });
}

function coreDelete(dir, { actor, conv: convInput, baseVer, reason }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as');
  return withLock(dir, () => {
    const state = readState(dir);
    requireActiveActor(state, who);
    const conv = resolveConv(state.convs, convInput);
    const c = state.convs.get(conv);
    const acl = effectiveAcl(c, state.agents, state.perms);
    assertAllowed(who, 'delete', acl, conv);
    if (c.deleted) throw new BridgeError('E_VALIDATION', 'conversation is already deleted', { details: [{ field: 'conv', code: 'deleted', message: 'deleted; use restore' }] });
    requireBaseVer(conv, c, baseVer);
    const l = c.latest;
    const ts = nowIso();
    const ev = {
      id: makeEventId(), ts, type: 'delete', conv, ver: c.latestVer + 1, baseVer: c.latestVer,
      actor: actorObj(who), owner: c.owner, replyTo: c.replyTo,
      project: l.project, branch: l.branch, task: l.task, from: l.from, to: toListOf(l),
      toDesc: l.toDesc ?? null, kind: l.kind, subject: l.subject, priority: l.priority,
      reason: reason || null
    };
    appendJsonLine(path.join(dir, 'mail.jsonl'), ev);
    bumpLastSeen(state, who, ts);
    writeAgents(dir, state.agentsDoc);
    return ev;
  });
}

function coreRestore(dir, { actor, conv: convInput, baseVer }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as');
  return withLock(dir, () => {
    const state = readState(dir);
    requireActiveActor(state, who);
    const conv = resolveConv(state.convs, convInput);
    const c = state.convs.get(conv);
    const acl = effectiveAcl(c, state.agents, state.perms);
    assertAllowed(who, 'delete', acl, conv);
    if (!c.deleted) throw new BridgeError('E_VALIDATION', 'conversation is not deleted; nothing to restore', { details: [{ field: 'conv', code: 'not_deleted', message: 'not in deleted state' }] });
    requireBaseVer(conv, c, baseVer);
    const prev = [...c.versions].reverse().find((v) => v.type === 'create' || v.type === 'revise');
    if (!prev) throw new BridgeError('E_VALIDATION', 'no restorable version found');
    const ts = nowIso();
    const ev = {
      id: makeEventId(), ts, type: 'restore', conv, ver: c.latestVer + 1, baseVer: c.latestVer,
      actor: actorObj(who), owner: c.owner, replyTo: prev.replyTo ?? null,
      project: prev.project, branch: prev.branch, task: prev.task, from: prev.from, to: prev.to || [],
      toDesc: prev.toDesc ?? null, kind: prev.kind, subject: prev.subject, body: prev.body, priority: prev.priority
    };
    appendJsonLine(path.join(dir, 'mail.jsonl'), ev);
    bumpLastSeen(state, who, ts);
    writeAgents(dir, state.agentsDoc);
    return ev;
  });
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

// Partial selection: return the best k items by cmp (ascending: cmp(a,b) < 0 means a first), sorted.
// Avoids sorting a huge pool when only a few rows are shown (O(n*k) with k small).
function pickTop(list, k, cmp) {
  if (k >= list.length) return list.slice().sort(cmp);
  const best = [];
  for (const x of list) {
    if (best.length === k && cmp(x, best[k - 1]) >= 0) continue;
    let lo = 0;
    let hi = best.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cmp(x, best[mid]) < 0) hi = mid; else lo = mid + 1;
    }
    best.splice(lo, 0, x);
    if (best.length > k) best.pop();
  }
  return best;
}

// ISO-8601 UTC strings compare chronologically as plain strings; newer first.
function cmpTsDesc(a, b) {
  const ta = a.ts || '';
  const tb = b.ts || '';
  if (ta === tb) return 0;
  return ta < tb ? 1 : -1;
}

function bigramsOf(s) {
  const cps = Array.from(String(s ?? '').toLowerCase());
  const out = [];
  for (let i = 0; i < cps.length - 1; i += 1) out.push(cps[i] + cps[i + 1]);
  return out;
}

function bigramDice(a, b) {
  const ga = bigramsOf(a);
  const gb = bigramsOf(b);
  if (!ga.length || !gb.length) return 0;
  const counts = new Map();
  for (const g of ga) counts.set(g, (counts.get(g) || 0) + 1);
  let common = 0;
  for (const g of gb) {
    const c = counts.get(g) || 0;
    if (c > 0) { common += 1; counts.set(g, c - 1); }
  }
  return (2 * common) / (ga.length + gb.length);
}

function containsTerm(hay, term) {
  if (!term) return false;
  if (/^[a-z0-9_-]+$/.test(term)) {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(hay);
  }
  return hay.includes(term);
}

function tokensOf(term) {
  return String(term ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !MENTION_STOP_TOKENS.has(t));
}

// Continuous mention score 0..1: exact code/name/role hit = 1, token hit = 0.6, else 0.8 * bigram Dice.
function mentionScore(toDesc, agent) {
  const d = String(toDesc ?? '').toLowerCase();
  if (!d) return 0;
  const terms = [];
  for (const v of [agent.code, agent.name, agent.role]) {
    const s = String(v ?? '').trim().toLowerCase();
    if (s.length >= 2) terms.push(s);
  }
  let best = 0;
  for (const t of terms) {
    if (containsTerm(d, t)) { best = 1; continue; }
    best = Math.max(best, 0.8 * bigramDice(d, t));
    for (const tok of tokensOf(t)) {
      if (containsTerm(d, tok)) best = Math.max(best, 0.6);
    }
  }
  return Math.min(1, round3(best));
}

// Continuous recency 0..1 with a 72h half-life: 0h=1, 24h=0.79, 3d=0.5, 7d=0.20, 14d=0.04.
function recencyScore(ts, nowMs = Date.now()) {
  const t = Date.parse(ts);
  if (!Number.isFinite(t)) return 0;
  const ageH = Math.max(0, (nowMs - t) / 3600000);
  return round3(0.5 ** (ageH / RECENCY_HALF_LIFE_H));
}

// Context match 0..1: weights task=3 > branch=2 > project=1 over the fields the caller provided.
function contextScoreOf(latest, ctx) {
  const w = { project: 1, branch: 2, task: 3 };
  let possible = 0;
  let earned = 0;
  const match = { project: false, branch: false, task: false };
  for (const f of ['project', 'branch', 'task']) {
    if (!ctx[f]) continue;
    possible += w[f];
    if ((latest[f] ?? '') === ctx[f]) { earned += w[f]; match[f] = true; }
  }
  return { score: possible ? earned / possible : 0, possible, match };
}

function coreDigest(dir, { agent, project, branch, task, limit, candidates, all = false, deleted = false, unrouted = false } = {}) {
  const state = readState(dir);
  const who = normActor(agent);
  if (!who) throw new BridgeError('E_USAGE', 'missing --agent');
  if (who !== 'HUMAN' && !state.agents.some((a) => a.code === who && a.status !== 'retired')) {
    throw new BridgeError('E_NOT_REGISTERED', `agent not registered or retired: ${who}`, { hint: `register --code ${who} first` });
  }
  let lim = 4;
  if (limit !== undefined && limit !== null && limit !== '') {
    lim = Number.parseInt(limit, 10);
    if (!Number.isFinite(lim) || lim < 1) throw new BridgeError('E_USAGE', 'invalid --limit');
  }
  let candLim = CANDIDATE_LIMIT_DEFAULT;
  if (candidates !== undefined && candidates !== null && candidates !== '') {
    candLim = Number.parseInt(candidates, 10);
    if (!Number.isFinite(candLim) || candLim < 0) throw new BridgeError('E_USAGE', 'invalid --candidates');
  }
  const ctx = { project, branch, task };
  const pool = [];
  for (const c of state.convs.values()) {
    if (!c.latest) continue;
    const latest = c.latest;
    const addressed = addressedTo(latest, who);
    const unread = addressed && c.latestVer > maxReadVer(state.readIdx, c.conv, who);
    const sentByMe = c.versions.some((v) => v.from === who);
    if (unrouted) {
      const hasTo = toListOf(latest).length > 0;
      const hasDesc = latest.toDesc !== null && latest.toDesc !== undefined && String(latest.toDesc).trim() !== '';
      if (hasDesc && !hasTo && (deleted || !c.deleted)) pool.push(briefOf(c, state, who, addressed, unread));
      continue;
    }
    if (c.deleted && !deleted) continue;
    const inPool = all ? (addressed || sentByMe) : ((addressed && unread) || sentByMe);
    if (!inPool) continue;
    pool.push(briefOf(c, state, who, addressed, unread));
  }
  const mismatch = (b) => {
    if (!ctx.project && !ctx.branch && !ctx.task) return 0;
    if (ctx.project && b.project !== ctx.project) return 1;
    if (ctx.branch && b.branch !== ctx.branch) return 1;
    if (ctx.task && b.task !== ctx.task) return 1;
    return 0;
  };
  const cmpPool = (a, b) => {
    if (!unrouted) {
      const pa = a.addressed && a.unread ? 0 : 1;
      const pb = b.addressed && b.unread ? 0 : 1;
      if (pa !== pb) return pa - pb;
    }
    const ma = mismatch(a);
    const mb = mismatch(b);
    if (ma !== mb) return ma - mb;
    const tc = cmpTsDesc(a, b);
    if (tc !== 0) return tc;
    return String(b.conv).localeCompare(String(a.conv));
  };
  const items = pickTop(pool, lim, cmpPool);

  // Candidate area: toDesc-only, pull-only. Continuous score = 0.60*context + 0.25*mention + 0.15*recency.
  // Not unread, never counted in totalUnread, never touched by ack --all.
  const cmpCand = (a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.cs !== a.cs) return b.cs - a.cs;
    const ta = a.c.latest.ts || '';
    const tb = b.c.latest.ts || '';
    if (ta !== tb) return ta < tb ? 1 : -1;
    return String(a.c.conv).localeCompare(String(b.c.conv));
  };
  const candEntries = [];
  let candidatesTotal = 0;
  if (!unrouted && candLim > 0) {
    const meAgent = state.agents.find((a) => a.code === who) || { code: who, name: '', role: '' };
    const nowMs = Date.now();
    for (const c of state.convs.values()) {
      const l = c.latest;
      if (!l || c.deleted) continue;
      if (toListOf(l).length > 0) continue;
      if (l.toDesc === null || l.toDesc === undefined || String(l.toDesc).trim() === '') continue;
      if (c.latestVer <= maxReadVer(state.readIdx, c.conv, who)) continue;
      const cs = contextScoreOf(l, ctx);
      const ms = mentionScore(l.toDesc, meAgent);
      const rs = recencyScore(l.ts, nowMs);
      const total = SCORE_W.context * cs.score + SCORE_W.mention * ms + SCORE_W.recency * rs;
      if (total < CANDIDATE_FLOOR) continue;
      candidatesTotal += 1;
      if (candEntries.length < candLim) {
        candEntries.push({ c, total, cs, ms, rs });
        if (candEntries.length === candLim) candEntries.sort(cmpCand);
      } else if (cmpCand({ c, total, cs, ms, rs }, candEntries[candLim - 1]) < 0) {
        candEntries[candLim - 1] = { c, total, cs, ms, rs };
        candEntries.sort(cmpCand);
      }
    }
    if (candEntries.length < candLim) candEntries.sort(cmpCand);
  }
  const candidatesOut = candEntries.map((e) => {
    const b = briefOf(e.c, state, who, false, false);
    b.candidate = true;
    b.score = round3(e.total);
    b.rank = {
      context: round3(e.cs.score),
      mention: round3(e.ms),
      recency: round3(e.rs),
      match: { project: e.cs.match.project, branch: e.cs.match.branch, task: e.cs.match.task, mention: e.ms > 0 }
    };
    return b;
  });
  return {
    agent: who,
    items,
    totalUnread: pool.filter((b) => b.addressed && b.unread && !b.deleted).length,
    total: pool.length,
    shown: items.length,
    unrouted: Boolean(unrouted),
    candidates: candidatesOut,
    candidatesTotal
  };
}

function coreShow(dir, { conv: convInput, ver, mode } = {}) {
  const state = readState(dir);
  const conv = resolveConv(state.convs, convInput);
  const c = state.convs.get(conv);
  let vnum = c.latestVer;
  if (ver !== undefined && ver !== null && ver !== '') {
    vnum = toInt(ver);
    if (!Number.isFinite(vnum)) throw new BridgeError('E_USAGE', 'invalid --ver');
  }
  const v = c.versions.find((x) => Number(x.ver) === vnum);
  if (!v) throw new BridgeError('E_NOT_FOUND', `version not found: ${shortConv(conv)} v${vnum}`, { details: { conv, ver: vnum, available: c.versions.map((x) => x.ver) } });
  const body = v.type === 'delete' ? (v.reason ? `(deleted: ${v.reason})` : '(deleted)') : String(v.body ?? '');
  const cps = Array.from(body);
  const total = cps.length;
  const kind = mode?.kind || 'default';
  let from = 0;
  let size = WINDOW_SIZE;
  if (kind === 'full') { from = 0; size = total; }
  else if (kind === 'next') { from = WINDOW_SIZE; size = WINDOW_SIZE; }
  else if (kind === 'from') {
    from = Number(mode.from);
    size = WINDOW_SIZE;
    if (!Number.isFinite(from) || from < 0) throw new BridgeError('E_USAGE', 'invalid --from');
  } else if (kind === 'range') {
    from = Number(mode.a);
    const b = Number(mode.b);
    if (!Number.isFinite(from) || !Number.isFinite(b) || from < 0 || b <= from) throw new BridgeError('E_USAGE', 'invalid --range (want A-B with A < B)');
    size = b - from;
  }
  let start;
  let end;
  if (kind === 'full') {
    start = 0; end = total;
  } else if (from >= total) {
    start = total; end = total;
  } else {
    start = from === 0 ? 0 : Math.max(0, from - WINDOW_OVERLAP);
    end = Math.min(total, from + size);
  }
  if (start > total) start = total;
  if (end < start) end = start;
  const text = cps.slice(start, end).join('');
  const overlap = kind !== 'full' && start < from ? from - start : 0;
  const remaining = Math.max(0, total - end);
  return {
    conv,
    ver: vnum,
    latestVer: c.latestVer,
    versions: c.versions.length,
    subject: v.subject ?? '',
    type: v.type,
    total,
    start,
    end,
    requestedFrom: from,
    overlap,
    text,
    remaining,
    next: remaining > 0 ? { from: end, to: Math.min(total, end + WINDOW_SIZE) } : null,
    prevVer: vnum > 1 ? vnum - 1 : null,
    deleted: v.type === 'delete'
  };
}

function formatShow(r) {
  const head = `${r.conv} (v${r.ver}/${r.latestVer} · ${r.subject || '(no subject)'} · ${r.total} chars · shown ${r.start}-${r.end}${r.overlap ? ` · overlap ${r.overlap}` : ''}${r.deleted ? ' · deleted' : ''})`;
  const lines = [head, r.text];
  if (r.remaining > 0 && r.next) {
    const nextFlag = r.end === WINDOW_SIZE ? ' (or --next)' : '';
    const prevHint = r.prevVer ? ` | old ver: --ver ${r.prevVer}` : '';
    lines.push(`-- next ${r.remaining} chars: bridge show ${r.conv} --range ${r.next.from}-${r.next.to}${nextFlag} | --full${prevHint}`);
  } else {
    lines.push(`-- end of text (${r.total} chars)${r.prevVer ? ` | old ver: --ver ${r.prevVer}` : ''}`);
  }
  return lines.join('\n');
}

function parseSince(v) {
  const s = String(v).trim();
  const m = /^(\d+)([mhd])$/i.exec(s);
  if (m) {
    const n = Number(m[1]);
    const unit = { m: 60000, h: 3600000, d: 86400000 }[m[2].toLowerCase()];
    return Date.now() - n * unit;
  }
  const t = Date.parse(s);
  if (!Number.isFinite(t)) throw new BridgeError('E_USAGE', `invalid --since: ${s}`, { hint: 'use 7d / 12h / 30m or ISO time' });
  return t;
}

function termScore(v, term) {
  const has = (x) => typeof x === 'string' && x.toLowerCase().includes(term);
  let score = 0;
  let found = false;
  let bodyIdx = -1;
  if (has(v.subject)) { score += 10; found = true; }
  if (has(v.project) || has(v.branch) || has(v.task)) { score += 5; found = true; }
  if (has(v.from) || has(v.toDesc) || (Array.isArray(v.to) && v.to.some((x) => has(x)))) { score += 3; found = true; }
  if (has(v.kind)) { score += 1; found = true; }
  const body = String(v.body ?? '');
  const lower = body.toLowerCase();
  const bi = lower.indexOf(term);
  if (bi >= 0) {
    let count = 1;
    let pos = bi + term.length;
    while ((pos = lower.indexOf(term, pos)) >= 0) { count += 1; pos += term.length; }
    score += Math.min(count, 10);
    found = true;
    bodyIdx = Array.from(body.slice(0, bi)).length;
  }
  return { found, score, bodyIdx };
}

function makeSnippet(body, cpIdx, term) {
  const cps = Array.from(String(body ?? ''));
  const len = Array.from(term).length;
  const a = Math.max(0, cpIdx - 20);
  const b = Math.min(cps.length, cpIdx + len + 20);
  const pre = a > 0 ? '…' : '';
  const post = b < cps.length ? '…' : '';
  return `${pre}${cps.slice(a, cpIdx).join('')}【${cps.slice(cpIdx, cpIdx + len).join('')}】${cps.slice(cpIdx + len, b).join('')}${post}`;
}

function coreSearch(dir, opts = {}) {
  const state = readState(dir);
  const actor = normActor(opts.as);
  if (!actor) throw new BridgeError('E_USAGE', 'missing --as (registered agent or HUMAN)');
  if (actor !== 'HUMAN' && !state.agents.some((a) => a.code === actor && a.status !== 'retired')) {
    throw new BridgeError('E_NOT_REGISTERED', `agent not registered or retired: ${actor}`);
  }
  const text = cleanStr(opts.text);
  const terms = text ? text.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const project = cleanStr(opts.project) || null;
  const branch = cleanStr(opts.branch) || null;
  const task = cleanStr(opts.task) || null;
  const from = cleanStr(opts.from) ? normActor(opts.from) : null;
  const to = cleanStr(opts.to) ? normRecipient(opts.to) : null;
  const kind = cleanStr(opts.kind) || null;
  const status = cleanStr(opts.status) || 'open';
  if (!['open', 'deleted', 'all'].includes(status)) throw new BridgeError('E_USAGE', 'invalid --status (open|deleted|all)');
  const since = cleanStr(opts.since) || null;
  const hasCriteria = Boolean(terms.length || project || branch || task || from || to || kind || since);
  if (!hasCriteria) {
    throw new BridgeError('E_USAGE', 'at least one filter required: --text / --project / --branch / --task / --from / --to / --kind / --since', { hint: 'list: digest; all: digest --all' });
  }
  const sinceMs = since ? parseSince(since) : null;
  let limit = 5;
  if (opts.limit !== undefined && opts.limit !== null && opts.limit !== '') {
    limit = Number.parseInt(opts.limit, 10);
    if (!Number.isFinite(limit) || limit < 1) throw new BridgeError('E_USAGE', 'invalid --limit');
  }
  let offset = 0;
  if (opts.offset !== undefined && opts.offset !== null && opts.offset !== '') {
    offset = Number.parseInt(opts.offset, 10);
    if (!Number.isFinite(offset) || offset < 0) throw new BridgeError('E_USAGE', 'invalid --offset');
  }
  const rows = [];
  for (const c of state.convs.values()) {
    if (!c.latest) continue;
    if (status === 'open' && c.deleted) continue;
    if (status === 'deleted' && !c.deleted) continue;
    const latest = c.latest;
    if (project && latest.project !== project) continue;
    if (branch && latest.branch !== branch) continue;
    if (task && latest.task !== task) continue;
    if (from && latest.from !== from) continue;
    if (to && !toListOf(latest).includes(to)) continue;
    if (kind && latest.kind !== kind) continue;
    if (sinceMs !== null && (Date.parse(c.updatedAt) || 0) < sinceMs) continue;
    const versions = opts.allVersions ? c.versions : [latest];
    let score = 0;
    let snippet = null;
    if (terms.length) {
      let matched = true;
      for (const term of terms) {
        let foundAny = false;
        for (const v of versions) {
          const r = termScore(v, term);
          if (r.found) {
            foundAny = true;
            score += r.score;
            if (!snippet && r.bodyIdx >= 0) snippet = makeSnippet(v.body, r.bodyIdx, term);
          }
        }
        if (!foundAny) { matched = false; break; }
      }
      if (!matched) continue;
    }
    rows.push({ ...briefOf(c, state, actor), score, snippet, _ts: Date.parse(latest.ts) || 0 });
  }
  rows.sort((a, b) => (b.score - a.score) || (b._ts - a._ts) || String(b.conv).localeCompare(String(a.conv)));
  const total = rows.length;
  const items = rows.slice(offset, offset + limit).map(({ _ts, ...rest }) => rest);
  return { actor, items, total, offset, limit, shown: items.length };
}

function coreAck(dir, { agent, convInput, ver, all = false }) {
  const who = normActor(agent);
  if (!who) throw new BridgeError('E_USAGE', 'missing --agent');
  return withLock(dir, () => {
    const state = readState(dir);
    if (who !== 'HUMAN' && !state.agents.some((a) => a.code === who && a.status !== 'retired')) {
      throw new BridgeError('E_NOT_REGISTERED', `agent not registered or retired: ${who}`);
    }
    let targets = [];
    if (all) {
      for (const c of state.convs.values()) {
        if (!c.latest || c.deleted) continue;
        if (addressedTo(c.latest, who) && c.latestVer > maxReadVer(state.readIdx, c.conv, who)) {
          targets.push({ conv: c.conv, ver: c.latestVer });
        }
      }
    } else {
      if (!convInput) throw new BridgeError('E_USAGE', 'missing --conv (or use --all)');
      const conv = resolveConv(state.convs, convInput);
      const c = state.convs.get(conv);
      if (c.deleted) throw new BridgeError('E_VALIDATION', 'deleted conversations need no ack', { details: [{ field: 'conv', code: 'deleted', message: 'deleted' }] });
      const v = ver === undefined || ver === null || ver === '' ? c.latestVer : toInt(ver);
      if (!Number.isFinite(v) || !c.versions.some((x) => Number(x.ver) === v)) {
        throw new BridgeError('E_NOT_FOUND', `version not found: ${shortConv(conv)} v${ver}`, { details: { available: c.versions.map((x) => x.ver) } });
      }
      targets = [{ conv, ver: v }];
    }
    const ts = nowIso();
    for (const t of targets) appendJsonLine(path.join(dir, 'reads.jsonl'), { conv: t.conv, ver: t.ver, agent: who, ts });
    if (targets.length) {
      bumpLastSeen(state, who, ts);
      writeAgents(dir, state.agentsDoc);
    }
    return { agent: who, acked: targets, ts };
  });
}

function parseDuration(v) {
  const m = /^(\d+)([mhd])$/i.exec(String(v ?? '').trim());
  if (!m) throw new BridgeError('E_USAGE', `invalid duration: ${v}`, { hint: 'use 30m / 2h / 7d' });
  const n = Number(m[1]);
  const unit = { m: 60000, h: 3600000, d: 86400000 }[m[2].toLowerCase()];
  return n * unit;
}

function coreRequestPerm(dir, { actor, conv: convInput, scope, note }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as');
  if (who === 'HUMAN') throw new BridgeError('E_VALIDATION', 'HUMAN already has full access; no request needed');
  const sc = cleanStr(scope) || 'revise';
  if (!['revise', 'delete'].includes(sc)) throw new BridgeError('E_USAGE', `invalid --scope: ${sc} (revise|delete)`);
  const state = readState(dir);
  requireActiveActor(state, who);
  const conv = resolveConv(state.convs, convInput);
  const c = state.convs.get(conv);
  const acl = effectiveAcl(c, state.agents, state.perms);
  const allowedList = sc === 'revise' ? acl.revise : acl.delete;
  if (allowedList.includes(who)) {
    throw new BridgeError('E_VALIDATION', `you already have ${sc} access; no request needed`, { details: [{ field: 'scope', code: 'already_allowed', message: `already in the ${sc} list` }] });
  }
  const targets = [];
  if (c.owner && c.owner !== 'HUMAN' && c.owner !== who) targets.push(c.owner);
  targets.push('HUMAN');
  const subject = `perm request: ${shortConv(conv)} ${sc}`;
  const body = `Request ${sc} access to ${conv} ("${c.latest.subject}").\nReason: ${note ? note : '(none)'}\nTo grant: bridge grant --conv ${conv} --to ${who} --scope ${sc} --as ${c.owner === 'HUMAN' ? 'HUMAN' : c.owner} (or --as HUMAN)`;
  const message = coreCreate(dir, {
    from: who, to: targets, kind: 'question', subject, body,
    project: c.latest.project, branch: c.latest.branch, task: c.latest.task,
    priority: 'normal', replyTo: conv, perm: { conv, scope: sc }
  });
  return { request: message.conv, target: conv, scope: sc, owner: c.owner, to: targets, message };
}

function coreGrant(dir, { actor, conv: convInput, to, scope, for: forRaw, note }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as (owner or HUMAN)');
  const grantee = normCode(to);
  if (!grantee) throw new BridgeError('E_USAGE', 'missing --to (grantee)');
  const scopes = splitScopes(scope ?? 'revise');
  if (!scopes.length || scopes.some((s) => !['revise', 'delete'].includes(s))) throw new BridgeError('E_USAGE', 'invalid --scope (revise|delete)');
  let expiresAt = null;
  if (forRaw !== undefined && forRaw !== null && forRaw !== true && forRaw !== '') {
    expiresAt = new Date(Date.now() + parseDuration(forRaw)).toISOString();
  }
  return withLock(dir, () => {
    const state = readState(dir);
    requireActiveActor(state, who);
    const conv = resolveConv(state.convs, convInput);
    const c = state.convs.get(conv);
    if (!(who === 'HUMAN' || who === c.owner)) {
      throw new BridgeError('E_FORBIDDEN', `only owner (${c.owner}) or HUMAN can grant`, { hint: `use --as ${c.owner} or --as HUMAN`, details: { conv, owner: c.owner, actor: who } });
    }
    const g = state.agents.find((a) => a.code === grantee);
    if (!g || g.status === 'retired') {
      throw new BridgeError('E_VALIDATION', `grantee not registered or retired: ${grantee}`, { details: [{ field: 'to', code: 'not_registered', message: 'grantee must be a registered, active agent' }] });
    }
    const rec = { ts: nowIso(), type: 'grant', conv, grantee, scopes, by: who, note: note || null, expiresAt };
    appendJsonLine(path.join(dir, 'perms.jsonl'), rec);
    return { ...rec, acl: effectiveAcl(c, state.agents, [...state.perms, rec]) };
  });
}

function coreRevoke(dir, { actor, conv: convInput, to, scope, note }) {
  const who = normActor(actor);
  if (!who) throw new BridgeError('E_USAGE', 'missing --as (owner or HUMAN)');
  const grantee = normCode(to);
  if (!grantee) throw new BridgeError('E_USAGE', 'missing --to (grantee)');
  const scopes = scope === undefined || scope === null || scope === true || scope === ''
    ? ['revise', 'delete']
    : splitScopes(scope);
  if (scopes.some((s) => !['revise', 'delete'].includes(s))) throw new BridgeError('E_USAGE', 'invalid --scope (revise|delete)');
  return withLock(dir, () => {
    const state = readState(dir);
    requireActiveActor(state, who);
    const conv = resolveConv(state.convs, convInput);
    const c = state.convs.get(conv);
    if (!(who === 'HUMAN' || who === c.owner)) {
      throw new BridgeError('E_FORBIDDEN', `only owner (${c.owner}) or HUMAN can revoke`, { hint: `use --as ${c.owner} or --as HUMAN`, details: { conv, owner: c.owner, actor: who } });
    }
    const rec = { ts: nowIso(), type: 'revoke', conv, grantee, scopes, by: who, note: note || null };
    appendJsonLine(path.join(dir, 'perms.jsonl'), rec);
    return { ...rec, acl: effectiveAcl(c, state.agents, [...state.perms, rec]) };
  });
}

function lcsDiff(a, b) {
  const n = a.length;
  const m = b.length;
  if (n * m > 250000) {
    return [...a.map((l) => ({ op: '-', line: l })), ...b.map((l) => ({ op: '+', line: l }))];
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: ' ', line: a[i] }); i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ op: '-', line: a[i] }); i += 1; }
    else { out.push({ op: '+', line: b[j] }); j += 1; }
  }
  while (i < n) { out.push({ op: '-', line: a[i] }); i += 1; }
  while (j < m) { out.push({ op: '+', line: b[j] }); j += 1; }
  return out;
}

function coreDiff(dir, { conv: convInput, a, b }) {
  const state = readState(dir);
  const conv = resolveConv(state.convs, convInput);
  const c = state.convs.get(conv);
  const av = toInt(a);
  const bv = toInt(b);
  const va = c.versions.find((v) => Number(v.ver) === av);
  const vb = c.versions.find((v) => Number(v.ver) === bv);
  if (!va || !vb) {
    throw new BridgeError('E_NOT_FOUND', `version not found: ${shortConv(conv)} ${!va ? `v${a}` : `v${b}`}`, { details: { available: c.versions.map((v) => v.ver) } });
  }
  const fields = ['project', 'branch', 'task', 'from', 'to', 'toDesc', 'kind', 'subject', 'priority', 'replyTo'];
  const changes = [];
  for (const f of fields) {
    const x = va[f] ?? null;
    const y = vb[f] ?? null;
    if (JSON.stringify(x) !== JSON.stringify(y)) changes.push({ field: f, from: x, to: y });
  }
  const ba = va.type === 'delete' ? '' : String(va.body ?? '');
  const bb = vb.type === 'delete' ? '' : String(vb.body ?? '');
  return {
    conv,
    a: Number(va.ver),
    b: Number(vb.ver),
    changes,
    bodyChanged: ba !== bb,
    bodyDiff: ba === bb ? [] : lcsDiff(ba.split('\n'), bb.split('\n'))
  };
}

function formatDiff(d) {
  const lines = [`diff ${d.conv} v${d.a} -> v${d.b} (${d.changes.length} field change(s)${d.bodyChanged ? ', body changed' : ''})`];
  for (const ch of d.changes) lines.push(`~ ${ch.field}: ${JSON.stringify(ch.from)} → ${JSON.stringify(ch.to)}`);
  if (d.bodyChanged) {
    lines.push('~ body:');
    for (const l of d.bodyDiff) lines.push(`  ${l.op} ${l.line}`);
  }
  if (!d.changes.length && !d.bodyChanged) lines.push('(identical)');
  return lines.join('\n');
}

function coreLog(dir, opts = {}) {
  if (normActor(opts.actor) !== 'HUMAN') {
    throw new BridgeError('E_FORBIDDEN', 'log is HUMAN-only', { hint: 'agents: use digest / search / show' });
  }
  const state = readState(dir);
  let rows = [...state.events];
  if (opts.conv) {
    const conv = resolveConv(state.convs, opts.conv);
    rows = rows.filter((e) => e.conv === conv);
  }
  if (opts.project) rows = rows.filter((e) => e.project === opts.project);
  if (opts.branch) rows = rows.filter((e) => e.branch === opts.branch);
  if (opts.task) rows = rows.filter((e) => e.task === opts.task);
  rows.sort((x, y) => (Date.parse(y.ts) || 0) - (Date.parse(x.ts) || 0));
  if (opts.limit !== undefined && opts.limit !== null && opts.limit !== '') {
    const l = toInt(opts.limit);
    if (!Number.isFinite(l) || l < 1) throw new BridgeError('E_USAGE', 'invalid --limit');
    rows = rows.slice(0, l);
  }
  return rows;
}

function coreDecisions(dir, { all = false } = {}) {
  const state = readState(dir);
  const rows = [];
  for (const c of state.convs.values()) {
    const l = c.latest;
    if (!l || l.kind !== 'decision_request') continue;
    if (!addressedTo(l, 'HUMAN')) continue;
    const acked = maxReadVer(state.readIdx, c.conv, 'HUMAN') >= c.latestVer;
    if (!all && acked) continue;
    rows.push({ ...briefOf(c, state, 'HUMAN'), acked });
  }
  rows.sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0) || String(b.conv).localeCompare(String(a.conv)));
  return rows;
}

function coreHeartbeat(dir, { agent, status, note }) {
  const who = normCode(agent);
  if (!who) throw new BridgeError('E_USAGE', 'missing --agent');
  return withLock(dir, () => {
    const doc = readAgents(dir);
    const a = doc.agents.find((x) => x.code === who);
    if (!a) throw new BridgeError('E_NOT_REGISTERED', `agent not registered: ${who}`, { hint: `register --code ${who} first` });
    if (a.status === 'retired') throw new BridgeError('E_VALIDATION', `agent is retired: ${who}`);
    if (status !== undefined) {
      if (!HEARTBEAT_STATUSES.has(status)) throw new BridgeError('E_USAGE', `invalid status: ${status} (active|idle|blocked|done)`);
      a.status = status;
    }
    if (note !== undefined) a.note = note;
    a.lastSeenAt = nowIso();
    writeAgents(dir, doc);
    return a;
  });
}

function coreStatus(dir) {
  const state = readState(dir);
  return state.agents.map((a) => {
    let unread = 0;
    for (const c of state.convs.values()) {
      if (!c.latest || c.deleted) continue;
      if (addressedTo(c.latest, a.code) && c.latestVer > maxReadVer(state.readIdx, c.conv, a.code)) unread += 1;
    }
    return { code: a.code, name: a.name || '', platform: a.platform || '', role: a.role || '', status: a.status || '', manager: a.manager || '', lastSeenAt: a.lastSeenAt || '', unread };
  });
}

function coreSnapshot(dir, { actor } = {}) {
  const who = normActor(actor);
  if (who !== 'HUMAN') {
    throw new BridgeError('E_FORBIDDEN', 'export/snapshot is HUMAN-only', { hint: 'agents: use digest / search / show; export with --as HUMAN' });
  }
  const state = readState(dir);
  const conversations = [...state.convs.values()].map((c) => {
    const acl = effectiveAcl(c, state.agents, state.perms);
    const latest = c.latest;
    const readerCodes = new Set(['HUMAN', ...state.agents.map((a) => a.code)]);
    const readBy = [...readerCodes]
      .filter((code) => maxReadVer(state.readIdx, c.conv, code) >= c.latestVer);
    return {
      conv: c.conv,
      owner: c.owner,
      project: latest?.project ?? '',
      branch: latest?.branch ?? '',
      task: latest?.task ?? '',
      subject: latest?.subject ?? '',
      from: latest?.from ?? '',
      to: toListOf(latest),
      toDesc: latest?.toDesc ?? null,
      replyTo: c.replyTo,
      kind: latest?.kind ?? '',
      priority: latest?.priority ?? 'normal',
      status: c.deleted ? 'deleted' : 'open',
      latestVer: c.latestVer,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      readBy,
      acl,
      versions: c.versions.map((v) => ({
        ver: v.ver,
        ts: v.ts,
        type: v.type,
        actor: v.actor || null,
        chars: cpLen(v.body ?? ''),
        subject: v.subject ?? null,
        deleted: v.type === 'delete'
      }))
    };
  }).sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || String(a.conv).localeCompare(String(b.conv)));
  return {
    schemaVersion: 1,
    generatedAt: nowIso(),
    agents: state.agents,
    conversations,
    reads: state.reads,
    perms: state.perms
  };
}

const coreExport = coreSnapshot;

// ---------------------------------------------------------------------------
// Human-readable formatting
// ---------------------------------------------------------------------------

function humanStatusTable(rows) {
  if (rows.length === 0) return 'no registered agents';
  const headers = ['CODE', 'NAME', 'PLATFORM', 'ROLE', 'STATUS', 'MANAGER', 'LAST SEEN', 'UNREAD'];
  const data = rows.map((r) => [r.code, r.name || '', r.platform || '-', r.role || '', r.status || '', r.manager || '', r.lastSeenAt || '', String(r.unread)]);
  const widths = headers.map((h, i) => Math.max(h.length, ...data.map((row) => row[i].length)));
  const formatRow = (cols) => cols.map((c, i) => c.padEnd(widths[i])).join('  ');
  return [formatRow(headers), ...data.map(formatRow)].join('\n');
}

function usage() {
  return [
    'agent-bridge — local file-based conversation bridge for agents (Node >=20)',
    'First time? register -> digest -> show -> ack; before writing run: spec',
    '  register --code <you> --platform <workbuddy|claude-code|codex|cursor|...> [--name .. --role .. --manager ..]',
    '  digest --agent <you> [--project P --branch B --task T]',
    '  spec',
    '  create --as <you> --to <who> --kind task --project P --branch B --task T --subject "<..>" --body "<..>"',
    '  show <conv> [--next | --full]   |   ack --agent <you> --all',
    'More: help --all | help <command> | AGENTS.md (rules) | docs/protocol.md (flows)',
    'Data: <repo>/data | --dir <path> | env BRIDGE_DIR, BRIDGE_AS | --json for machines'
  ].join('\n');
}

const HELP_ALIASES = { send: 'create', inbox: 'digest', snapshot: 'export' };

const COMMAND_HELP = {
  help: 'help [--all | <command>]\n  Short intro (default), full command list (--all), or one command (help create).',
  init: 'init\n  Create data/ files in --dir (default <repo>/data). Idempotent.',
  register: 'register --code <name> --platform <platform> [--name .. --runtime .. --model .. --role .. --scopes a,b --manager M] [--resume]\n  Register a unique lowercase name (2-24 chars: a-z 0-9 -). --platform records where the agent runs (required: workbuddy | claude-code | codex | cursor | windsurf | cline | gemini-cli | copilot, or a custom lowercase value; --runtime is accepted as an alias). Re-register yourself with --resume; retired names are never reused.',
  retire: 'retire --code <name> --as <name|HUMAN>\n  Retire an agent name (self or HUMAN); retired names are never reused.',
  create: 'create --as <you> [--from <you>] (--to A,B | --to-desc "<desc>") --kind K --project P --branch B --task T --subject "<..>" --body "<..>" [--reply-to <conv>] [--priority normal|high]\n  New conversation (v1). subject <=30 chars; body first line = conclusion. Reply = new conversation + --reply-to. Alias: send.',
  revise: 'revise --conv <C> --base-ver <latest v> --as <you> [--subject .. --body .. --project .. --branch .. --task .. --to .. --to-desc .. --kind .. --priority .. --reason ..]\n  Append a new version (v+1). Stale --base-ver -> E_CONFLICT (exit 3). Owner / direct manager / HUMAN / grant(revise) only.',
  delete: 'delete --conv <C> --base-ver <v> --as <you> [--reason <text>]\n  Append a tombstone version (restorable). Owner / HUMAN / grant(delete) only.',
  restore: 'restore --conv <C> --base-ver <v> --as <you>\n  Append a restore version from the last live version. Owner / HUMAN / grant(delete) only.',
  digest: 'digest --agent <X> [--project P --branch B --task T] [--limit 4] [--candidates 3] [--all] [--deleted] [--unrouted]\n  Default view: unread addressed to X + what X sent, one line each (unread first, then context match, then time); candidates at the end are pull-only and not unread. Alias: inbox.',
  search: 'search --as <X> [--text KW] [--project P --branch B --task T] [--from A --to B --kind K] [--status open|deleted|all] [--since 7d] [--limit 5] [--offset N] [--all-versions]\n  Search ALL conversations (any registered agent). One-line briefs + body snippet, never full body; at least one filter.',
  show: 'show <conv> [--ver N] [--next | --from N | --range A-B | --full]\n  Read by window: default 0-300 chars; --next shows 280-600; --full dumps all. Short conv prefix works.',
  ack: 'ack --agent <X> (--conv <C> [--ver N] | --all)\n  Write read receipts (conv, ver, agent). --all acks addressed unread only; dismiss a candidate with --conv <id>.',
  diff: 'diff <conv> <verA> <verB>\n  Field changes + line-level body diff between two versions.',
  spec: 'spec [--full]\n  Short write spec (complete: fields, limits, template, rules) or full spec.',
  log: 'log --as HUMAN [--conv C --project P --branch B --task T --limit N]\n  Raw event log (HUMAN only).',
  decisions: 'decisions [--all]\n  decision_request conversations addressed to HUMAN (open by default; --all includes acked).',
  heartbeat: 'heartbeat --agent <X> [--status active|idle|blocked|done] [--note <text>]\n  Update liveness.',
  status: 'status\n  Table of registered agents: platform, role, status, manager, last seen, unread.',
  export: 'export --as HUMAN   (alias: snapshot)\n  Full read model JSON (schemaVersion 1): agents, conversations (owner/acl/readBy/versions), reads, perms. HUMAN only.',
  'request-perm': 'request-perm --conv <C> --scope revise|delete --as <you> [--note <text>]\n  Ask owner + HUMAN for access on one conversation; sends a question automatically.',
  grant: 'grant --conv <C> --to <agent> --scope revise|delete [--for 2h] [--note <text>] --as <owner|HUMAN>\n  Grant access on one conversation (not transferable; optional expiry).',
  revoke: 'revoke --conv <C> --to <agent> [--scope revise|delete] [--note <text>] --as <owner|HUMAN>\n  Revoke a grant.',
  watch: 'watch [--agent <X>] [--interval <ms>] [--json]\n  Poll the event log for new events.',
  mcp: 'mcp [--agent <X>]\n  Run the MCP server on stdio (19 tools; fixed --agent locks identity).',
  serve: 'serve [--host 127.0.0.1] [--port 4173] [--plugins-dir <dir>] [--no-ui]\n  Start the local Web GUI + JSON API on 127.0.0.1 (actor HUMAN; all writes go through core).',
  plugins: 'plugins list | validate <id|path> | scaffold <id> | enable <id> | disable <id>\n  Manage GUI plugins under <dataDir>/plugins (manifest rules: docs/gui/plugin-spec.md).',
  trigger: 'trigger <status|watch|bind|unbind|routes|retry|config|login|start|stop> ...\n  Manage WorkBuddy auto-trigger roles, session bindings, live status/watch and failed retries.',
  gui: 'gui  (reserved)\n  Not implemented (exit 5); the Web GUI is started by: bridge serve.'
};

function usageAll() {
  const order = ['help', 'init', 'register', 'retire', 'create', 'revise', 'delete', 'restore', 'digest', 'show', 'search', 'ack', 'diff', 'spec', 'request-perm', 'grant', 'revoke', 'decisions', 'heartbeat', 'status', 'log', 'export', 'watch', 'mcp', 'serve', 'plugins', 'trigger', 'gui'];
  const lines = ['agent-bridge — all commands (Node >=20)', ''];
  for (const k of order) {
    for (const l of COMMAND_HELP[k].split('\n')) lines.push(`  ${l}`);
    lines.push('');
  }
  lines.push('kinds: info|question|report|task|decision_request|ack');
  lines.push('exit: 0 ok | 1 usage/validation | 2 dir | 3 conflict | 4 not found | 5 not implemented | 6 forbidden');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI runners
// ---------------------------------------------------------------------------

function emit(io, value, json, formatter) {
  if (json) io.stdout(`${JSON.stringify(value, null, 2)}\n`);
  else io.stdout(`${formatter(value)}\n`);
}

function runInit(dir) {
  const data = coreInit(dir);
  return { data, formatter: (d) => `data ready at ${d.dir}` };
}

function runRegister(dir, options) {
  const agent = coreRegister(dir, {
    code: optionalStr(options, 'code'),
    name: optionalStr(options, 'name'),
    platform: optionalStr(options, 'platform'),
    runtime: optionalStr(options, 'runtime'),
    model: optionalStr(options, 'model'),
    role: optionalStr(options, 'role'),
    scopes: splitScopes(options.scopes),
    manager: optionalStr(options, 'manager'),
    resume: Boolean(options.resume)
  });
  return { data: agent, formatter: (a) => `registered ${a.code} (${a.name}) role=${a.role || '-'} manager=${a.manager || '-'} status=${a.status}` };
}

function runRetire(dir, options) {
  const target = coreRetire(dir, { code: requireOption(options, 'code'), actor: requireAs(options) });
  return { data: target, formatter: (a) => `retired ${a.code}` };
}

function runCreate(dir, options) {
  const asName = asOption(options);
  if (!asName) throw new BridgeError('E_USAGE', 'missing --as (or env BRIDGE_AS)', { hint: 'first run: bridge register --code <name>; then: create --as <name> ... (or set BRIDGE_AS)' });
  const from = optionalStr(options, 'from') || asName;
  if (asName && from && normActor(from) !== normActor(asName)) {
    throw new BridgeError('E_FORBIDDEN', `--from (${from}) must equal --as (${asName})`, {
      hint: 'agents may only create as themselves; omit --from or set it equal to --as',
      details: { from: normActor(from), as: normActor(asName) }
    });
  }
  const toRaw = options.to !== undefined && options.to !== true ? splitCsv(String(options.to)) : [];
  const subject = optionalStr(options, 'subject') !== undefined ? optionalStr(options, 'subject') : optionalStr(options, 'title');
  const input = {
    from,
    to: toRaw,
    toDesc: optionalStr(options, 'to-desc') ?? optionalStr(options, 'toDesc'),
    kind: optionalStr(options, 'kind'),
    subject,
    body: optionalStr(options, 'body'),
    project: optionalStr(options, 'project'),
    branch: optionalStr(options, 'branch'),
    task: optionalStr(options, 'task'),
    replyTo: optionalStr(options, 'reply-to'),
    priority: optionalStr(options, 'priority')
  };
  const data = withSpecDisclosure(dir, normActor(from), () => coreCreate(dir, input));
  return { data, formatter: (m) => `created ${m.conv} v${m.ver} ${m.from}->${toText(m.to, m.toDesc)} ${m.kind} ${m.subject}` };
}

function runRevise(dir, options) {
  const actor = requireAs(options);
  const patch = {};
  const pairs = [['subject', 'subject'], ['title', 'subject'], ['body', 'body'], ['project', 'project'], ['branch', 'branch'], ['task', 'task'], ['to-desc', 'toDesc'], ['toDesc', 'toDesc'], ['kind', 'kind'], ['priority', 'priority']];
  for (const [opt, field] of pairs) {
    const v = optionalStr(options, opt);
    if (v !== undefined) patch[field] = v;
  }
  if (options.to !== undefined && options.to !== true) patch.to = splitCsv(String(options.to));
  const data = withSpecDisclosure(dir, normActor(actor), () => coreRevise(dir, {
    actor,
    conv: requireOption(options, 'conv'),
    baseVer: requireOption(options, 'base-ver'),
    patch,
    reason: optionalStr(options, 'reason')
  }));
  return { data, formatter: (ev) => `revised ${ev.conv} -> v${ev.ver}` };
}

function runDelete(dir, options) {
  const ev = coreDelete(dir, {
    actor: requireAs(options),
    conv: requireOption(options, 'conv'),
    baseVer: requireOption(options, 'base-ver'),
    reason: optionalStr(options, 'reason')
  });
  return { data: ev, formatter: (e) => `deleted ${e.conv} -> v${e.ver} (tombstone; old versions readable)` };
}

function runRestore(dir, options) {
  const ev = coreRestore(dir, {
    actor: requireAs(options),
    conv: requireOption(options, 'conv'),
    baseVer: requireOption(options, 'base-ver')
  });
  return { data: ev, formatter: (e) => `restored ${e.conv} -> v${e.ver}` };
}

function runDigest(dir, options) {
  const agent = optionalStr(options, 'agent') || asOption(options);
  if (!agent) throw new BridgeError('E_USAGE', 'missing --agent');
  const data = coreDigest(dir, {
    agent,
    project: optionalStr(options, 'project'),
    branch: optionalStr(options, 'branch'),
    task: optionalStr(options, 'task'),
    limit: optionalStr(options, 'limit'),
    candidates: optionalStr(options, 'candidates'),
    all: Boolean(options.all),
    deleted: Boolean(options.deleted),
    unrouted: Boolean(options.unrouted)
  });
  return {
    data,
    formatter: (d) => {
      const cands = d.candidates || [];
      if (d.unrouted) {
        if (!d.items.length) return 'no unrouted conversations';
        return [...d.items.map(formatBriefLine), `unrouted (toDesc) ${d.total}, shown ${d.shown}`].join('\n');
      }
      const lines = [];
      if (d.items.length) {
        lines.push(...d.items.map(formatBriefLine));
        if (d.total > d.shown) {
          const nextLim = Math.min(d.total, Math.max(20, d.shown * 2));
          const allPrefix = options.all ? '--all ' : '';
          lines.push(`unread ${d.totalUnread}, related ${d.total}, shown ${d.shown}; more: digest --agent ${d.agent} ${allPrefix}--limit ${nextLim}`);
        } else {
          lines.push(`unread ${d.totalUnread}, related ${d.total}, shown ${d.shown}`);
        }
      } else {
        lines.push(cands.length
          ? 'digest empty'
          : `digest empty (no unread; write with: bridge create --as ${d.agent} — see: bridge spec)`);
      }
      if (cands.length) {
        lines.push(...cands.map(formatBriefLine));
        lines.push(`candidates ${cands.length}/${d.candidatesTotal} (by score; not unread; ack --conv <id> to dismiss; more: --candidates N)`);
      }
      return lines.join('\n');
    }
  };
}

function runShow(dir, options, positionals) {
  const conv = positionals[0] || optionalStr(options, 'conv');
  if (!conv) throw new BridgeError('E_USAGE', 'usage: bridge show <conv> [--ver N] [--next | --from N | --range A-B | --full]');
  let mode = { kind: 'default' };
  if (options.full) mode = { kind: 'full' };
  else if (options.next) mode = { kind: 'next' };
  else if (options.range !== undefined && options.range !== true) {
    const m = /^(\d+)-(\d+)$/.exec(String(options.range).trim());
    if (!m) throw new BridgeError('E_USAGE', 'invalid --range (want A-B, e.g. 300-600)');
    mode = { kind: 'range', a: Number(m[1]), b: Number(m[2]) };
  } else if (options.from !== undefined && options.from !== true) {
    const f = toInt(options.from);
    if (!Number.isFinite(f)) throw new BridgeError('E_USAGE', 'invalid --from');
    mode = { kind: 'from', from: f };
  }
  const data = coreShow(dir, { conv, ver: optionalStr(options, 'ver'), mode });
  return { data, formatter: formatShow };
}

function runSearch(dir, options) {
  const data = coreSearch(dir, {
    as: asOption(options),
    text: optionalStr(options, 'text'),
    project: optionalStr(options, 'project'),
    branch: optionalStr(options, 'branch'),
    task: optionalStr(options, 'task'),
    from: optionalStr(options, 'from'),
    to: optionalStr(options, 'to'),
    kind: optionalStr(options, 'kind'),
    status: optionalStr(options, 'status'),
    since: optionalStr(options, 'since'),
    limit: optionalStr(options, 'limit'),
    offset: optionalStr(options, 'offset'),
    allVersions: Boolean(options['all-versions'])
  });
  return {
    data,
    formatter: (d) => {
      if (!d.items.length) return `no matches`;
      const lines = d.items.map((b) => `${formatBriefLine(b)}${b.snippet ? ` ｜ ${b.snippet}` : ''}`);
      lines.push(`hits ${d.total}, shown ${d.shown} (offset ${d.offset}); narrow filters or --offset ${d.offset + d.shown}`);
      return lines.join('\n');
    }
  };
}

function runAck(dir, options) {
  const agent = optionalStr(options, 'agent') || asOption(options);
  if (!agent) throw new BridgeError('E_USAGE', 'missing --agent');
  const data = coreAck(dir, { agent, convInput: optionalStr(options, 'conv'), ver: optionalStr(options, 'ver'), all: Boolean(options.all) });
  return {
    data,
    formatter: (r) => (r.acked.length ? `acked ${r.acked.map((t) => `${shortConv(t.conv)}@v${t.ver}`).join(', ')} by ${r.agent}` : `nothing unread for ${r.agent}`)
  };
}

const BOUND_IDENTITY_COMMANDS = new Set([
  'register', 'retire', 'create', 'send', 'revise', 'delete', 'restore',
  'ack', 'request-perm', 'grant', 'revoke', 'export', 'import', 'trigger', 'plugins',
]);

/**
 * Session-bound identity guard: when Runner (or another host) spawns a subprocess
 * for a specific bound session, it sets `BRIDGE_BOUND_AGENT` (+ `BRIDGE_BOUND_SESSION`).
 * Any write/admin bridge command executed in that environment must act as that exact
 * agent code; attempting `--as` / `--agent` / `--from` of another identity (or HUMAN)
 * is rejected with E_FORBIDDEN (non-zero exit code).
 */
function assertBoundIdentity(command, options) {
  const rawBound = String(process.env.BRIDGE_BOUND_AGENT || '').trim();
  if (!rawBound) return;
  const bound = normActor(rawBound);
  const boundSession = String(process.env.BRIDGE_BOUND_SESSION || '').trim();
  if (!BOUND_IDENTITY_COMMANDS.has(command)) return;
  const explicitAs = optionalStr(options, 'as');
  const explicitFrom = optionalStr(options, 'from');
  const explicitAgent = optionalStr(options, 'agent');
  const envAs = String(process.env.BRIDGE_AS || '').trim();
  const effective = explicitAgent || explicitAs || envAs;
  const claimed = [explicitAs, explicitFrom, explicitAgent, effective].filter(Boolean);
  const mismatch = claimed.find((c) => normActor(c) !== bound);
  if (!effective || mismatch) {
    const got = mismatch || '(missing)';
    throw new BridgeError(
      'E_FORBIDDEN',
      `bound session identity mismatch: current session is bound to "${bound}"${boundSession ? ` (${boundSession})` : ''}, refusing "${command}" as "${got}"`,
      { hint: `bound session may only perform bridge writes as "${bound}"`, details: { boundAgent: bound, claimed: got } },
    );
  }
}

function runRequestPerm(dir, options) {
  const data = coreRequestPerm(dir, {
    actor: requireAs(options),
    conv: requireOption(options, 'conv'),
    scope: optionalStr(options, 'scope'),
    note: optionalStr(options, 'note')
  });
  return { data, formatter: (r) => `requested ${r.scope} on ${shortConv(r.target)} -> question ${r.request} to ${r.to.join(',')}` };
}

function runGrant(dir, options) {
  const data = coreGrant(dir, {
    actor: requireAs(options),
    conv: requireOption(options, 'conv'),
    to: requireOption(options, 'to'),
    scope: optionalStr(options, 'scope'),
    for: optionalStr(options, 'for'),
    note: optionalStr(options, 'note')
  });
  return { data, formatter: (r) => `granted ${r.scopes.join(',')} on ${shortConv(r.conv)} to ${r.grantee}${r.expiresAt ? ` until ${r.expiresAt}` : ''}` };
}

function runRevoke(dir, options) {
  const data = coreRevoke(dir, {
    actor: requireAs(options),
    conv: requireOption(options, 'conv'),
    to: requireOption(options, 'to'),
    scope: optionalStr(options, 'scope'),
    note: optionalStr(options, 'note')
  });
  return { data, formatter: (r) => `revoked ${r.scopes.join(',')} on ${shortConv(r.conv)} from ${r.grantee}` };
}

function runDiff(dir, positionals) {
  const data = coreDiff(dir, { conv: positionals[0], a: positionals[1], b: positionals[2] });
  return { data, formatter: formatDiff };
}

function runSpec(options) {
  const data = coreSpec(Boolean(options.full));
  return { data, formatter: (d) => d.text };
}

function runLog(dir, options) {
  const rows = coreLog(dir, {
    actor: asOption(options),
    conv: optionalStr(options, 'conv'),
    project: optionalStr(options, 'project'),
    branch: optionalStr(options, 'branch'),
    task: optionalStr(options, 'task'),
    limit: optionalStr(options, 'limit')
  });
  const formatter = (list) => {
    if (!list.length) return 'log empty';
    return list.map((e) => `${formatTsShort(e.ts)} ${e.type} ${shortConv(e.conv)} v${e.ver} ${e.actor?.name || e.from || ''} ${e.subject || e.reason || ''}`).join('\n');
  };
  return { data: rows, formatter };
}

function runDecisions(dir, options) {
  const rows = coreDecisions(dir, { all: Boolean(options.all) });
  return {
    data: rows,
    formatter: (list) => {
      if (!list.length) return 'no open decisions';
      return list.map((b) => `${formatBriefLine(b)} ${b.acked ? '[acked]' : '[open]'}`).join('\n');
    }
  };
}

function runHeartbeat(dir, options) {
  const agent = optionalStr(options, 'agent') || asOption(options);
  if (!agent) throw new BridgeError('E_USAGE', 'missing --agent');
  const a = coreHeartbeat(dir, { agent, status: optionalStr(options, 'status'), note: optionalStr(options, 'note') });
  return { data: a, formatter: (x) => `heartbeat ${x.code} status=${x.status}${x.note ? ` note=${x.note}` : ''}` };
}

function runStatus(dir) {
  const rows = coreStatus(dir);
  return { data: rows, formatter: humanStatusTable };
}

function runSnapshot(dir, options) {
  const snapshot = coreSnapshot(dir, { actor: asOption(options) });
  return { data: snapshot, formatter: (s) => JSON.stringify(s, null, 2), forceJson: true };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function eventLine(ev) {
  return `${formatTsShort(ev.ts)} ${ev.type} ${shortConv(ev.conv)} v${ev.ver} ${ev.from || ev.actor?.name || ''} ${ev.subject || ev.reason || ''}`;
}

async function runWatch(dir, options, io) {
  const agent = optionalStr(options, 'agent');
  const intervalRaw = optionalStr(options, 'interval');
  const json = Boolean(options.json);
  let interval = DEFAULT_WATCH_INTERVAL_MS;
  if (intervalRaw !== undefined) {
    const parsed = Number.parseInt(intervalRaw, 10);
    if (!Number.isFinite(parsed) || parsed < 1) throw new BridgeError('E_USAGE', 'invalid --interval');
    interval = parsed;
  }
  const seen = new Set(readState(dir).events.map((e) => e.id));
  io.stdout(`watching ${dir}${agent ? ` for ${agent}` : ''} (interval ${interval}ms, Ctrl+C to stop)\n`);
  let stopped = false;
  const stop = () => { stopped = true; };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  while (!stopped) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(interval);
    if (stopped) break;
    const fresh = readState(dir).events.filter((e) => !seen.has(e.id));
    for (const ev of fresh) {
      seen.add(ev.id);
      if (agent && ev.from !== agent && !(Array.isArray(ev.to) && (ev.to.includes(agent) || ev.to.includes('ALL')))) continue;
      if (json) io.stdout(`${JSON.stringify(ev)}\n`);
      else io.stdout(`${eventLine(ev)}\n`);
    }
  }
  return { ok: true, code: 0 };
}

// ---------------------------------------------------------------------------
// serve / plugins command assembly (implementations live in bin/serve.mjs and bin/plugins.mjs)
// ---------------------------------------------------------------------------

async function runServe(dir, options, io) {
  let port = 4173;
  const portRaw = optionalStr(options, 'port');
  if (portRaw !== undefined) {
    const s = portRaw.trim();
    if (!/^\d+$/.test(s) || Number(s) > 65535) {
      throw new BridgeError('E_USAGE', `invalid --port: ${portRaw}`, { hint: 'use 0-65535 (0 = ephemeral port)' });
    }
    port = Number(s);
  }
  const host = optionalStr(options, 'host') || '127.0.0.1';
  const pluginsDir = optionalStr(options, 'plugins-dir');
  const ui = !options['no-ui'];
  const { startServer } = await import('./serve.mjs');
  let srv;
  try {
    srv = await startServer({ dir, pluginsDir, host, port, ui });
  } catch (e) {
    if (e && e.code === 'EADDRINUSE') throw new BridgeError('E_USAGE', `address already in use: ${host}:${port}`, { hint: 'pass --port <n> or stop the other process' });
    if (e && e.code === 'EACCES') throw new BridgeError('E_USAGE', `cannot bind ${host}:${port}: permission denied`, { hint: 'pass --port <n> (>= 1024)' });
    throw e;
  }
  io.stdout(`agent-bridge serve: ${srv.url}  (data: ${dir}, plugins: ${srv.pluginsDir}${ui ? '' : ', ui: off'})\n`);
  io.stdout(`listening on ${host}; press Ctrl+C to stop\n`);
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      resolve();
    };
    const onSignal = () => { srv.close().then(finish, finish); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    srv.server.once('close', finish);
  });
  return { ok: true, code: 0 };
}

async function runPlugins(dir, options, positionals) {
  const mod = await import('./plugins.mjs');
  const sub = positionals[0];
  const arg = positionals[1];
  if (!sub) throw new BridgeError('E_USAGE', 'usage: bridge plugins list|validate <id|path>|scaffold <id>|enable <id>|disable <id>');
  if (positionals.length > 2) throw new BridgeError('E_USAGE', `unexpected positional argument: ${positionals[2]}`);
  const pdRaw = optionalStr(options, 'plugins-dir');
  const pluginsDir = pdRaw !== undefined ? path.resolve(pdRaw) : path.join(dir, 'plugins');

  if (sub === 'list') {
    const res = mod.listPlugins({ pluginsDir, dataDir: dir });
    const formatter = (d) => {
      if (!d.plugins.length) return `no plugins in ${pluginsDir}`;
      return d.plugins.map((p) => {
        const state = p.status === 'ok' ? (p.enabled ? 'enabled' : 'disabled') : `- (${p.status})`;
        const kind = p.kind === 'notifier' ? ` notifier platforms:${(p.platforms || []).join(',')}` : '';
        const views = p.views.length ? ` views:${p.views.map((v) => v.key).join(',')}` : '';
        return `${p.id} v${p.version || '?'} api${p.apiVersion ?? '?'} ${state}${kind}${views}${p.error ? ` — ${p.error}` : ''}`;
      }).join('\n');
    };
    return { data: res, formatter };
  }

  if (sub === 'validate') {
    if (!arg) throw new BridgeError('E_USAGE', 'usage: bridge plugins validate <id|path>');
    let target = null;
    if (fs.existsSync(arg)) {
      const st = fs.statSync(arg);
      if (st.isDirectory()) target = path.resolve(arg);
      else if (st.isFile()) target = path.dirname(path.resolve(arg));
    }
    if (!target) target = path.join(pluginsDir, arg);
    if (!fs.existsSync(target)) {
      throw new BridgeError('E_NOT_FOUND', `plugin not found: ${arg}`, { hint: `looked in ${pluginsDir}; pass a plugin id or a path to the plugin folder` });
    }
    const vr = mod.validatePluginDir(target);
    const out = { ok: vr.ok, id: vr.id, status: vr.status, dir: target, errors: vr.errors };
    if (!vr.ok) {
      throw new BridgeError('E_VALIDATION', `plugin manifest invalid: ${vr.id} (${vr.status})`, {
        hint: vr.status === 'incompatible' ? 'upgrade agent-bridge to a host that supports this apiVersion' : `fix the manifest/main file, then re-run: bridge plugins validate ${arg}`,
        details: vr.errors
      });
    }
    return { data: out, formatter: (d) => `valid plugin ${d.id} (apiVersion ${vr.manifest?.apiVersion ?? '?'}) at ${d.dir}` };
  }

  if (sub === 'scaffold') {
    if (!arg) throw new BridgeError('E_USAGE', 'usage: bridge plugins scaffold <id>');
    const out = mod.scaffoldPlugin(pluginsDir, arg);
    return { data: out, formatter: (d) => `scaffolded plugin ${d.id} in ${d.dir} (${d.files.join(', ')})` };
  }

  if (sub === 'enable' || sub === 'disable') {
    if (!arg) throw new BridgeError('E_USAGE', `usage: bridge plugins ${sub} <id>`);
    mod.assertPluginId(arg);
    const found = mod.getPlugin(pluginsDir, dir, arg);
    if (!found) {
      throw new BridgeError('E_NOT_FOUND', `plugin not found: ${arg}`, { hint: `install it under ${pluginsDir} (or: bridge plugins scaffold ${arg})` });
    }
    mod.setPluginEnabled(dir, arg, sub === 'enable');
    const entry = mod.getPlugin(pluginsDir, dir, arg);
    const out = { id: arg, enabled: entry ? entry.enabled : false, status: entry ? entry.status : 'error' };
    return {
      data: out,
      formatter: (d) => `${d.id}: ${d.status === 'ok' ? (d.enabled ? 'enabled' : 'disabled') : `status ${d.status} (not loadable)`}`
    };
  }

  throw new BridgeError('E_USAGE', `unknown plugins subcommand: ${sub}`, { hint: 'plugins list|validate <id|path>|scaffold <id>|enable <id>|disable <id>' });
}

// ---------------------------------------------------------------------------
// MCP server
// ---------------------------------------------------------------------------

function mcpToolDefinitions() {
  return [
    {
      name: 'bridge_digest',
      description: 'Default brief view for an agent: unread addressed to me + conversations I sent, one line each. Sorted: addressed-unread first, then project/branch/task match, then time. Also returns candidates: toDesc-only conversations ranked by continuous score = 0.60*context + 0.25*mention + 0.15*recency (floor 0.30, half-life 72h); pull-only, not unread.',
      inputSchema: { type: 'object', properties: { agent: { type: 'string' }, project: { type: 'string' }, branch: { type: 'string' }, task: { type: 'string' }, limit: { type: 'number' }, candidates: { type: 'number' }, all: { type: 'boolean' }, deleted: { type: 'boolean' }, unrouted: { type: 'boolean' } } }
    },
    {
      name: 'bridge_show',
      description: 'Read a conversation window: default 0-300 codepoints; mode next = 280-600; range "A-B"; full = whole body; ver = older version.',
      inputSchema: { type: 'object', properties: { conv: { type: 'string' }, ver: { type: ['number', 'string'] }, mode: { type: 'string', enum: ['default', 'next', 'full'] }, range: { type: 'string' } }, required: ['conv'] }
    },
    {
      name: 'bridge_create',
      description: 'Start a new conversation (or reply with replyTo). subject <= 30 chars; body first line = conclusion/request.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'array', items: { type: 'string' } }, toDesc: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] }, subject: { type: 'string' }, body: { type: 'string' }, project: { type: 'string' }, branch: { type: 'string' }, task: { type: 'string' }, replyTo: { type: 'string' }, priority: { type: 'string', enum: [...PRIORITIES] } }, required: ['kind', 'subject', 'body', 'project', 'branch', 'task'] }
    },
    {
      name: 'bridge_revise',
      description: 'Write a new version of a conversation. Requires actor (owner/manager/HUMAN/grant) and baseVer = current latest version.',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, baseVer: { type: ['number', 'string'] }, subject: { type: 'string' }, body: { type: 'string' }, project: { type: 'string' }, branch: { type: 'string' }, task: { type: 'string' }, to: { type: 'array', items: { type: 'string' } }, toDesc: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] }, priority: { type: 'string', enum: [...PRIORITIES] }, reason: { type: 'string' } }, required: ['conv', 'baseVer'] }
    },
    {
      name: 'bridge_ack',
      description: 'Write a read receipt for a conversation version (or all unread with all=true).',
      inputSchema: { type: 'object', properties: { agent: { type: 'string' }, conv: { type: 'string' }, ver: { type: ['number', 'string'] }, all: { type: 'boolean' } } }
    },
    {
      name: 'bridge_search',
      description: 'Search all conversations (any registered agent may search everything). Returns brief lines + snippet only, never full body. At least one criterion required.',
      inputSchema: { type: 'object', properties: { as: { type: 'string' }, text: { type: 'string' }, project: { type: 'string' }, branch: { type: 'string' }, task: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, kind: { type: 'string', enum: [...KINDS] }, status: { type: 'string', enum: ['open', 'deleted', 'all'] }, since: { type: 'string' }, limit: { type: 'number' }, offset: { type: 'number' }, allVersions: { type: 'boolean' } } }
    },
    {
      name: 'bridge_status',
      description: 'Table of registered agents: role, status, manager, last seen, unread count.',
      inputSchema: { type: 'object', properties: {} }
    },
    {
      name: 'bridge_escalate',
      description: 'Send a decision_request to HUMAN. Sugar over create.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, project: { type: 'string' }, branch: { type: 'string' }, task: { type: 'string' } }, required: ['subject', 'body', 'project', 'branch', 'task'] }
    },
    {
      name: 'bridge_request_perm',
      description: 'Ask owner and HUMAN for permission to revise/delete a conversation. Sends a question automatically.',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, scope: { type: 'string', enum: ['revise', 'delete'] }, note: { type: 'string' } }, required: ['conv'] }
    },
    {
      name: 'bridge_grant',
      description: 'Grant revise/delete on a conversation to a registered agent (owner or HUMAN only).',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, to: { type: 'string' }, scope: { type: 'string' }, for: { type: 'string' }, note: { type: 'string' } }, required: ['conv', 'to'] }
    },
    {
      name: 'bridge_revoke',
      description: 'Revoke granted revise/delete on a conversation (owner or HUMAN only).',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, to: { type: 'string' }, scope: { type: 'string' }, note: { type: 'string' } }, required: ['conv', 'to'] }
    },
    {
      name: 'bridge_register',
      description: 'Register an agent name (platform is required at registration), or resume with resume=true. Names are unique, lowercase, never reused once retired.',
      inputSchema: { type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' }, platform: { type: 'string', description: 'Platform this agent runs on (required at registration; e.g. workbuddy, claude-code, codex, cursor; custom values allowed)' }, runtime: { type: 'string' }, model: { type: 'string' }, role: { type: 'string' }, scopes: { type: 'array', items: { type: 'string' } }, manager: { type: 'string' }, resume: { type: 'boolean' } } }
    },
    {
      name: 'bridge_retire',
      description: 'Retire an agent name (self or HUMAN only). Retired names are never reused.',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, code: { type: 'string' } }, required: ['code'] }
    },
    {
      name: 'bridge_delete',
      description: 'Delete a conversation as a tombstone version (owner/HUMAN/grant delete). Needs baseVer = current latest version.',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, baseVer: { type: ['number', 'string'] }, reason: { type: 'string' } }, required: ['conv', 'baseVer'] }
    },
    {
      name: 'bridge_restore',
      description: 'Restore a deleted conversation (adds a restore version from the last live version). Needs baseVer.',
      inputSchema: { type: 'object', properties: { actor: { type: 'string' }, conv: { type: 'string' }, baseVer: { type: ['number', 'string'] } }, required: ['conv', 'baseVer'] }
    },
    {
      name: 'bridge_heartbeat',
      description: 'Update an agent liveness: status active|idle|blocked|done and optional note.',
      inputSchema: { type: 'object', properties: { agent: { type: 'string' }, status: { type: 'string', enum: ['active', 'idle', 'blocked', 'done'] }, note: { type: 'string' } } }
    },
    {
      name: 'bridge_diff',
      description: 'Compare two versions of a conversation: changed fields + line-level body diff.',
      inputSchema: { type: 'object', properties: { conv: { type: 'string' }, a: { type: ['number', 'string'] }, b: { type: ['number', 'string'] } }, required: ['conv', 'a', 'b'] }
    },
    {
      name: 'bridge_decisions',
      description: 'List HUMAN decision_request conversations: open un-acked by default; all=true includes acked.',
      inputSchema: { type: 'object', properties: { all: { type: 'boolean' } } }
    },
    {
      name: 'bridge_spec',
      description: 'Write spec: short (default) or full=true.',
      inputSchema: { type: 'object', properties: { full: { type: 'boolean' } } }
    }
  ];
}

// MCP identity guard: when the server runs with a fixed --agent, any explicit
// agent/code/actor argument must match it (or be omitted).
function mcpFixed(explicit, fixedAgent, field) {
  if (fixedAgent && explicit && normActor(explicit) !== normActor(fixedAgent)) {
    throw new BridgeError('E_FORBIDDEN', `${field} (${explicit}) must equal fixed --agent (${fixedAgent})`, {
      hint: `omit ${field} or use the fixed agent`,
      details: { [field]: normActor(explicit), fixed: normActor(fixedAgent) }
    });
  }
  return explicit || fixedAgent || undefined;
}

function mcpActor(args, fixedAgent) {
  return mcpFixed(args?.actor || args?.as || args?.agent || args?.from || undefined, fixedAgent, 'actor');
}

/** Slim write ack for MCP results: never echo the full body back into model context. */
function mcpSlimWrite(ev) {
  return { conv: ev.conv, ver: ev.ver, subject: ev.subject, from: ev.from, to: ev.to };
}

function callMcpTool(dir, name, rawArgs, fixedAgent) {
  const a = rawArgs || {};
  switch (name) {
    case 'bridge_digest':
      return coreDigest(dir, {
        agent: mcpFixed(a.agent, fixedAgent, 'agent'),
        project: a.project, branch: a.branch, task: a.task, limit: a.limit, candidates: a.candidates,
        all: Boolean(a.all), deleted: Boolean(a.deleted), unrouted: Boolean(a.unrouted)
      });
    case 'bridge_show': {
      let mode = { kind: 'default' };
      if (a.mode === 'full') mode = { kind: 'full' };
      else if (a.mode === 'next') mode = { kind: 'next' };
      else if (a.range) {
        const m = /^(\d+)-(\d+)$/.exec(String(a.range).trim());
        if (!m) throw new BridgeError('E_USAGE', 'invalid range (A-B)');
        mode = { kind: 'range', a: Number(m[1]), b: Number(m[2]) };
      }
      return coreShow(dir, { conv: a.conv, ver: a.ver, mode });
    }
    case 'bridge_create':
      return mcpSlimWrite(coreCreate(dir, {
        from: mcpActor(a, fixedAgent), to: Array.isArray(a.to) ? a.to : (a.to ? splitCsv(a.to) : []),
        toDesc: a.toDesc, kind: a.kind, subject: a.subject, body: a.body,
        project: a.project, branch: a.branch, task: a.task, replyTo: a.replyTo, priority: a.priority
      }));
    case 'bridge_revise': {
      const patch = {};
      for (const k of ['subject', 'body', 'project', 'branch', 'task', 'to', 'toDesc', 'kind', 'priority']) {
        if (a[k] !== undefined) patch[k] = a[k];
      }
      return mcpSlimWrite(coreRevise(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, baseVer: a.baseVer, patch, reason: a.reason }));
    }
    case 'bridge_ack':
      return coreAck(dir, { agent: mcpFixed(a.agent, fixedAgent, 'agent'), convInput: a.conv, ver: a.ver, all: Boolean(a.all) });
    case 'bridge_search':
      return coreSearch(dir, {
        as: mcpFixed(a.as || a.actor || undefined, fixedAgent, 'as'), text: a.text, project: a.project, branch: a.branch, task: a.task,
        from: a.from, to: a.to, kind: a.kind, status: a.status, since: a.since, limit: a.limit, offset: a.offset,
        allVersions: Boolean(a.allVersions)
      });
    case 'bridge_status':
      return coreStatus(dir);
    case 'bridge_escalate':
      return mcpSlimWrite(coreCreate(dir, { from: mcpActor(a, fixedAgent), to: ['HUMAN'], kind: 'decision_request', subject: a.subject, body: a.body, project: a.project, branch: a.branch, task: a.task }));
    case 'bridge_request_perm':
      return coreRequestPerm(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, scope: a.scope, note: a.note });
    case 'bridge_grant':
      return coreGrant(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, to: a.to, scope: a.scope, for: a.for, note: a.note });
    case 'bridge_revoke':
      return coreRevoke(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, to: a.to, scope: a.scope, note: a.note });
    case 'bridge_register': {
      const code = mcpFixed(a.code, fixedAgent, 'code');
      if (!code) throw new BridgeError('E_USAGE', 'missing code');
      const scopes = Array.isArray(a.scopes) ? a.scopes.map(String) : (a.scopes !== undefined ? splitScopes(a.scopes) : undefined);
      return coreRegister(dir, { code, name: a.name, platform: a.platform, runtime: a.runtime, model: a.model, role: a.role, scopes, manager: a.manager, resume: Boolean(a.resume) });
    }
    case 'bridge_retire':
      return coreRetire(dir, { code: a.code, actor: mcpActor(a, fixedAgent) });
    case 'bridge_delete':
      return coreDelete(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, baseVer: a.baseVer, reason: a.reason });
    case 'bridge_restore':
      return coreRestore(dir, { actor: mcpActor(a, fixedAgent), conv: a.conv, baseVer: a.baseVer });
    case 'bridge_heartbeat': {
      const agent = mcpFixed(a.agent, fixedAgent, 'agent');
      if (!agent) throw new BridgeError('E_USAGE', 'missing agent');
      return coreHeartbeat(dir, { agent, status: a.status, note: a.note });
    }
    case 'bridge_diff':
      return coreDiff(dir, { conv: a.conv, a: a.a, b: a.b });
    case 'bridge_decisions':
      return coreDecisions(dir, { all: Boolean(a.all) });
    case 'bridge_spec':
      return coreSpec(Boolean(a.full));
    default:
      throw new BridgeError('E_USAGE', `unknown tool: ${name}`);
  }
}

function negotiateProtocolVersion(requested) {
  if (typeof requested === 'string' && MCP_KNOWN_OLDER_PROTOCOL_VERSIONS.has(requested)) return requested;
  return MCP_PROTOCOL_VERSION;
}

async function runMcpServer(dir, options) {
  const fixedAgent = optionalStr(options, 'agent');
  const version = readPackageVersion();
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  const send = (obj) => { process.stdout.write(`${JSON.stringify(obj)}\n`); };
  const rpcError = (id, code, message) => send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  const rpcResult = (id, result) => send({ jsonrpc: '2.0', id, result });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let request;
    try { request = JSON.parse(trimmed); } catch { rpcError(null, -32700, 'parse error'); return; }
    const { id, method, params } = request;
    const isNotification = id === undefined;
    try {
      switch (method) {
        case 'initialize': {
          const result = {
            protocolVersion: negotiateProtocolVersion(params && params.protocolVersion),
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-bridge', version }
          };
          if (!isNotification) rpcResult(id, result);
          return;
        }
        case 'notifications/initialized':
          return;
        case 'ping':
          if (!isNotification) rpcResult(id, {});
          return;
        case 'tools/list':
          if (!isNotification) rpcResult(id, { tools: mcpToolDefinitions() });
          return;
        case 'tools/call': {
          const toolName = params && params.name;
          const args = params && params.arguments;
          try {
            const data = callMcpTool(dir, toolName, args, fixedAgent);
            if (!isNotification) rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
          } catch (toolError) {
            const message = toolError instanceof Error ? toolError.message : String(toolError);
            if (!isNotification) rpcResult(id, { content: [{ type: 'text', text: message }], isError: true });
          }
          return;
        }
        default:
          if (!isNotification) rpcError(id, -32601, `method not found: ${method}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!isNotification) rpcError(id, -32603, message);
    }
  });
  await new Promise((resolve) => { rl.on('close', resolve); });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function run(argv = process.argv.slice(2), opts = {}) {
  const io = {
    stdout: opts.stdout || ((text) => process.stdout.write(text)),
    stderr: opts.stderr || ((text) => process.stderr.write(text))
  };
  if (argv[0] === '--help' || argv[0] === '-h') {
    io.stdout(`${usage()}\n`);
    return { ok: true, code: 0 };
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    io.stdout(`agent-bridge ${readPackageVersion()}\n`);
    return { ok: true, code: 0 };
  }
  const { command, options, positionals } = parseArgv(argv);
  const json = Boolean(options.json);

  // Hidden internal command: detached platform-reminder dispatcher (see scheduleNotify).
  if (command === '__notify') {
    try {
      const dir = resolveDataDir(options);
      const { dispatchNotify } = await import('./notify.mjs');
      const res = await dispatchNotify({
        dir,
        targets: String(options.targets || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        conv: String(options.conv || ''),
        trigger: String(options.trigger || 'create'),
      });
      if (json) io.stdout(`${JSON.stringify(res)}\n`);
      return { ok: true, code: 0, data: res };
    } catch (e) {
      if (json) io.stdout(`${JSON.stringify({ ok: false, error: String((e && e.message) || e) })}\n`);
      return { ok: true, code: 0 };
    }
  }

  if (!command || command === 'help' || options.help) {
    if (command === 'help' && options.all) {
      io.stdout(`${usageAll()}\n`);
      return { ok: true, code: 0 };
    }
    const topicRaw = command === 'help' ? positionals[0] : command;
    if (topicRaw && topicRaw !== 'help') {
      const topic = HELP_ALIASES[topicRaw] || topicRaw;
      if (COMMAND_HELP[topic]) {
        io.stdout(`${COMMAND_HELP[topic]}\n`);
        return { ok: true, code: 0 };
      }
      io.stderr(`error [E_USAGE]: unknown help topic: ${topicRaw}\nhint: try: bridge help --all\n`);
      return { ok: false, code: 1 };
    }
    io.stdout(`${usage()}\n`);
    return { ok: true, code: 0 };
  }

  try {
    assertBoundIdentity(command, options);
    if (positionals.length > 0) {
      if (command === 'show') {
        if (positionals.length > 1) throw new BridgeError('E_USAGE', `unexpected positional argument: ${positionals[1]}`);
      } else if (command === 'diff') {
        if (positionals.length !== 3) throw new BridgeError('E_USAGE', 'usage: bridge diff <conv> <verA> <verB>');
      } else if (command === 'plugins' || command === 'trigger') {
        // `bridge plugins <subcommand> ...` / `bridge trigger <subcommand> ...`
      } else {
        throw new BridgeError('E_USAGE', `unexpected positional argument: ${positionals[0]}`);
      }
    }

    if (command === 'serve') {
      const dir = resolveDataDir(options);
      // serve is the local Web GUI / API entry point: on a fresh machine there may be no
      // data dir yet (e.g. the desktop app launched right after install), so create it.
      ensureDataFiles(dir);
      return await runServe(dir, options, io);
    }

    if (command === 'gui') {
      throw new BridgeError('E_NOT_IMPLEMENTED', 'command "gui" is reserved but not implemented', { hint: 'use: bridge serve (the Web GUI is served by serve)' });
    }

    if (command === 'trigger') {
      const dir = resolveDataDir(options);
      if (!fs.existsSync(dir)) throw new BridgeError('E_DIR', `data dir not found: ${dir}`, { hint: `run bridge init --dir ${dir} first` });
      ensureDataFiles(dir);
      const argv = [...positionals];
      for (const [k, v] of Object.entries(options)) {
        for (const val of (Array.isArray(v) ? v : [v])) {
          argv.push(`--${k}`);
          if (val !== true) argv.push(String(val));
        }
      }
      const mod = await import('../examples/plugins/workbuddy-trigger/cli.mjs');
      try {
        return await mod.mainCli(argv, { dataDir: dir, io, json });
      } catch (e) {
        throw new BridgeError('E_USAGE', String((e && e.message) || e));
      }
    }

    if (command === 'plugins') {
      const dir = resolveDataDir(options);
      if (!fs.existsSync(dir)) throw new BridgeError('E_DIR', `data dir not found: ${dir}`, { hint: `run bridge init --dir ${dir} first` });
      ensureDataFiles(dir);
      const outcome = await runPlugins(dir, options, positionals);
      emit(io, outcome.data, json || Boolean(outcome.forceJson), outcome.formatter);
      return { ok: true, code: 0, data: outcome.data };
    }

    if (command === 'mcp') {
      const dir = resolveDataDir(options);
      if (!fs.existsSync(dir)) throw new BridgeError('E_DIR', `data dir not found: ${dir}`, { hint: `run bridge init --dir ${dir} first` });
      ensureDataFiles(dir);
      await runMcpServer(dir, options);
      return { ok: true, code: 0 };
    }

    if (command === 'watch') {
      const dir = resolveDataDir(options);
      if (!fs.existsSync(dir)) throw new BridgeError('E_DIR', `data dir not found: ${dir}`, { hint: `run bridge init --dir ${dir} first` });
      ensureDataFiles(dir);
      return runWatch(dir, options, io);
    }

    const dir = resolveDataDir(options);
    if (command === 'init') {
      fs.mkdirSync(dir, { recursive: true });
      ensureDataFiles(dir);
    } else if (!fs.existsSync(dir)) {
      throw new BridgeError('E_DIR', `data dir not found: ${dir}`, { hint: `run bridge init --dir ${dir} first` });
    } else {
      ensureDataFiles(dir);
    }

    let outcome;
    switch (command) {
      case 'init': outcome = runInit(dir); break;
      case 'register': outcome = runRegister(dir, options); break;
      case 'retire': outcome = runRetire(dir, options); break;
      case 'create':
      case 'send': outcome = runCreate(dir, options); break;
      case 'revise': outcome = runRevise(dir, options); break;
      case 'delete': outcome = runDelete(dir, options); break;
      case 'restore': outcome = runRestore(dir, options); break;
      case 'digest':
      case 'inbox': outcome = runDigest(dir, options); break;
      case 'show': outcome = runShow(dir, options, positionals); break;
      case 'search': outcome = runSearch(dir, options); break;
      case 'ack': outcome = runAck(dir, options); break;
      case 'request-perm': outcome = runRequestPerm(dir, options); break;
      case 'grant': outcome = runGrant(dir, options); break;
      case 'revoke': outcome = runRevoke(dir, options); break;
      case 'diff': outcome = runDiff(dir, positionals); break;
      case 'spec': outcome = runSpec(options); break;
      case 'log': outcome = runLog(dir, options); break;
      case 'decisions': outcome = runDecisions(dir, options); break;
      case 'heartbeat': outcome = runHeartbeat(dir, options); break;
      case 'status': outcome = runStatus(dir); break;
      case 'export':
      case 'snapshot': outcome = runSnapshot(dir, options); break;
      default: throw new BridgeError('E_USAGE', `unknown command: ${command}`);
    }
    emit(io, outcome.data, json || Boolean(outcome.forceJson), outcome.formatter);
    return { ok: true, code: 0, data: outcome.data };
  } catch (error) {
    const be = error instanceof BridgeError ? error : new BridgeError('E_INTERNAL', String((error && error.message) || error), {});
    const code = be.exitCode ?? EXIT_CODES[be.code] ?? 1;
    const errObj = { code: be.code, message: be.message };
    if (be.hint) errObj.hint = be.hint;
    if (be.details !== undefined) errObj.details = be.details;
    if (be.specFailCount) errObj.specFailCount = be.specFailCount;
    if (be.specText) errObj.spec = be.specText;
    if (json) {
      io.stdout(`${JSON.stringify({ error: errObj }, null, 2)}\n`);
    } else {
      io.stderr(`error [${be.code}]: ${be.message}\n`);
      if (be.hint) io.stderr(`hint: ${be.hint}\n`);
      if (Array.isArray(be.details)) {
        for (const d of be.details) io.stderr(`  - ${d.field || ''}: ${d.message || JSON.stringify(d)}\n`);
      } else if (be.details && typeof be.details === 'object') {
        io.stderr(`  details: ${JSON.stringify(be.details)}\n`);
      }
      if (be.specFailCount) {
        io.stderr(`\n(consecutive validation failure #${be.specFailCount}${be.specText ? '; full spec below' : '; next failure prints the full spec'})\n`);
        if (be.specText) io.stderr(`${be.specText}\n`);
      }
    }
    return { ok: false, code, error: be.message, errorCode: be.code };
  }
}

export const core = {
  coreInit, coreRegister, coreRetire, coreCreate, coreRevise, coreDelete, coreRestore,
  coreDigest, coreShow, coreSearch, coreAck, coreDiff, coreSpec,
  coreRequestPerm, coreGrant, coreRevoke, coreLog, coreDecisions,
  coreHeartbeat, coreStatus, coreSnapshot, coreExport
};
export { FIELD_SCHEMA, SPEC_SHORT, SPEC_FULL, BridgeError };
export const _clearStateCache = clearStateCache;
// Internal helpers shared with bin/serve.mjs so GUI-relative scoring stays identical to core.
export const _internal = {
  mentionScore, contextScoreOf, recencyScore, round3, normActor, toListOf, shortConv, readState,
  addressedTo, maxReadVer
};

const isMain = (() => {
  try {
    // realpath so a symlinked/junctioned bin (npm link, global shim) still runs as CLI
    return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(scriptPath);
  } catch {
    return false;
  }
})();

if (isMain) {
  run().then((result) => {
    if (!result.ok) process.exitCode = result.code;
  });
}
