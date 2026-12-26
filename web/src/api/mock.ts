/**
 * In-browser mock backend for the GUI (`?mock=1` or when `serve` is absent).
 *
 * Seeded from the real bridge data (22 Dec 2026 export + bodies, see
 * mockFixture.ts). Implements the same shapes as `bin/serve.mjs`:
 * snapshot, conversations, show/diff, create/revise/delete/restore,
 * grant/revoke, ack (single + all), search, decisions, spec, candidates
 * (computed with spec §8.3 component rules via core/candidates.ts), plugins.
 *
 * State lives in memory only (mutations reset on reload).
 */

import type {
  AckRequest,
  AckResult,
  CandidateQuery,
  CandidateResponse,
  Conversation,
  ConversationListItem,
  ConversationWindow,
  ConversationsQuery,
  ConversationsResponse,
  CreateInput,
  DecisionItem,
  DiffLine,
  DiffResult,
  GrantRequest,
  HealthResponse,
  Perm,
  PermResult,
  PluginAction,
  PluginActionResponse,
  PluginInfo,
  PluginState,
  RequestPermRequest,
  RequestPermResult,
  RestoreInput,
  ReviseInput,
  RevokeRequest,
  SearchQuery,
  SearchResult,
  SearchResultItem,
  Snapshot,
  SpecResponse,
  ValidationDetail,
  VersionInfo,
  WriteEvent,
} from './types';
import { MOCK_BODIES, MOCK_SNAPSHOT } from './mockFixture';
import { BridgeApiError } from './errors';
import { computeMockCandidates, mockContextUsed, type MockContextHint } from '../core/candidates';
import { FALLBACK_FIELD_SCHEMA, KINDS, PRIORITIES, cpLen, validateConversationDraft } from '../core/fieldSchema';

const WINDOW_SIZE = 300;
const WINDOW_OVERLAP = 20;
const MOCK_VERSION = '0.3.0';
const MOCK_DATA_DIR = './data (mock)';

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

interface VersionFields {
  project: string;
  branch: string;
  task: string;
  from: string;
  to: string[];
  toDesc: string | null;
  kind: string;
  subject: string;
  priority: string;
  replyTo: string | null;
}

