#!/usr/bin/env node
// agent-bridge serve — local Web GUI host + JSON API over core (zero dependencies, node:http only).
// GUI identity is always HUMAN; every write goes through core.* (bin/bridge.mjs). See docs/gui/spec.md.
//
// Usage from CLI:  bridge serve [--host 127.0.0.1] [--port 4173] [--plugins-dir <dir>] [--no-ui]
// Programmatic:    const { url, port, close } = await startServer({ dir, pluginsDir, host, port, webRoot })

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { core, BridgeError, _internal } from './bridge.mjs';
import { buildTriggerStatus } from '../examples/plugins/workbuddy-trigger/src/status.mjs';
import { setRouteLabel, setHeadless } from '../examples/plugins/workbuddy-trigger/src/paths.mjs';
import {
  listPlugins, getPlugin, setPluginEnabled, readPluginState, writePluginState,
  assertPluginId, defaultPluginsDir, PLUGIN_ID_RE, PLUGIN_CSP, PLUGIN_MIME, unsafeRelativePath
} from './plugins.mjs';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

function runtimeScriptDir() {
  if (/^bridge(\.exe)?$/i.test(path.basename(process.execPath || ''))) return path.dirname(process.execPath);
  return path.dirname(fileURLToPath(import.meta.url));
}
const scriptDir = runtimeScriptDir();
const repoRoot = path.resolve(scriptDir, '..');
const DEFAULT_WEB_ROOT = path.join(repoRoot, 'web', 'dist');
const SDK_DIR = path.join(scriptDir, 'plugin-sdk', 'v1');
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB request body limit
const CANDIDATE_WEIGHTS = { context: 0.60, mention: 0.25, recency: 0.15 };
// HUMAN is not in agents.json; treat it as a viewer with code/name/role for toDesc mention scoring.
const HUMAN_PERSPECTIVE = { code: 'HUMAN', name: 'user', role: 'human' };
const SDK_FILES = {
  'bridge-plugin.js': 'text/javascript; charset=utf-8',
  'bridge-plugin.css': 'text/css; charset=utf-8'
};
const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm'
};
const PLUGIN_STATIC_HEADERS = {
  'Content-Security-Policy': PLUGIN_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  // Sandboxed plugin iframes have an opaque origin: ES modules need CORS to load from /plugins/<id>/ and /plugin-sdk/.
  'Access-Control-Allow-Origin': '*'
};

const VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

// ---------------------------------------------------------------------------
// Errors & HTTP helpers
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, code, message, { hint, details, headers } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.hint = hint;
    this.details = details;
    this.headers = headers;
  }
}

function httpStatusForCode(code) {
  switch (code) {
    case 'E_USAGE':
    case 'E_VALIDATION':
      return 400;
    case 'E_DIR':
    case 'E_NOT_FOUND':
      return 404;
    case 'E_CONFLICT':
      return 409;
    case 'E_FORBIDDEN':
      return 403;
    case 'E_NOT_IMPLEMENTED':
      return 501;
    case 'E_TOO_LARGE':
      return 413;
    default:
      return 500;
  }
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  res.end(body);
}

function sendError(res, err) {
  let status;
  let errObj;
  let headers = {};
  if (err instanceof HttpError) {
    status = err.status;
    errObj = { code: err.code, message: err.message };
    if (err.hint) errObj.hint = err.hint;
    if (err.details !== undefined) errObj.details = err.details;
    headers = err.headers || {};
  } else if (err instanceof BridgeError) {
    status = httpStatusForCode(err.code);
    errObj = { code: err.code, message: err.message };
    if (err.hint) errObj.hint = err.hint;
    if (err.details !== undefined) errObj.details = err.details;
    if (err.specFailCount) errObj.specFailCount = err.specFailCount;
    if (err.specText) errObj.spec = err.specText;
  } else {
    status = 500;
    errObj = { code: 'E_INTERNAL', message: String((err && err.message) || err || 'internal error') };
  }
  if (res.headersSent) {
    try { res.end(); } catch { /* ignore */ }
    return;
  }
  sendJson(res, status, { error: errObj }, headers);
}

function requireMethod(method, allowed) {
  if (!allowed.includes(method)) {
    throw new HttpError(405, 'E_USAGE', `method ${method} not allowed; use ${allowed.join(', ')}`, {
      headers: { Allow: allowed.join(', ') }
    });
  }
}

function apiNotFound(method, pathname) {
  return new HttpError(404, 'E_NOT_FOUND', `unknown API route: ${method} ${pathname}`);
}

function safeDecode(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    throw new HttpError(400, 'E_USAGE', 'malformed URL encoding');
  }
}

function isTruthy(v) {
  if (v === null || v === undefined) return false;
  const s = String(v).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(s);
}

function queryStr(q, name) {
  const v = q.get(name);
  return v === null ? undefined : v;
}

async function readBodyText(req, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > limit) {
      tooLarge = true;
      chunks.length = 0;
    } else if (!tooLarge) {
      chunks.push(buf);
    }
  }
  if (tooLarge) {
    throw new HttpError(413, 'E_TOO_LARGE', `request body exceeds ${limit} bytes`, { details: { limit, got: size } });
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonBody(req, { limit = MAX_BODY_BYTES, allowEmpty = true } = {}) {
  const text = await readBodyText(req, limit);
  if (!text.trim()) {
    if (allowEmpty) return {};
    throw new HttpError(400, 'E_USAGE', 'request body is required (JSON)');
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new HttpError(400, 'E_USAGE', `invalid JSON body: ${e.message}`);
  }
}

async function readJsonObject(req) {
  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'E_USAGE', 'JSON body must be an object');
  }
  return body;
}

// ---------------------------------------------------------------------------
// Snapshot-derived helpers (read model only; never touches data/* on disk directly)
// ---------------------------------------------------------------------------

function shortConv(conv) {
  const s = String(conv ?? '');
  const i = s.lastIndexOf('-');
  return i >= 0 ? s.slice(i + 1) : s.slice(-4);
}