interface MockState {
  snapshot: Snapshot;
  /** conv -> ver -> body */
  bodies: Map<string, Record<number, string>>;
  /** conv -> ver -> field snapshot (only versions created while running have a full record) */
  fields: Map<string, Record<number, VersionFields>>;
  plugins: PluginInfo[];
  pluginStates: Record<string, PluginState>;
  seq: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function defaultPlugins(): PluginInfo[] {
  return [
    {
      id: 'decision-queue',
      name: 'Decision queue',
      version: '1.0.0',
      apiVersion: 1,
      enabled: true,
      status: 'ok',
      description: 'Open HUMAN decision_request conversations as actionable cards.',
      author: 'local',
      main: 'index.html',
      icon: 'details',
      permissions: ['open-mail', 'ack'],
      views: [{ key: 'decisions', title: 'Decision queue', description: 'Open HUMAN decision requests', icon: 'details', id: 'plugin:decision-queue:decisions' }],
      settings: [{ id: 'decision-queue', title: 'Decision queue', fields: [{ key: 'hideAcked', label: 'Hide acknowledged requests', type: 'toggle', default: true }] }],
      commands: [{ id: 'open-decisions', title: 'Open Decision queue' }],
    },
    {
      id: 'agent-heatmap',
      name: 'Agent heatmap',
      version: '1.0.0',
      apiVersion: 1,
      enabled: true,
      status: 'ok',
      description: 'Message density per agent over the last 12 days.',
      author: 'local',
      main: 'index.html',
      icon: 'graph',
      permissions: ['storage'],
      views: [{ key: 'heatmap', title: 'Agent heatmap', description: 'Message density per agent', icon: 'graph', id: 'plugin:agent-heatmap:heatmap' }],
      settings: [{ id: 'agent-heatmap', title: 'Agent heatmap', fields: [{ key: 'days', label: 'Days', type: 'number', default: 12, min: 3, max: 30 }] }],
      commands: [{ id: 'open-heatmap', title: 'Open Agent heatmap' }],
    },
  ];
}

function createInitialState(): MockState {
  const snapshot = clone(MOCK_SNAPSHOT);
  const bodies = new Map<string, Record<number, string>>();
  for (const [conv, per] of Object.entries(MOCK_BODIES)) bodies.set(conv, { ...per });
  const fields = new Map<string, Record<number, VersionFields>>();
  for (const c of snapshot.conversations) {
    fields.set(c.conv, {
      [c.latestVer]: {
        project: c.project, branch: c.branch, task: c.task, from: c.from, to: [...c.to], toDesc: c.toDesc,
        kind: c.kind, subject: c.subject, priority: c.priority, replyTo: c.replyTo,
      },
    });
  }
  return { snapshot, bodies, fields, plugins: defaultPlugins(), pluginStates: {}, seq: 0 };
}

let state: MockState = createInitialState();

/** Reset the in-memory mock database to the fixture (tests / demo reset). */
export function resetMockState(): void {
  state = createInitialState();
}

/** Read-only access to the current mock snapshot (tests / debugging). */
export function getMockSnapshot(): Snapshot {
  return clone(state.snapshot);
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function nowIso(): string {
  return new Date().toISOString();
}

function rand4(): string {
  return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
}

function shortOf(conv: string): string {
  return conv.length > 4 ? conv.slice(-4) : conv;
}

function actorOf(name: string): { name: string; kind: 'agent' | 'human' } {
  return { name, kind: name === 'HUMAN' ? 'human' : 'agent' };
}

function notFound(conv: string): BridgeApiError {
  return new BridgeApiError('E_NOT_FOUND', `conversation not found: ${conv}`, 404);
}

/** Resolve a full conv id, suffix (`c164`) or partial unique suffix to a stored conversation id. */
export function resolveConvRef(snapshot: Snapshot, ref: string): string | null {
  const r = String(ref ?? '').trim();
  if (!r) return null;
  const exact = snapshot.conversations.find((c) => c.conv === r);
  if (exact) return exact.conv;
  const suffix = snapshot.conversations.filter((c) => c.conv.endsWith(r) || c.conv.endsWith(`-${r}`));
  if (suffix.length === 1) return suffix[0].conv;
  const contains = snapshot.conversations.filter((c) => c.conv.includes(r));
  if (contains.length === 1) return contains[0].conv;
  return null;
}

function mustConv(ref: string): Conversation {
  const conv = resolveConvRef(state.snapshot, ref);
  if (!conv) throw notFound(ref);
  const c = state.snapshot.conversations.find((x) => x.conv === conv);
  if (!c) throw notFound(ref);
  return c;
}

function bodyOf(conv: string, ver: number): string {
  return state.bodies.get(conv)?.[ver] ?? '';
}

function maxReadVer(conv: string, agent: string): number {
  let max = -1;
  for (const r of state.snapshot.reads) {
    if (r.conv !== conv || r.agent !== agent) continue;
    const v = Number(r.ver);
    if (Number.isFinite(v) && v > max) max = v;
  }
  return max;
}

function readByOf(c: Conversation): string[] {
  const codes = new Set<string>();
  for (const r of state.snapshot.reads) {
    if (r.conv === c.conv && Number(r.ver) >= c.latestVer) codes.add(r.agent);
  }
  return Array.from(codes);
}

function addressedToHuman(c: Conversation): boolean {
  return Array.isArray(c.to) && (c.to.includes('HUMAN') || c.to.includes('ALL'));
}

function splitRecipients(input: string[] | string | null | undefined): string[] {
  const arr: string[] = [];
  if (Array.isArray(input)) {
    for (const x of input) arr.push(...String(x).split(','));
  } else if (typeof input === 'string') {
    arr.push(...input.split(','));
  }
  const out: string[] = [];
  for (const raw of arr) {
    const t = raw.trim();
    if (!t) continue;
    const norm = t === 'ALL' || t === 'HUMAN' || t === 'SYSTEM' || t === 'BRIDGE' ? t : t.toLowerCase();
    if (!out.includes(norm)) out.push(norm);
  }
  return out;
}

type DetailLike = Pick<ValidationDetail, 'field' | 'code' | 'message'> & Partial<ValidationDetail>;

function validateDetails(details: DetailLike[], status = 400): BridgeApiError {
  const first = details[0];
  return new BridgeApiError('E_VALIDATION', first ? `validation failed: ${first.message}` : 'validation failed', status, { details });
}

function conflictError(c: Conversation): BridgeApiError {
  const latest = c.versions[c.versions.length - 1];
  return new BridgeApiError('E_CONFLICT', `version conflict: ${shortOf(c.conv)} is at v${c.latestVer}`, 409, {
    hint: `re-read then retry with baseVer ${c.latestVer}`,
    details: { conv: c.conv, currentVer: c.latestVer, currentActor: latest?.actor?.name ?? null, currentTs: latest?.ts ?? c.updatedAt },
  });
}

function checkBaseVer(c: Conversation, baseVer: unknown): number {
  const bv = Number(baseVer);
  if (baseVer === undefined || baseVer === null || baseVer === '' || !Number.isFinite(bv)) {
    throw new BridgeApiError('E_USAGE', 'missing/invalid baseVer (current latest version, e.g. 2)', 400);
  }
  if (Math.trunc(bv) !== c.latestVer) throw conflictError(c);
  return Math.trunc(bv);
}

function convFields(c: Conversation, ver: number): VersionFields | null {
  return state.fields.get(c.conv)?.[ver] ?? null;
}

function toBrief(c: Conversation): ConversationListItem {
  const addressed = addressedToHuman(c);
  const readMax = maxReadVer(c.conv, 'HUMAN');
  const unread = addressed && c.latestVer > readMax && c.status !== 'deleted';
  const latest = c.versions[c.versions.length - 1];
  return {
    conv: c.conv,
    short: shortOf(c.conv),
    ts: c.updatedAt,
    updatedAt: c.updatedAt,
    createdAt: c.createdAt,
    project: c.project,
    branch: c.branch,
    task: c.task,
    from: c.from,
    to: [...c.to],
    toDesc: c.toDesc,
    replyTo: c.replyTo,
    kind: c.kind,
    priority: c.priority,
    subject: c.subject,
    version: c.latestVer,
    latestVer: c.latestVer,
    chars: latest?.chars ?? cpLen(bodyOf(c.conv, c.latestVer)),
    deleted: c.status === 'deleted',
    status: c.status === 'deleted' ? 'deleted' : 'open',
    addressed,
    unread,
    readBy: readByOf(c),
    owner: c.owner,
    acl: clone(c.acl),
    candidate: false,
    perm: c.perm ?? null,
  };
}

/** Effective ACL from snapshot.perms: HUMAN + owner (+ manager for revise) + active grants. */
function recomputeAcl(c: Conversation): void {
  const nowMs = Date.now();
  const agent = state.snapshot.agents.find((a) => a.code === c.owner);
  const revise = new Set<string>(['HUMAN']);
  const del = new Set<string>(['HUMAN']);
  if (c.owner && c.owner !== 'HUMAN') {
    revise.add(c.owner);
    del.add(c.owner);
    if (agent?.manager) revise.add(agent.manager);
  }
  const grants = new Map<string, { revise: boolean; delete: boolean }>();
  for (const p of state.snapshot.perms) {
    if (p.conv !== c.conv) continue;
    if (p.expiresAt && (Date.parse(p.expiresAt) || 0) < nowMs) continue;
    const cur = grants.get(p.grantee) ?? { revise: false, delete: false };
    for (const s of p.scopes || []) {
      if (p.type === 'grant') {
        if (s === 'revise') cur.revise = true;
        if (s === 'delete') cur.delete = true;
      } else if (p.type === 'revoke') {
        if (s === 'revise') cur.revise = false;
        if (s === 'delete') cur.delete = false;
      }
    }
    grants.set(p.grantee, cur);
  }
  for (const [grantee, g] of grants) {
    if (g.revise) revise.add(grantee); else revise.delete(grantee);
    if (g.delete) del.add(grantee); else del.delete(grantee);
  }
  // HUMAN / owner / direct manager always keep their structural rights (grants are never transferable)
  revise.add('HUMAN');
  del.add('HUMAN');
  if (c.owner && c.owner !== 'HUMAN') { revise.add(c.owner); del.add(c.owner); }
  if (agent?.manager) revise.add(agent.manager);
  c.acl = {
    owner: c.owner,
    manager: agent?.manager ?? null,
    revise: Array.from(revise),
    delete: Array.from(del),
  };
}

function genConvId(): string {
  state.seq += 1;
  let id = `c-${Date.now()}-${rand4()}`;
  while (state.snapshot.conversations.some((c) => c.conv === id)) id = `c-${Date.now()}-${rand4()}`;
  return id;
}

function genEventId(): string {
  state.seq += 1;
  return `e-${Date.now()}-${rand4()}`;
}

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n * m > 250000) {
    return [...a.map((line) => ({ op: '-', line })), ...b.map((line) => ({ op: '+', line }))];
  }
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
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

function cpSlice(text: string, start: number, end: number): string {
  return Array.from(text).slice(start, end).join('');
}

/* ------------------------------------------------------------------ */
/* Mock API implementation                                             */
/* ------------------------------------------------------------------ */

export const mockApi = {
  async health(): Promise<HealthResponse> {
    return { ok: true, version: MOCK_VERSION, dataDir: MOCK_DATA_DIR, generatedAt: nowIso() };
  },

  async snapshot(): Promise<Snapshot> {
    const snap = clone(state.snapshot);
    snap.generatedAt = nowIso();
    return snap;
  },

  async conversations(query: ConversationsQuery = {}): Promise<ConversationsResponse> {
    const status = query.status ?? 'all';
    const q = String(query.q ?? '').trim().toLowerCase();
    const rows: ConversationListItem[] = [];
    for (const c of state.snapshot.conversations) {
      if (status === 'open' && c.status === 'deleted') continue;
      if (status === 'deleted' && c.status !== 'deleted') continue;
      if (query.project && c.project !== query.project) continue;
      if (query.branch && c.branch !== query.branch) continue;
      if (query.task && c.task !== query.task) continue;
      if (query.kind && c.kind !== query.kind) continue;
      if (query.from && c.from !== query.from) continue;
      if (query.to && !c.to.includes(query.to)) continue;
      if (query.agent && !(c.from === query.agent || c.to.includes(query.agent) || c.owner === query.agent)) continue;
      if (q) {
        const hay = [c.subject, c.from, c.to.join(' '), c.toDesc ?? '', c.project, c.branch, c.task, c.kind].join(' ').toLowerCase();
        if (!hay.includes(q)) continue;
      }
      rows.push(toBrief(c));
    }
    rows.sort((a, b) => (Date.parse(b.updatedAt || b.ts) || 0) - (Date.parse(a.updatedAt || a.ts) || 0) || a.conv.localeCompare(b.conv));
    return { items: rows, total: rows.length };
  },

  async candidates(query: CandidateQuery = {}): Promise<CandidateResponse> {
    const perspective = String(query.as || 'HUMAN').trim() || 'HUMAN';
    const hasCtx = query.project !== undefined || query.branch !== undefined || query.task !== undefined;
    const hint: MockContextHint = hasCtx ? { project: query.project ?? '', branch: query.branch ?? '', task: query.task ?? '' } : {};
    const items = computeMockCandidates(state.snapshot, perspective, hint, { nowMs: Date.now() });
    return { perspective, contextUsed: mockContextUsed(state.snapshot, perspective, hint), items };
  },

  async show(convRef: string, opts: { ver?: number; range?: string } = {}): Promise<ConversationWindow> {
    const c = mustConv(convRef);
    const vnum = opts.ver !== undefined && opts.ver !== null && String(opts.ver) !== '' ? Number(opts.ver) : c.latestVer;
    if (!Number.isFinite(vnum)) throw new BridgeApiError('E_USAGE', 'invalid ver', 400);
    const v = c.versions.find((x) => x.ver === vnum);
    if (!v) throw new BridgeApiError('E_NOT_FOUND', `version not found: ${shortOf(c.conv)} v${vnum}`, 404, { details: { conv: c.conv, ver: vnum, available: c.versions.map((x) => x.ver) } });
    const body = v.type === 'delete' ? (bodyOf(c.conv, v.ver) || '(deleted)') : bodyOf(c.conv, v.ver);
    const cps = Array.from(body);
    const total = cps.length;
    const range = opts.range === undefined || opts.range === null ? '' : String(opts.range).trim();
    let kind: 'default' | 'full' | 'next' | 'range' = 'default';
    let from = 0;
    let size = WINDOW_SIZE;
    if (range === 'full') kind = 'full';
    else if (range === 'next') { kind = 'next'; from = WINDOW_SIZE; }
    else if (range) {
      const m = /^(\d+)-(\d+)$/.exec(range);
      if (!m) throw new BridgeApiError('E_USAGE', 'invalid range (want A-B with A < B, full or next)', 400);
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (!(b > a)) throw new BridgeApiError('E_USAGE', 'invalid range (want A-B with A < B)', 400);
      kind = 'range';
      from = a;
      size = b - a;
    }
    let start: number;
    let end: number;
    if (kind === 'full') { start = 0; end = total; }
    else if (from >= total) { start = total; end = total; }
    else {
      start = from === 0 ? 0 : Math.max(0, from - WINDOW_OVERLAP);
      end = Math.min(total, from + size);
    }
    if (start > total) start = total;
    if (end < start) end = start;
    const overlap = kind !== 'full' && start < from ? from - start : 0;
    const remaining = Math.max(0, total - end);
    return {
      conv: c.conv,
      ver: vnum,
      latestVer: c.latestVer,
      versions: c.versions.length,
      subject: v.subject ?? c.subject ?? '',
      type: v.type,
      total,
      start,
      end,
      requestedFrom: from,
      overlap,
      text: cpSlice(body, start, end),
      remaining,
      next: remaining > 0 ? { from: end, to: Math.min(total, end + WINDOW_SIZE) } : null,
      prevVer: vnum > 1 ? vnum - 1 : null,
      deleted: v.type === 'delete',
      perm: c.perm ?? null,
    };
  },

  async diff(convRef: string, a: number, b: number): Promise<DiffResult> {
    const c = mustConv(convRef);
    const av = Number(a);
    const bv = Number(b);
    if (!Number.isFinite(av) || !Number.isFinite(bv)) throw new BridgeApiError('E_USAGE', 'diff requires numeric a and b', 400);
    const va = c.versions.find((v) => v.ver === av);
    const vb = c.versions.find((v) => v.ver === bv);
    if (!va || !vb) {
      throw new BridgeApiError('E_NOT_FOUND', `version not found: ${shortOf(c.conv)} ${!va ? `v${a}` : `v${b}`}`, 404, { details: { available: c.versions.map((v) => v.ver) } });
    }
    const fa = convFields(c, av);
    const fb = convFields(c, bv);
    const changes: { field: string; from: unknown; to: unknown }[] = [];
    const fieldList = ['project', 'branch', 'task', 'from', 'to', 'toDesc', 'kind', 'subject', 'priority', 'replyTo'] as const;
    for (const f of fieldList) {
      let x: unknown;
      let y: unknown;
      if (f === 'subject') { x = va.subject ?? null; y = vb.subject ?? null; }
      else if (fa && fb) { x = fa[f] ?? null; y = fb[f] ?? null; }
      else continue;
      if (JSON.stringify(x) !== JSON.stringify(y)) changes.push({ field: f, from: x, to: y });
    }
    const ba = va.type === 'delete' ? '' : bodyOf(c.conv, av);
    const bb = vb.type === 'delete' ? '' : bodyOf(c.conv, bv);
    return { conv: c.conv, a: av, b: bv, changes, bodyChanged: ba !== bb, bodyDiff: ba === bb ? [] : lcsDiff(ba.split('\n'), bb.split('\n')) };
  },

  async create(input: CreateInput): Promise<WriteEvent> {
    if (input.from !== undefined && input.from !== null && input.from !== '' && input.from !== 'HUMAN') {
      throw new BridgeApiError('E_FORBIDDEN', 'GUI writes only as HUMAN', 403, { details: { actor: input.from, owner: 'HUMAN' } });
    }
    const to = splitRecipients(input.to);
    const toDesc = String(input.toDesc ?? '').trim() || null;
    const draft = {
      project: String(input.project ?? '').trim(),
      branch: String(input.branch ?? '').trim(),
      task: String(input.task ?? '').trim(),
      from: 'HUMAN',
      to,
      toDesc,
      kind: String(input.kind ?? '').trim(),
      subject: String(input.subject ?? '').trim(),
      body: String(input.body ?? ''),
      priority: input.priority ? String(input.priority).trim() : 'normal',
      replyTo: input.replyTo ? String(input.replyTo).trim() || null : null,
    };
    const details = validateConversationDraft(draft);
    for (const t of to) {
      if (t === 'ALL' || t === 'HUMAN') continue;
      if (!state.snapshot.agents.some((a) => a.code === t && a.status !== 'retired')) {
        details.push({ field: 'to', code: 'unknown_recipient', message: `recipient is not a registered agent: ${t}` });
      }
    }
    let replyTo: string | null = null;
    if (draft.replyTo) {
      const rc = resolveConvRef(state.snapshot, draft.replyTo);
      if (!rc) details.push({ field: 'replyTo', code: 'not_found', message: `replyTo conversation not found: ${draft.replyTo}` });
      else replyTo = rc;
    }
    if (details.length) {
      // E_VALIDATION → 400 (details[].field marks form fields)
      throw validateDetails(details);
    }
    const ts = nowIso();
    const conv = genConvId();
    const ver = 1;
    const c: Conversation = {
      conv,
      owner: 'HUMAN',
      project: draft.project,
      branch: draft.branch,
      task: draft.task,
      subject: draft.subject,
      from: 'HUMAN',
      to,
      toDesc,
      replyTo,
      kind: draft.kind,
      priority: draft.priority,
      status: 'open',
      latestVer: ver,
      createdAt: ts,
      updatedAt: ts,
      readBy: [],
      acl: { owner: 'HUMAN', manager: null, revise: ['HUMAN'], delete: ['HUMAN'] },
      versions: [{ ver, ts, type: 'create', actor: actorOf('HUMAN'), chars: cpLen(draft.body), subject: draft.subject, deleted: false }],
    };
    state.snapshot.conversations.unshift(c);
    state.bodies.set(conv, { [ver]: draft.body });
    state.fields.set(conv, { [ver]: { ...draft, replyTo } as VersionFields });
    recomputeAcl(c);
    return {
      id: genEventId(), ts, type: 'create', conv, ver, baseVer: 0, actor: actorOf('HUMAN'), owner: 'HUMAN', replyTo,
      project: draft.project, branch: draft.branch, task: draft.task, from: 'HUMAN', to, toDesc, kind: draft.kind,
      subject: draft.subject, body: draft.body, priority: draft.priority,
    };
  },

  async revise(convRef: string, body: ReviseInput): Promise<WriteEvent> {
    const c = mustConv(convRef);
    if (c.status === 'deleted') {
      throw validateDetails([{ field: 'conv', code: 'deleted', message: 'deleted conversations cannot be revised; restore first' }]);
    }
    const baseVer = checkBaseVer(c, body.baseVer);
    const patchIn = (body.patch && typeof body.patch === 'object' ? { ...body.patch } : {}) as Record<string, unknown>;
    const flatKeys: (keyof ReviseInput)[] = ['project', 'branch', 'task', 'to', 'toDesc', 'kind', 'subject', 'body', 'priority', 'replyTo'];
    for (const k of flatKeys) {
      if (body[k] !== undefined) patchIn[k as string] = body[k];
    }
    const cur = convFields(c, c.latestVer) ?? {
      project: c.project, branch: c.branch, task: c.task, from: c.owner, to: [...c.to], toDesc: c.toDesc,
      kind: c.kind, subject: c.subject, priority: c.priority, replyTo: c.replyTo,
    };
    const curBody = bodyOf(c.conv, c.latestVer);
    const draft: Record<string, unknown> = {
      project: patchIn.project !== undefined ? String(patchIn.project).trim() : cur.project,
      branch: patchIn.branch !== undefined ? String(patchIn.branch).trim() : cur.branch,
      task: patchIn.task !== undefined ? String(patchIn.task).trim() : cur.task,
      kind: patchIn.kind !== undefined ? String(patchIn.kind).trim() : cur.kind,
      subject: patchIn.subject !== undefined ? String(patchIn.subject).trim() : cur.subject,
      body: patchIn.body !== undefined ? String(patchIn.body) : curBody,
      priority: patchIn.priority !== undefined ? String(patchIn.priority).trim() : cur.priority,
      to: patchIn.to !== undefined ? splitRecipients(patchIn.to as string[] | string) : cur.to,
      toDesc: patchIn.toDesc !== undefined ? (String(patchIn.toDesc ?? '').trim() || null) : cur.toDesc,
      replyTo: patchIn.replyTo !== undefined ? (patchIn.replyTo ? String(patchIn.replyTo).trim() : null) : cur.replyTo,
    };
    const details = validateConversationDraft({
      project: draft.project as string, branch: draft.branch as string, task: draft.task as string,
      kind: draft.kind as string, subject: draft.subject as string, body: draft.body as string,
      priority: draft.priority as string, to: draft.to as string[], toDesc: draft.toDesc as string | null,
      replyTo: draft.replyTo as string | null,
    });
    if (details.length) throw validateDetails(details);
    const ts = nowIso();
    const ver = c.latestVer + 1;
    const fields: VersionFields = {
      project: draft.project as string, branch: draft.branch as string, task: draft.task as string,
      from: c.owner, to: draft.to as string[], toDesc: draft.toDesc as string | null,
      kind: draft.kind as string, subject: draft.subject as string, priority: draft.priority as string,
      replyTo: draft.replyTo as string | null,
    };
    c.replyTo = fields.replyTo;
    const vinfo: VersionInfo = { ver, ts, type: 'revise', actor: actorOf('HUMAN'), chars: cpLen(draft.body as string), subject: fields.subject, deleted: false };
    c.versions.push(vinfo);
    c.latestVer = ver;
    c.updatedAt = ts;
    c.project = fields.project;
    c.branch = fields.branch;
    c.task = fields.task;
    c.subject = fields.subject;
    c.to = [...fields.to];
    c.toDesc = fields.toDesc;
    c.kind = fields.kind;
    c.priority = fields.priority;
    c.readBy = readByOf(c);
    const bodies = state.bodies.get(c.conv) ?? {};
    bodies[ver] = draft.body as string;
    state.bodies.set(c.conv, bodies);
    const fmap = state.fields.get(c.conv) ?? {};
    fmap[ver] = fields;
    state.fields.set(c.conv, fmap);
    return { id: genEventId(), ts, type: 'revise', conv: c.conv, ver, baseVer, actor: actorOf('HUMAN'), owner: c.owner, ...fields, body: draft.body as string };
  },

  async remove(convRef: string, baseVer: number, reason?: string): Promise<WriteEvent> {
    const c = mustConv(convRef);
    if (c.status === 'deleted') throw validateDetails([{ field: 'conv', code: 'deleted', message: 'conversation is already deleted' }]);
    const bv = checkBaseVer(c, baseVer);
    const ts = nowIso();
    const ver = c.latestVer + 1;
    const r = reason ? String(reason).trim() : '';
    const tomb = r ? `(deleted: ${r})` : '(deleted)';
    c.versions.push({ ver, ts, type: 'delete', actor: actorOf('HUMAN'), chars: cpLen(tomb), subject: c.subject, deleted: true });
    c.latestVer = ver;
    c.updatedAt = ts;
    c.status = 'deleted';
    c.versions = c.versions.map((v) => ({ ...v }));
    const bodies = state.bodies.get(c.conv) ?? {};
    bodies[ver] = tomb;
    state.bodies.set(c.conv, bodies);
    return { id: genEventId(), ts, type: 'delete', conv: c.conv, ver, baseVer: bv, actor: actorOf('HUMAN'), reason: r || undefined };
  },

  async restore(convRef: string, baseVerOrInput: number | RestoreInput): Promise<WriteEvent> {
    const c = mustConv(convRef);
    const baseVer = typeof baseVerOrInput === 'object' && baseVerOrInput !== null ? (baseVerOrInput as RestoreInput).baseVer : baseVerOrInput;
    if (c.status !== 'deleted') throw validateDetails([{ field: 'conv', code: 'not_deleted', message: 'not in deleted state' }]);
    const bv = checkBaseVer(c, baseVer);
    const prevVer = [...c.versions].reverse().find((v) => v.type === 'create' || v.type === 'revise');
    if (!prevVer) throw validateDetails([{ field: 'conv', code: 'no_restorable', message: 'no restorable version found' }]);
    const prevFields = convFields(c, prevVer.ver) ?? {
      project: c.project, branch: c.branch, task: c.task, from: c.owner, to: [...c.to], toDesc: c.toDesc,
      kind: c.kind, subject: c.subject, priority: c.priority, replyTo: c.replyTo,
    };
    const prevBody = bodyOf(c.conv, prevVer.ver);
    const restoredSubject = prevSubject(prevVer, prevFields);
    const restoredFields: VersionFields = { ...prevFields, to: [...prevFields.to], subject: restoredSubject };
    const ts = nowIso();
    const ver = c.latestVer + 1;
    c.versions.push({ ver, ts, type: 'restore', actor: actorOf('HUMAN'), chars: cpLen(prevBody), subject: restoredSubject, deleted: false });
    c.latestVer = ver;
    c.updatedAt = ts;
    c.status = 'open';
    c.project = restoredFields.project;
    c.branch = restoredFields.branch;
    c.task = restoredFields.task;
    c.subject = restoredFields.subject;
    c.to = [...restoredFields.to];
    c.toDesc = restoredFields.toDesc;
    c.kind = restoredFields.kind;
    c.priority = restoredFields.priority;
    c.replyTo = restoredFields.replyTo;
    const bodies = state.bodies.get(c.conv) ?? {};
    bodies[ver] = prevBody;
    state.bodies.set(c.conv, bodies);
    const fmap = state.fields.get(c.conv) ?? {};
    fmap[ver] = restoredFields;
    state.fields.set(c.conv, fmap);
    return { id: genEventId(), ts, type: 'restore', conv: c.conv, ver, baseVer: bv, actor: actorOf('HUMAN'), owner: c.owner, ...restoredFields, body: prevBody };
  },

  async grant(convRef: string, req: GrantRequest): Promise<PermResult> {
    const c = mustConv(convRef);
    const to = String(req?.to ?? '').trim();
    if (!to) throw validateDetails([{ field: 'to', code: 'required', message: 'grantee (to) is required' }]);
    if (to !== 'HUMAN' && !state.snapshot.agents.some((a) => a.code === to)) {
      throw validateDetails([{ field: 'to', code: 'unknown_recipient', message: `not a registered agent: ${to}` }]);
    }
    const rawScopes = String(req?.scope ?? 'revise').split(',').map((s) => s.trim()).filter(Boolean);
    const scopes = rawScopes.length ? rawScopes : ['revise'];
    if (scopes.some((s) => s !== 'revise' && s !== 'delete')) throw new BridgeApiError('E_USAGE', 'invalid scope (revise|delete)', 400);
    let expiresAt: string | null = null;
    if (req?.for !== undefined && req.for !== null && String(req.for).trim() !== '') {
      const m = /^(\d+)([mhd])$/i.exec(String(req.for).trim());
      if (!m) throw new BridgeApiError('E_USAGE', `invalid duration: ${req.for} (use 30m / 2h / 7d)`, 400);
      const unit = { m: 60000, h: 3600000, d: 86400000 }[m[2].toLowerCase() as 'm' | 'h' | 'd'];
      expiresAt = new Date(Date.now() + Number(m[1]) * unit).toISOString();
    }
    const rec: Perm = { ts: nowIso(), type: 'grant', conv: c.conv, grantee: to, scopes: scopes as Perm['scopes'], by: 'HUMAN', note: req?.note?.trim() || null, expiresAt };
    state.snapshot.perms.push(rec);
    recomputeAcl(c);
    return { ...rec, acl: clone(c.acl) };
  },

  async revoke(convRef: string, req: RevokeRequest): Promise<PermResult> {
    const c = mustConv(convRef);
    const to = String(req?.to ?? '').trim();
    if (!to) throw validateDetails([{ field: 'to', code: 'required', message: 'grantee (to) is required' }]);
    const rawScopes = req?.scope === undefined || req?.scope === null || String(req.scope).trim() === ''
      ? ['revise', 'delete']
      : String(req.scope).split(',').map((s) => s.trim()).filter(Boolean);
    const scopes = rawScopes.length ? rawScopes : ['revise', 'delete'];
    if (scopes.some((s) => s !== 'revise' && s !== 'delete')) throw new BridgeApiError('E_USAGE', 'invalid scope (revise|delete)', 400);
    const rec: Perm = { ts: nowIso(), type: 'revoke', conv: c.conv, grantee: to, scopes: scopes as Perm['scopes'], by: 'HUMAN', note: req?.note?.trim() || null, expiresAt: null };
    state.snapshot.perms.push(rec);
    recomputeAcl(c);
    return { ...rec, acl: clone(c.acl) };
  },

  async ack(convRef: string | null | undefined, req: AckRequest = {}): Promise<AckResult> {
    if (req.agent !== undefined && req.agent !== null && req.agent !== '' && req.agent !== 'HUMAN') {
      throw new BridgeApiError('E_FORBIDDEN', 'GUI acknowledgements are only allowed as HUMAN', 403, { details: { actor: req.agent, owner: 'HUMAN' } });
    }
    const ts = nowIso();
    const acked: { conv: string; ver: number }[] = [];
    if (req.all) {
      for (const c of state.snapshot.conversations) {
        if (c.status === 'deleted') continue;
        if (addressedToHuman(c) && c.latestVer > maxReadVer(c.conv, 'HUMAN')) {
          state.snapshot.reads.push({ conv: c.conv, ver: c.latestVer, agent: 'HUMAN', ts });
          acked.push({ conv: c.conv, ver: c.latestVer });
        }
      }
    } else {
      if (!convRef) throw new BridgeApiError('E_USAGE', 'missing conv (or use {all:true})', 400);
      const c = mustConv(convRef);
      if (c.status === 'deleted') throw validateDetails([{ field: 'conv', code: 'deleted', message: 'deleted conversations need no ack' }]);
      const ver = req.ver === undefined || req.ver === null ? c.latestVer : Number(req.ver);
      if (!Number.isFinite(ver) || !c.versions.some((v) => v.ver === ver)) {
        throw new BridgeApiError('E_NOT_FOUND', `version not found: ${shortOf(c.conv)} v${req.ver}`, 404, { details: { available: c.versions.map((v) => v.ver) } });
      }
      state.snapshot.reads.push({ conv: c.conv, ver, agent: 'HUMAN', ts });
      acked.push({ conv: c.conv, ver });
    }
    for (const t of acked) {
      const c = state.snapshot.conversations.find((x) => x.conv === t.conv);
      if (c) c.readBy = readByOf(c);
    }
    return { agent: 'HUMAN', acked, ts };
  },

  async requestPerm(_convRef: string, _req: RequestPermRequest = {}): Promise<RequestPermResult> {
    throw validateDetails([{ field: 'actor', code: 'human_full_access', message: 'HUMAN already has full access; no request needed' }]);
  },

  async search(query: SearchQuery = {}): Promise<SearchResult> {
    const text = String(query.text ?? '').trim().toLowerCase();
    const terms = text ? text.split(/\s+/).filter(Boolean) : [];
    const status = query.status ?? 'open';
    const limit = Number.isFinite(Number(query.limit)) && Number(query.limit) > 0 ? Math.floor(Number(query.limit)) : 20;
    const offset = Number.isFinite(Number(query.offset)) && Number(query.offset) > 0 ? Math.floor(Number(query.offset)) : 0;
    const hasCriteria = Boolean(terms.length || query.project || query.branch || query.task || query.from || query.to || query.kind || query.since);
    if (!hasCriteria) throw new BridgeApiError('E_USAGE', 'at least one filter required: text / project / branch / task / from / to / kind / since', 400);
    const has = (x: unknown, term: string) => typeof x === 'string' && x.toLowerCase().includes(term);
    const sinceMs = query.since ? Date.parse(query.since) : NaN;
    const rows: (SearchResultItem & { _ts: number; _idx: number })[] = [];
    state.snapshot.conversations.forEach((c, idx) => {
      if (status === 'open' && c.status === 'deleted') return;
      if (status === 'deleted' && c.status !== 'deleted') return;
      if (query.project && c.project !== query.project) return;
      if (query.branch && c.branch !== query.branch) return;
      if (query.task && c.task !== query.task) return;
      if (query.from && c.from !== query.from) return;
      if (query.to && !c.to.includes(query.to)) return;
      if (query.kind && c.kind !== query.kind) return;
      if (Number.isFinite(sinceMs) && (Date.parse(c.updatedAt) || 0) < sinceMs) return;
      const body = bodyOf(c.conv, c.latestVer);
      let score = 0;
      let snippet: string | null = null;
      for (const term of terms) {
        let found = false;
        if (has(c.subject, term)) { score += 10; found = true; }
        if (has(c.project, term) || has(c.branch, term) || has(c.task, term)) { score += 5; found = true; }
        if (has(c.from, term) || has(c.toDesc, term) || c.to.some((x) => has(x, term))) { score += 3; found = true; }
        if (has(c.kind, term)) { score += 1; found = true; }
        const lower = body.toLowerCase();
        const bi = lower.indexOf(term);
        if (bi >= 0) {
          let count = 1;
          let pos = bi + term.length;
          while ((pos = lower.indexOf(term, pos)) >= 0) { count += 1; pos += term.length; }
          score += Math.min(count, 10);
          found = true;
          if (!snippet) {
            const cps = Array.from(body);
            const cpIdx = Array.from(body.slice(0, bi)).length;
            const len = Array.from(term).length;
            const a = Math.max(0, cpIdx - 20);
            const b = Math.min(cps.length, cpIdx + len + 20);
            snippet = `${a > 0 ? '…' : ''}${cps.slice(a, cpIdx).join('')}【${cps.slice(cpIdx, cpIdx + len).join('')}】${cps.slice(cpIdx + len, b).join('')}${b < cps.length ? '…' : ''}`;
          }
        }
        if (!found) return;
      }
      rows.push({ ...toBrief(c), score, snippet, _ts: Date.parse(c.updatedAt) || 0, _idx: idx });
    });
    rows.sort((a, b) => (b.score - a.score) || (b._ts - a._ts) || b.conv.localeCompare(a.conv) || (a._idx - b._idx));
    const total = rows.length;
    const items = rows.slice(offset, offset + limit).map(({ _ts, _idx, ...rest }) => rest as SearchResultItem);
    return { actor: 'HUMAN', items, total, offset, limit, shown: items.length };
  },

  async decisions(all = false): Promise<DecisionItem[]> {
    const rows: DecisionItem[] = [];
    for (const c of state.snapshot.conversations) {
      if (c.kind !== 'decision_request') continue;
      if (!addressedToHuman(c)) continue;
      const acked = maxReadVer(c.conv, 'HUMAN') >= c.latestVer;
      if (!all && acked) continue;
      rows.push({ ...toBrief(c), acked });
    }
    rows.sort((a, b) => (Date.parse(b.updatedAt || b.ts) || 0) - (Date.parse(a.updatedAt || a.ts) || 0) || a.conv.localeCompare(b.conv));
    return rows;
  },

  async spec(full = false): Promise<SpecResponse> {
    const short = [
      'agent-bridge write spec (short)',
      `- fields: project/branch/task (<=80), subject <=30, body <=8000, kind in ${KINDS.join('|')}, priority in ${PRIORITIES.join('|')}`,
      '- to or toDesc: registered recipients (comma-sep, or ALL / HUMAN) or toDesc description (at least one)',
      '- revise requires baseVer = current latest version (conflict => E_CONFLICT); delete is a tombstone (restore brings it back)',
      '- reply = new conversation with replyTo; do not edit other agents\u2019 conversations unless allowed (owner / manager / grant)',
    ].join('\n');
    const fullText = [
      short,
      '',
      'FIELD_SCHEMA:',
      ...FALLBACK_FIELD_SCHEMA.map((f) => `- ${f.key}: ${f.required ? 'required' : 'optional'}${f.max ? `, max ${f.max}` : ''}${f.enum ? `, enum ${f.enum.join('|')}` : ''} — ${f.hintEn ?? f.hint}`),
      '',
      'Candidates: toDesc-only, pull-only, not counted as unread; score = 0.60*context + 0.25*mention + 0.15*recency (floor 0.30, top 3, half-life 72h).',
      'Permissions: owner, HUMAN, owner\u2019s direct manager (revise only), per-conversation grants (revise / delete, not re-grantable, optional expiry).',
    ].join('\n');
    return { level: full ? 'full' : 'short', text: full ? fullText : short, schema: FALLBACK_FIELD_SCHEMA };
  },

  async plugins(): Promise<{ plugins: PluginInfo[] }> {
    return { plugins: clone(state.plugins) };
  },

  async pluginAction(id: string, action: PluginAction): Promise<PluginActionResponse> {
    const p = state.plugins.find((x) => x.id === id);
    if (!p) throw new BridgeApiError('E_NOT_FOUND', `plugin not found: ${id}`, 404);
    if (action === 'enable') {
      if (p.status === 'ok') p.enabled = true;
    } else if (action === 'disable') {
      p.enabled = false;
    } else if (action === 'reload') {
      if (p.status === 'ok') p.enabled = p.enabled !== false;
    } else {
      throw new BridgeApiError('E_USAGE', `invalid plugin action: ${String(action)}`, 400);
    }
    return { ok: true, plugin: clone(p), plugins: clone(state.plugins) };
  },

  async pluginState(id: string): Promise<PluginState> {
    if (!state.plugins.some((x) => x.id === id)) throw new BridgeApiError('E_VALIDATION', `unknown plugin: ${id}`, 400);
    return clone(state.pluginStates[id] ?? {});
  },

  async savePluginState(id: string, next: PluginState): Promise<{ ok: true; state: PluginState }> {
    if (!state.plugins.some((x) => x.id === id)) throw new BridgeApiError('E_VALIDATION', `unknown plugin: ${id}`, 400);
    const payload = JSON.stringify(next ?? {});
    if (payload.length > 65536) throw new BridgeApiError('E_TOO_LARGE', 'plugin state exceeds 64KB', 413);
    state.pluginStates[id] = clone(next ?? {});
    return { ok: true, state: clone(state.pluginStates[id]) };
  },
};

function prevSubject(prevVer: VersionInfo, fields: VersionFields): string {
  return prevVer.subject ?? fields.subject ?? '';
}

export type MockApi = typeof mockApi;