function buildReadIndex(reads) {
  const idx = new Map();
  for (const r of Array.isArray(reads) ? reads : []) {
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

function briefFromSnapshot(c, readIdx) {
  const to = Array.isArray(c.to) ? c.to : [];
  const addressed = to.includes('ALL') || to.includes('HUMAN');
  const unread = addressed && c.latestVer > maxReadVer(readIdx, c.conv, 'HUMAN');
  const versions = Array.isArray(c.versions) ? c.versions : [];
  const lastLive = [...versions].reverse().find((v) => v.type !== 'delete');
  return {
    conv: c.conv,
    short: shortConv(c.conv),
    ts: c.updatedAt,
    updatedAt: c.updatedAt,
    createdAt: c.createdAt,
    project: c.project ?? '',
    branch: c.branch ?? '',
    task: c.task ?? '',
    from: c.from ?? '',
    to,
    toDesc: c.toDesc ?? null,
    replyTo: c.replyTo ?? null,
    kind: c.kind ?? '',
    priority: c.priority ?? 'normal',
    subject: c.subject ?? '',
    version: c.latestVer,
    latestVer: c.latestVer,
    deleted: c.status === 'deleted',
    status: c.status,
    addressed,
    unread,
    readBy: Array.isArray(c.readBy) ? c.readBy : [],
    owner: c.owner ?? null,
    acl: c.acl ?? null,
    candidate: false,
    chars: lastLive ? Number(lastLive.chars) || 0 : 0
  };
}

// ---------------------------------------------------------------------------
// /api/conversations handlers
// ---------------------------------------------------------------------------

function listConversations(dataDir, q) {
  const snap = core.coreSnapshot(dataDir, { actor: 'HUMAN' });
  const readIdx = buildReadIndex(snap.reads);
  const status = String(q.get('status') || '').trim().toLowerCase();
  if (status && !['open', 'deleted', 'all'].includes(status)) {
    throw new BridgeError('E_USAGE', `invalid status: ${status} (open|deleted|all)`);
  }
  const project = String(q.get('project') || '').trim();
  const branch = String(q.get('branch') || '').trim();
  const task = String(q.get('task') || '').trim();
  const needle = String(q.get('q') || '').trim().toLowerCase();
  const items = [];
  for (const c of snap.conversations) {
    if (status === 'open' && c.status === 'deleted') continue;
    if (status === 'deleted' && c.status !== 'deleted') continue;
    if (project && c.project !== project) continue;
    if (branch && c.branch !== branch) continue;
    if (task && c.task !== task) continue;
    const brief = briefFromSnapshot(c, readIdx);
    if (needle) {
      const hay = [
        brief.conv, brief.short, brief.subject, brief.from, brief.to.join(' '),
        brief.toDesc || '', brief.project, brief.branch, brief.task, brief.kind, brief.priority
      ].join('\n').toLowerCase();
      if (!hay.includes(needle)) continue;
    }
    items.push(brief);
  }
  return { items, total: items.length };
}

function showConversation(dataDir, conv, q) {
  let mode = { kind: 'default' };
  const range = q.get('range');
  if (range !== null && String(range).trim() !== '') {
    const s = String(range).trim();
    if (s === 'full') mode = { kind: 'full' };
    else if (s === 'next') mode = { kind: 'next' };
    else {
      const m = /^(\d+)-(\d+)$/.exec(s);
      if (!m) throw new BridgeError('E_USAGE', `invalid range: ${s} (want A-B, e.g. 0-300)`);
      mode = { kind: 'range', a: Number(m[1]), b: Number(m[2]) };
    }
  } else if (isTruthy(q.get('full'))) {
    mode = { kind: 'full' };
  } else if (isTruthy(q.get('next'))) {
    mode = { kind: 'next' };
  } else if (q.get('from') !== null && String(q.get('from')).trim() !== '') {
    const f = Number(q.get('from'));
    if (!Number.isFinite(f) || f < 0) throw new BridgeError('E_USAGE', 'invalid from');
    mode = { kind: 'from', from: f };
  }
  const verRaw = q.get('ver');
  const ver = verRaw === null || String(verRaw).trim() === '' ? undefined : verRaw;
  return core.coreShow(dataDir, { conv, ver, mode });
}

function diffConversation(dataDir, conv, q) {
  const a = q.get('a');
  const b = q.get('b');
  if (a === null || String(a).trim() === '' || b === null || String(b).trim() === '') {
    throw new BridgeError('E_USAGE', 'missing a and b query params (version numbers)');
  }
  return core.coreDiff(dataDir, { conv, a, b });
}

async function createConversation(dataDir, req) {
  const body = await readJsonObject(req);
  // GUI identity is fixed to HUMAN; refuse attempts to act as an agent.
  if (body.from !== undefined && body.from !== null && String(body.from).trim() !== '') {
    const who = String(body.from).trim();
    if (who.toUpperCase() !== 'HUMAN') {
      throw new BridgeError('E_FORBIDDEN', `GUI writes are always actor HUMAN (got from=${who})`, {
        hint: 'omit from; the GUI acts as HUMAN',
        details: { actor: 'HUMAN', from: who }
      });
    }
  }
  const input = {
    project: body.project,
    branch: body.branch,
    task: body.task,
    from: 'HUMAN',
    to: body.to,
    toDesc: body.toDesc,
    kind: body.kind,
    subject: body.subject !== undefined ? body.subject : body.title,
    body: body.body,
    priority: body.priority,
    replyTo: body.replyTo
  };
  return core.coreCreate(dataDir, input);
}

function pickBaseVer(body, q) {
  const fromBody = body.baseVer !== undefined ? body.baseVer : body.base_ver;
  const raw = fromBody !== undefined ? fromBody : (q ? (q.get('baseVer') ?? q.get('base-ver')) : undefined);
  if (raw === undefined || raw === null || raw === '') {
    throw new BridgeError('E_USAGE', 'missing baseVer (current latest version, e.g. 2)', { hint: 'PUT body must include baseVer' });
  }
  return raw;
}

async function reviseConversation(dataDir, conv, req, q) {
  const body = await readJsonObject(req);
  const baseVer = pickBaseVer(body, q);
  let patch;
  if (body.patch !== undefined) {
    if (!body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch)) {
      throw new BridgeError('E_USAGE', 'patch must be an object');
    }
    patch = body.patch;
  } else {
    patch = {};
    for (const k of ['project', 'branch', 'task', 'to', 'toDesc', 'kind', 'subject', 'body', 'priority', 'replyTo']) {
      if (body[k] !== undefined) patch[k] = body[k];
    }
    if (body.title !== undefined && patch.subject === undefined) patch.subject = body.title;
  }
  const reason = body.reason !== undefined ? body.reason : (q ? (q.get('reason') ?? undefined) : undefined);
  return core.coreRevise(dataDir, { actor: 'HUMAN', conv, baseVer, patch, reason });
}

async function deleteConversation(dataDir, conv, req, q) {
  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'E_USAGE', 'JSON body must be an object');
  }
  const baseVer = pickBaseVer(body, q);
  const reason = body.reason !== undefined ? body.reason : (q.get('reason') ?? undefined);
  return core.coreDelete(dataDir, { actor: 'HUMAN', conv, baseVer, reason });
}

async function restoreConversation(dataDir, conv, req, q) {
  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'E_USAGE', 'JSON body must be an object');
  }
  const baseVer = pickBaseVer(body, q);
  return core.coreRestore(dataDir, { actor: 'HUMAN', conv, baseVer });
}

async function grantConversation(dataDir, conv, req) {
  const body = await readJsonObject(req);
  if (body.to === undefined || body.to === null || String(body.to).trim() === '') {
    throw new BridgeError('E_USAGE', 'missing to (grantee agent code)');
  }
  return core.coreGrant(dataDir, {
    actor: 'HUMAN',
    conv,
    to: body.to,
    scope: body.scope,
    for: body.for !== undefined ? body.for : body.expiresIn,
    note: body.note
  });
}

async function revokeConversation(dataDir, conv, req) {
  const body = await readJsonObject(req);
  if (body.to === undefined || body.to === null || String(body.to).trim() === '') {
    throw new BridgeError('E_USAGE', 'missing to (grantee agent code)');
  }
  return core.coreRevoke(dataDir, { actor: 'HUMAN', conv, to: body.to, scope: body.scope, note: body.note });
}

async function ackConversation(dataDir, conv, req, q) {
  const body = await readJsonBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'E_USAGE', 'JSON body must be an object');
  }
  const ver = body.ver !== undefined ? body.ver : (q ? (q.get('ver') ?? undefined) : undefined);
  return core.coreAck(dataDir, { agent: 'HUMAN', convInput: conv, ver });
}

async function requestPermConversation(dataDir, conv, req) {
  const body = await readJsonObject(req);
  return core.coreRequestPerm(dataDir, { actor: 'HUMAN', conv, scope: body.scope, note: body.note });
}

// GET /api/candidates — viewer-relative candidate list (does not change core/CLI candidate semantics).
function buildCandidates(dataDir, q) {
  const snap = core.coreSnapshot(dataDir, { actor: 'HUMAN' });
  const asRaw = String(q.get('as') || '').trim();
  const perspective = !asRaw ? 'HUMAN' : (asRaw.toUpperCase() === 'HUMAN' ? 'HUMAN' : asRaw.toLowerCase());
  let agent;
  if (perspective === 'HUMAN') {
    agent = HUMAN_PERSPECTIVE;
  } else {
    agent = snap.agents.find((a) => a.code === perspective);
    if (!agent) {
      throw new BridgeError('E_USAGE', `unknown perspective: ${perspective}`, {
        hint: 'use HUMAN or a registered agent code',
        details: [{ field: 'as', code: 'not_found', message: `agent not registered: ${perspective}`, got: perspective }]
      });
    }
  }
  const readIdx = buildReadIndex(snap.reads);
  const involves = (c) => {
    const to = Array.isArray(c.to) ? c.to : [];
    if (perspective === 'HUMAN') return c.from === 'HUMAN' || to.includes('HUMAN');
    return c.from === perspective || to.includes(perspective);
  };
  const byNewest = (x, y) => (Date.parse(y.updatedAt) || 0) - (Date.parse(x.updatedAt) || 0) || String(y.conv).localeCompare(String(x.conv));
  const latest = snap.conversations.filter(involves).sort(byNewest)[0] || null;
  const pick = (name, fallback) => {
    const v = q.get(name);
    if (v !== null && v.trim() !== '') return v.trim();
    return fallback;
  };
  const contextUsed = {
    project: pick('project', latest ? latest.project || null : null),
    branch: pick('branch', latest ? latest.branch || null : null),
    task: pick('task', latest ? latest.task || null : null)
  };
  const now = Date.now();
  const items = [];
  for (const c of snap.conversations) {
    if (c.status === 'deleted') continue;
    const to = Array.isArray(c.to) ? c.to : [];
    if (to.length > 0) continue; // toDesc-only
    if (c.toDesc === null || c.toDesc === undefined || String(c.toDesc).trim() === '') continue;
    if (maxReadVer(readIdx, c.conv, perspective) >= c.latestVer) continue; // acked by this perspective
    const cs = _internal.contextScoreOf(c, contextUsed);
    const ms = _internal.mentionScore(c.toDesc, agent);
    const updated = c.updatedAt || c.createdAt;
    const t = Date.parse(updated);
    const ageH = Number.isFinite(t) ? Math.max(0, (now - t) / 3600000) : 0;
    const rs = _internal.recencyScore(updated, now);
    const score = _internal.round3(
      CANDIDATE_WEIGHTS.context * cs.score + CANDIDATE_WEIGHTS.mention * ms + CANDIDATE_WEIGHTS.recency * rs
    );
    const brief = briefFromSnapshot(c, readIdx);
    brief.addressed = false;
    brief.unread = false;
    brief.candidate = true;
    items.push({
      conv: c.conv,
      brief,
      scores: {
        context: _internal.round3(cs.score),
        mention: _internal.round3(ms),
        recency: _internal.round3(rs)
      },
      score,
      ageHours: Math.round(ageH * 100) / 100
    });
  }
  items.sort((x, y) => (y.score - x.score)
    || ((Date.parse(y.brief.updatedAt) || 0) - (Date.parse(x.brief.updatedAt) || 0))
    || String(x.conv).localeCompare(String(y.conv)));
  return { perspective, contextUsed, items };
}

// ---------------------------------------------------------------------------
// /api router
// ---------------------------------------------------------------------------

const POST_CONV_ACTIONS = ['restore', 'grant', 'revoke', 'ack', 'request-perm'];

async function handleApi(req, res, ctx, { method, u, pathname }) {
  const q = u.searchParams;
  const trimmed = pathname.replace(/\/+$/, '');
  const segs = trimmed.split('/').slice(2).map(safeDecode); // pathname starts with /api
  const len = segs.length;
  const [a, b, c] = segs;
  if (len === 0 || !a) throw apiNotFound(method, pathname);

  if (a === 'health') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, { ok: true, version: VERSION, dataDir: ctx.dataDir, generatedAt: new Date().toISOString() });
  }
  if (a === 'snapshot') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, core.coreSnapshot(ctx.dataDir, { actor: 'HUMAN' }));
  }
  if (a === 'workbuddy-trigger') {
    if (b === 'headless') {
      requireMethod(method, ['POST']);
      const body = await readJsonObject(req);
      try {
        if (body.agent !== undefined && body.agent !== null) setHeadless(ctx.dataDir, body.headless, String(body.agent));
        else setHeadless(ctx.dataDir, body.headless);
      } catch (e) {
        throw new HttpError(400, 'E_VALIDATION', e instanceof Error ? e.message : String(e));
      }
      return sendJson(res, 200, await buildTriggerStatus(ctx.dataDir));
    }
    if (b === 'route-label') {
      requireMethod(method, ['POST']);
      const body = await readJsonObject(req);
      try {
        setRouteLabel(ctx.dataDir, body.agent, body.label);
      } catch (e) {
        throw new HttpError(400, 'E_VALIDATION', e instanceof Error ? e.message : String(e));
      }
      return sendJson(res, 200, await buildTriggerStatus(ctx.dataDir));
    }
    if (len !== 2 || b !== 'status') throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, await buildTriggerStatus(ctx.dataDir));
  }
  if (a === 'spec') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, core.coreSpec(isTruthy(q.get('full'))));
  }
  if (a === 'decisions') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, core.coreDecisions(ctx.dataDir, { all: isTruthy(q.get('all')) }));
  }
  if (a === 'search') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    const allVersions = isTruthy(q.get('all-versions') ?? q.get('allVersions'));
    const data = core.coreSearch(ctx.dataDir, {
      as: 'HUMAN',
      text: queryStr(q, 'text'),
      project: queryStr(q, 'project'),
      branch: queryStr(q, 'branch'),
      task: queryStr(q, 'task'),
      from: queryStr(q, 'from'),
      to: queryStr(q, 'to'),
      kind: queryStr(q, 'kind'),
      status: queryStr(q, 'status'),
      since: queryStr(q, 'since'),
      limit: queryStr(q, 'limit'),
      offset: queryStr(q, 'offset'),
      allVersions
    });
    return sendJson(res, 200, data);
  }
  if (a === 'candidates') {
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['GET']);
    return sendJson(res, 200, buildCandidates(ctx.dataDir, q));
  }
  if (a === 'ack') {
    // POST /api/ack {all:true} -> ack all addressed unread as HUMAN; {conv, ver?} -> ack one conversation.
    if (len !== 1) throw apiNotFound(method, pathname);
    requireMethod(method, ['POST']);
    const body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'E_USAGE', 'JSON body must be an object');
    }
    const agentRaw = body.agent === undefined || body.agent === null || String(body.agent).trim() === '' ? 'HUMAN' : String(body.agent).trim();
    if (agentRaw.toUpperCase() !== 'HUMAN') {
      throw new BridgeError('E_FORBIDDEN', `GUI writes are always actor HUMAN (got agent=${agentRaw})`, {
        hint: 'omit agent or use HUMAN',
        details: { actor: 'HUMAN', agent: agentRaw }
      });
    }
    if (isTruthy(body.all)) {
      return sendJson(res, 200, core.coreAck(ctx.dataDir, { agent: 'HUMAN', all: true }));
    }
    const conv = body.conv !== undefined && body.conv !== null && String(body.conv).trim() !== ''
      ? String(body.conv).trim()
      : (body.convId !== undefined && body.convId !== null ? String(body.convId).trim() : '');
    if (!conv) throw new BridgeError('E_USAGE', 'missing conv (or set all:true)', { hint: 'POST /api/ack body {conv, ver?} or {all:true}' });
    return sendJson(res, 200, core.coreAck(ctx.dataDir, { agent: 'HUMAN', convInput: conv, ver: body.ver }));
  }
  if (a === 'conversations') {
    if (len === 1) {
      if (method === 'GET') return sendJson(res, 200, listConversations(ctx.dataDir, q));
      if (method === 'POST') return sendJson(res, 200, await createConversation(ctx.dataDir, req));
      requireMethod(method, ['GET', 'POST']);
    }
    if (len === 2) {
      const conv = b;
      if (!conv) throw apiNotFound(method, pathname);
      if (method === 'GET') return sendJson(res, 200, showConversation(ctx.dataDir, conv, q));
      if (method === 'PUT') return sendJson(res, 200, await reviseConversation(ctx.dataDir, conv, req, q));
      if (method === 'DELETE') return sendJson(res, 200, await deleteConversation(ctx.dataDir, conv, req, q));
      requireMethod(method, ['GET', 'PUT', 'DELETE']);
    }
    if (len === 3) {
      const conv = b;
      const action = c;
      if (!conv) throw apiNotFound(method, pathname);
      if (action === 'diff') {
        requireMethod(method, ['GET']);
        return sendJson(res, 200, diffConversation(ctx.dataDir, conv, q));
      }
      if (!POST_CONV_ACTIONS.includes(action)) throw apiNotFound(method, pathname);
      requireMethod(method, ['POST']);
      if (action === 'restore') return sendJson(res, 200, await restoreConversation(ctx.dataDir, conv, req, q));
      if (action === 'grant') return sendJson(res, 200, await grantConversation(ctx.dataDir, conv, req));
      if (action === 'revoke') return sendJson(res, 200, await revokeConversation(ctx.dataDir, conv, req));
      if (action === 'ack') return sendJson(res, 200, await ackConversation(ctx.dataDir, conv, req, q));
      if (action === 'request-perm') return sendJson(res, 200, await requestPermConversation(ctx.dataDir, conv, req));
    }
    throw apiNotFound(method, pathname);
  }
  if (a === 'plugins') {
    return handlePluginsApi(req, res, ctx, { method, segs, pathname });
  }
  throw apiNotFound(method, pathname);
}

async function handlePluginsApi(req, res, ctx, { method, segs, pathname }) {
  const len = segs.length;
  if (len === 1) {
    requireMethod(method, ['GET']);
    return sendJson(res, 200, listPlugins({ pluginsDir: ctx.pluginsDir, dataDir: ctx.dataDir }));
  }
  if (len === 3) {
    const id = segs[1];
    const action = segs[2];
    if (action === 'state') {
      assertPluginId(id);
      if (method === 'GET') return sendJson(res, 200, readPluginState(ctx.dataDir, id));
      if (method === 'PUT') {
        const body = await readJsonBody(req, { limit: MAX_BODY_BYTES, allowEmpty: true });
        // Accept either the bare state object or a `{state: ...}` wrapper (web client convenience).
        let value = body === undefined ? null : body;
        if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && Object.prototype.hasOwnProperty.call(value, 'state')) {
          value = value.state;
        }
        const out = writePluginState(ctx.dataDir, id, value);
        return sendJson(res, 200, { ok: true, bytes: out.bytes });
      }
      requireMethod(method, ['GET', 'PUT']);
    }
    if (['enable', 'disable', 'reload'].includes(action)) {
      requireMethod(method, ['POST']);
      assertPluginId(id);
      const existing = getPlugin(ctx.pluginsDir, ctx.dataDir, id);
      if (!existing) throw new BridgeError('E_NOT_FOUND', `plugin not found: ${id}`, { hint: `install it under ${path.join(ctx.pluginsDir, id)}` });
      if (action === 'enable' || action === 'disable') setPluginEnabled(ctx.dataDir, id, action === 'enable');
      const all = listPlugins({ pluginsDir: ctx.pluginsDir, dataDir: ctx.dataDir }).plugins;
      const entry = all.find((p) => p.id === id) || null;
      return sendJson(res, 200, { ok: true, plugin: entry, plugins: all });
    }
    throw apiNotFound(method, pathname);
  }
  throw apiNotFound(method, pathname);
}

// ---------------------------------------------------------------------------
// /plugins/:id/* and /plugin-sdk/v1/*
// ---------------------------------------------------------------------------

function serveStaticBuffer(req, res, method, status, headers, data) {
  res.writeHead(status, { ...headers, 'Content-Length': data.length });
  if (method === 'HEAD') res.end();
  else res.end(data);
}

async function handlePluginStatic(req, res, ctx, { method, pathname }) {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new HttpError(405, 'E_USAGE', `method ${method} not allowed; use GET`, { headers: { Allow: 'GET, HEAD' } });
  }
  const rawAfter = pathname.slice('/plugins/'.length); // "<id>/<rest>" (still percent-encoded)
  const slash = rawAfter.indexOf('/');
  const rawId = slash === -1 ? rawAfter : rawAfter.slice(0, slash);
  const id = safeDecode(rawId);
  if (!PLUGIN_ID_RE.test(id)) throw new HttpError(404, 'E_NOT_FOUND', `plugin not found: ${id}`);
  const entry = getPlugin(ctx.pluginsDir, ctx.dataDir, id);
  if (!entry || entry.status !== 'ok') throw new HttpError(404, 'E_NOT_FOUND', `plugin not available: ${id}`);

  const restRaw = slash === -1 ? '' : rawAfter.slice(slash + 1);
  const relSegs = [];
  for (const seg of restRaw.split('/')) {
    if (seg === '') continue;
    const dec = safeDecode(seg);
    if (dec === '.' || dec === '..' || dec.includes('/') || dec.includes('\\') || dec.includes('\0') || dec.includes(':') || dec.length > 255) {
      throw new HttpError(400, 'E_USAGE', 'invalid plugin asset path');
    }
    relSegs.push(dec);
  }
  let targetSegs = relSegs;
  if (targetSegs.length === 0) {
    const main = entry.main || 'index.html';
    if (unsafeRelativePath(main)) throw new HttpError(404, 'E_NOT_FOUND', 'plugin entry is not servable');
    targetSegs = main.split('/').filter(Boolean);
  }
  const base = path.resolve(ctx.pluginsDir, id);
  const full = path.resolve(base, ...targetSegs);
  if (full !== base && !full.startsWith(base + path.sep)) throw new HttpError(400, 'E_USAGE', 'invalid plugin asset path');
  const ext = path.extname(full).toLowerCase();
  const mime = PLUGIN_MIME[ext];
  if (!mime) throw new HttpError(404, 'E_NOT_FOUND', `plugin asset type not allowed: ${ext || '(none)'}`);
  let real;
  let realBase;
  try {
    realBase = fs.realpathSync(base);
    real = fs.realpathSync(full);
  } catch {
    throw new HttpError(404, 'E_NOT_FOUND', `plugin asset not found: ${targetSegs.join('/')}`);
  }
  if (real !== realBase && !real.startsWith(realBase + path.sep)) throw new HttpError(403, 'E_FORBIDDEN', 'plugin asset outside plugin directory');
  let st;
  try { st = fs.statSync(real); } catch { st = null; }
  if (!st || !st.isFile()) throw new HttpError(404, 'E_NOT_FOUND', `plugin asset not found: ${targetSegs.join('/')}`);
  const data = fs.readFileSync(real);
  return serveStaticBuffer(req, res, method, 200, { 'Content-Type': mime, ...PLUGIN_STATIC_HEADERS }, data);
}

async function handleSdkStatic(req, res, { method, pathname }) {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new HttpError(405, 'E_USAGE', `method ${method} not allowed; use GET`, { headers: { Allow: 'GET, HEAD' } });
  }
  const prefix = '/plugin-sdk/v1/';
  const name = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
  const mime = SDK_FILES[name];
  if (!mime) throw new HttpError(404, 'E_NOT_FOUND', `plugin SDK asset not found: ${name || pathname}`);
  let data;
  try {
    data = fs.readFileSync(path.join(SDK_DIR, name));
  } catch {
    throw new HttpError(404, 'E_NOT_FOUND', `plugin SDK asset not shipped yet: ${name}`, { hint: 'bin/plugin-sdk/v1/ is missing this file' });
  }
  return serveStaticBuffer(req, res, method, 200, {
    'Content-Type': mime,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*'
  }, data);
}

// ---------------------------------------------------------------------------
// Static hosting for web/dist
// ---------------------------------------------------------------------------

async function handleWebStatic(req, res, ctx, { method, pathname }) {
  if (method !== 'GET' && method !== 'HEAD') {
    throw new HttpError(405, 'E_USAGE', `method ${method} not allowed; use GET`, { headers: { Allow: 'GET, HEAD' } });
  }
  const send = (status, headers, data) => serveStaticBuffer(req, res, method, status, headers, data);
  if (!ctx.ui || !ctx.webRoot) {
    throw new HttpError(404, 'E_NOT_FOUND', 'Web UI is disabled (--no-ui); API is available under /api/');
  }
  const indexFile = path.join(ctx.webRoot, 'index.html');
  if (!fs.existsSync(indexFile)) {
    if (pathname === '/') {
      const text = 'Web UI not built: run npm run build in web/\n';
      return send(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(text, 'utf8'));
    }
    throw new HttpError(404, 'E_NOT_FOUND', 'Web UI not built: run npm run build in web/');
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'E_USAGE', 'malformed URL encoding');
  }
  if (decoded.includes('\0') || decoded.includes('\\')) throw new HttpError(400, 'E_USAGE', 'invalid path');
  const parts = decoded.split('/').filter((s) => s !== '');
  if (parts.some((s) => s === '..' || s === '.' || s.includes(':'))) throw new HttpError(400, 'E_USAGE', 'invalid path');
  const base = path.resolve(ctx.webRoot);
  const rel = parts.join('/');
  const full = rel ? path.resolve(base, rel) : indexFile;
  if (full !== base && !full.startsWith(base + path.sep)) throw new HttpError(400, 'E_USAGE', 'invalid path');
  const serveFile = (file, immutable = false) => {
    const ext = path.extname(file).toLowerCase();
    const mime = STATIC_MIME[ext] || 'application/octet-stream';
    const data = fs.readFileSync(file);
    return send(200, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache'
    }, data);
  };
  if (!rel) return serveFile(indexFile, false);
  let st = null;
  try { st = fs.statSync(full); } catch { st = null; }
  if (st && st.isFile()) {
    try {
      const rb = fs.realpathSync(base);
      const rf = fs.realpathSync(full);
      if (rf !== rb && !rf.startsWith(rb + path.sep)) throw new HttpError(403, 'E_FORBIDDEN', 'forbidden');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(404, 'E_NOT_FOUND', 'asset not found');
    }
    return serveFile(full, rel.startsWith('assets/'));
  }
  const last = parts[parts.length - 1] || '';
  if (!last.includes('.')) return serveFile(indexFile, false); // SPA fallback
  throw new HttpError(404, 'E_NOT_FOUND', `asset not found: /${rel}`);
}

// ---------------------------------------------------------------------------
// Handler + server
// ---------------------------------------------------------------------------

function createHandler({ dataDir, pluginsDir, webRoot, ui }) {
  const ctx = { dataDir, pluginsDir, webRoot, ui };
  return async function handle(req, res) {
    try {
      const method = String(req.method || 'GET').toUpperCase();
      let u;
      try {
        u = new URL(req.url || '/', 'http://localhost');
      } catch {
        throw new HttpError(400, 'E_USAGE', 'malformed request URL');
      }
      const pathname = u.pathname;
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return await handleApi(req, res, ctx, { method, u, pathname });
      }
      if (pathname.startsWith('/plugins/')) {
        return await handlePluginStatic(req, res, ctx, { method, pathname });
      }
      if (pathname === '/plugin-sdk' || pathname.startsWith('/plugin-sdk/')) {
        return await handleSdkStatic(req, res, { method, pathname });
      }
      return await handleWebStatic(req, res, ctx, { method, pathname });
    } catch (err) {
      sendError(res, err);
    }
  };
}

/**
 * Start the local GUI server.
 * @param {object} options
 * @param {string} options.dir                data dir (agents.json / mail.jsonl / ...)
 * @param {string} [options.pluginsDir]       default <dir>/plugins
 * @param {string} [options.host='127.0.0.1'] bind address (loopback by default)
 * @param {number} [options.port=4173]        0 = ephemeral port
 * @param {string|null} [options.webRoot]     default <repo>/web/dist; null disables UI
 * @param {boolean} [options.ui=true]         false disables static web hosting (API only)
 * @returns {Promise<{server: import('node:http').Server, url: string, port: number, host: string, dataDir: string, pluginsDir: string, webRoot: string|null, close: () => Promise<void>}>}
 */
export async function startServer(options = {}) {
  const {
    dir,
    pluginsDir,
    host = DEFAULT_HOST,
    port = DEFAULT_PORT,
    webRoot = DEFAULT_WEB_ROOT,
    ui = true
  } = options || {};
  if (!dir) throw new Error('startServer: options.dir is required');
  const dataDir = path.resolve(String(dir));
  const resolvedPluginsDir = pluginsDir ? path.resolve(String(pluginsDir)) : defaultPluginsDir(dataDir);
  const resolvedWebRoot = webRoot === null ? null : path.resolve(String(webRoot));
  const handler = createHandler({ dataDir, pluginsDir: resolvedPluginsDir, webRoot: resolvedWebRoot, ui });
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => {
      try {
        if (!res.headersSent) sendError(res, err);
        else res.end();
      } catch { /* ignore */ }
    });
  });
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
  const address = server.address();
  const actualPort = address && typeof address === 'object' ? address.port : Number(port);
  const hostLabel = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  const url = `http://${hostLabel}:${actualPort}`;
  let closing = null;
  const close = () => {
    if (closing) return closing;
    closing = new Promise((resolve) => {
      server.close(() => resolve());
      try {
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      } catch { /* ignore */ }
    });
    return closing;
  };
  return {
    server,
    url,
    port: actualPort,
    host,
    dataDir,
    pluginsDir: resolvedPluginsDir,
    webRoot: resolvedWebRoot,
    close
  };
}
