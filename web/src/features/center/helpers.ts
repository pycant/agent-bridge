/**
 * Pure helpers for the center views (Mail / Graph / Timeline).
 *
 * No React, no store, no DOM access — everything here is deterministic so the
 * views stay thin and the logic is unit-tested (`__tests__/helpers.test.ts`).
 *
 * Conventions:
 * - coordinates are SVG user units inside a 760×520 viewBox;
 * - colors are returned as CSS `var(--token)` strings so themes stay reactive;
 * - the HUMAN identity is the fixed pseudo-agent `HUMAN`.
 */

import type {
  Conversation,
  ConversationWindow,
  DiffResult,
  Snapshot,
  VersionInfo,
} from '../../api/types';

export const HUMAN = 'HUMAN';
export const ALL = 'ALL';

/** Mail progressive disclosure: first window is 0–300 chars (server default). */
export const MAIL_PAGE_SIZE = 300;

/** Graph viewBox (see docs/gui/mockup.html). */
export const GRAPH_WIDTH = 760;
export const GRAPH_HEIGHT = 520;

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

/** Last 4 chars of a conv id (`c-1797916975523-c164` → `c164`); shorter ids unchanged. */
export function shortConv(conv: string): string {
  const s = String(conv ?? '');
  return s.length > 4 ? s.slice(-4) : s;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Locale-independent string comparator (stable across environments). */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function firstFinite(...values: number[]): number {
  for (const v of values) if (Number.isFinite(v)) return v;
  return 0;
}

/* ------------------------------------------------------------------ */
/* Initials + roles + kind colors                                      */
/* ------------------------------------------------------------------ */

/**
 * Avatar initials (2 chars max):
 * - `HUMAN` → `HU` (the human viewer);
 * - codes split on `-`/`_`/space/camelCase → first letter of first + last token
 *   (`studio-dev` → `SD`, `workbuddy` → `WB` via camelCase: `workBuddy`);
 * - a single short token (≤ 4 chars) → its first letter (`main` → `M`);
 * - a single long token → initials derived from the display `name`
 *   (`workbuddy` + name `WorkBuddy` → `WB`), else its first letter.
 */
export function initialsFor(code: string, name?: string | null): string {
  const raw = String(code ?? '').trim();
  if (!raw) return '?';
  if (raw.toUpperCase() === HUMAN) return 'HU';
  const tokens = tokenize(raw);
  if (tokens.length >= 2) return (tokens[0][0] + tokens[tokens.length - 1][0]).toUpperCase();
  const single = tokens[0] ?? raw;
  if (single.length <= 4) return single.slice(0, 1).toUpperCase();
  const nameTokens = tokenize(String(name ?? ''));
  if (nameTokens.length >= 2) return (nameTokens[0][0] + nameTokens[1][0]).toUpperCase();
  return single.slice(0, 1).toUpperCase();
}

function tokenize(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

export type NodeRole = 'human' | 'lead' | 'builder' | 'reviewer' | 'retired' | 'agent';

/** Lane / sort order: lead → builder → reviewer → other → HUMAN (retired keeps its role rank). */
export function roleRank(role: string | null | undefined, human = false): number {
  if (human) return 4;
  const r = String(role ?? '').trim().toLowerCase();
  if (r === 'lead') return 0;
  if (r === 'builder') return 1;
  if (r === 'reviewer') return 2;
  return 3;
}

export function nodeRole(input: { role?: string | null; retired?: boolean; human?: boolean }): NodeRole {
  if (input.human) return 'human';
  if (input.retired) return 'retired';
  const r = String(input.role ?? '').trim().toLowerCase();
  if (r === 'lead') return 'lead';
  if (r === 'builder') return 'builder';
  if (r === 'reviewer') return 'reviewer';
  return 'agent';
}

export const ROLE_COLORS: Record<NodeRole, string> = {
  human: 'var(--accent)',
  lead: 'var(--info)',
  builder: 'var(--accent)',
  reviewer: 'var(--teal)',
  retired: 'var(--faint)',
  agent: 'var(--muted)',
};

export function roleColor(role: NodeRole): string {
  return ROLE_COLORS[role] ?? 'var(--muted)';
}

/** Badge dot modifier (`kdot k-<class>`, see tokens.css `--k-*`). */
export function kindClass(kind: string | null | undefined): string {
  switch (String(kind ?? '')) {
    case 'task': return 'task';
    case 'report': return 'report';
    case 'question': return 'question';
    case 'info': return 'info';
    case 'decision_request': return 'decision';
    case 'ack': return 'ack';
    default: return 'info';
  }
}

/** SVG fill/stroke color for a conversation kind (timeline dots, legend). */
export function kindColor(kind: string | null | undefined): string {
  switch (String(kind ?? '')) {
    case 'task': return 'var(--k-task)';
    case 'report': return 'var(--k-report)';
    case 'question': return 'var(--k-question)';
    case 'info': return 'var(--k-info)';
    case 'decision_request': return 'var(--k-decision)';
    case 'ack': return 'var(--k-ack)';
    default: return 'var(--muted)';
  }
}

/* ------------------------------------------------------------------ */
/* Unread semantics (shared by Graph filter + pickLatest helpers)      */
/* ------------------------------------------------------------------ */

/** Addressed to the human: sent by HUMAN or `to` contains HUMAN / ALL. */
export function isAddressedToHuman(conv: Conversation): boolean {
  const to = conv.to ?? [];
  return conv.from === HUMAN || to.includes(HUMAN) || to.includes(ALL);
}

/**
 * "Unread" for the Graph's `Unread only` filter:
 * - deleted conversations are never unread;
 * - conversations addressed to HUMAN / ALL are unread until HUMAN is in `readBy`;
 * - agent↔agent conversations are unread while any explicit recipient is not in `readBy`;
 * - toDesc-only candidates (no explicit `to`) are not unread.
 */
export function isUnreadConversation(conv: Conversation): boolean {
  if (conv.status === 'deleted') return false;
  const read = new Set(conv.readBy ?? []);
  const to = conv.to ?? [];
  if (to.includes(HUMAN) || to.includes(ALL)) return !read.has(HUMAN);
  const recipients = to.filter((r) => r && r !== ALL && r !== conv.from);
  return recipients.some((r) => !read.has(r));
}

/* ------------------------------------------------------------------ */
/* Shared canvas scope (time range + project / branch / task + agent)  */
/* ------------------------------------------------------------------ */

export type TimeRangeKey = '24h' | '3d' | '7d' | '30d' | 'all';

export const TIME_RANGE_KEYS: readonly TimeRangeKey[] = ['24h', '3d', '7d', '30d', 'all'];

export const TIME_RANGE_MS: Record<Exclude<TimeRangeKey, 'all'>, number> = {
  '24h': 24 * 3600_000,
  '3d': 3 * 24 * 3600_000,
  '7d': 7 * 24 * 3600_000,
  '30d': 30 * 24 * 3600_000,
};

export interface CanvasScope {
  /** rolling window relative to `nowMs`; `'all'` disables the time filter */
  range: TimeRangeKey;
  /** exact project name (`''` = all projects) */
  project: string;
  branch?: string;
  task?: string;
  /** only conversations involving this agent code (`''` = all agents) */
  agent?: string;
}

export const DEFAULT_CANVAS_SCOPE: CanvasScope = { range: 'all', project: '' };

export function normalizeTimeRange(v: unknown): TimeRangeKey {
  const s = String(v ?? '');
  return (TIME_RANGE_KEYS as readonly string[]).includes(s) ? (s as TimeRangeKey) : 'all';
}

export function normalizeCanvasScope(input: Partial<CanvasScope> = {}): CanvasScope {
  const out: CanvasScope = {
    range: normalizeTimeRange(input.range),
    project: String(input.project ?? '').trim(),
  };
  if (input.branch) out.branch = String(input.branch);
  if (input.task && out.branch) out.task = String(input.task);
  if (input.agent) out.agent = String(input.agent).trim();
  return out;
}

/** True when any scope filter differs from "everything". */
export function isCanvasScopeActive(scope: CanvasScope): boolean {
  return scope.range !== 'all' || Boolean(scope.project || scope.branch || scope.task || scope.agent);
}

/** Best timestamp of a conversation (latest of updatedAt / createdAt / version timestamps). */
export function conversationTimestampMs(c: Conversation): number {
  let best = 0;
  const push = (s: string | undefined) => {
    const ms = Date.parse(s ?? '');
    if (Number.isFinite(ms) && ms > best) best = ms;
  };
  push(c.updatedAt);
  push(c.createdAt);
  for (const v of c.versions ?? []) push(v.ts);
  return best;
}

export function conversationInvolvesAgent(c: Conversation, code: string): boolean {
  if (!code) return true;
  const to = c.to ?? [];
  if (code === HUMAN) return c.from === HUMAN || to.includes(HUMAN) || to.includes(ALL);
  return c.from === code || to.includes(code) || Boolean(c.toDesc && c.toDesc.includes(code));
}

/** Pure conversation filter for the shared time + project + agent scope. */
export function filterConversationsByScope(
  conversations: readonly Conversation[] | null | undefined,
  scope: CanvasScope,
  nowMs: number = Date.now(),
): Conversation[] {
  const norm = normalizeCanvasScope(scope);
  const cutoff = norm.range === 'all' ? null : nowMs - TIME_RANGE_MS[norm.range];
  const out: Conversation[] = [];
  for (const c of conversations ?? []) {
    if (norm.project && (c.project || '-') !== norm.project) continue;
    if (norm.branch && (c.branch || '-') !== norm.branch) continue;
    if (norm.task && (c.task || '-') !== norm.task) continue;
    if (norm.agent && !conversationInvolvesAgent(c, norm.agent)) continue;
    if (cutoff !== null && conversationTimestampMs(c) < cutoff) continue;
    out.push(c);
  }
  return out;
}

/** Filtered snapshot view (same reference when scope is inactive or snapshot is null). */
export function scopeSnapshot(
  snapshot: Snapshot | null | undefined,
  scope: CanvasScope,
  nowMs: number = Date.now(),
): Snapshot | null {
  if (!snapshot) return null;
  const norm = normalizeCanvasScope(scope);
  if (!isCanvasScopeActive(norm)) return snapshot;
  return { ...snapshot, conversations: filterConversationsByScope(snapshot.conversations, norm, nowMs) };
}

/** Distinct non-empty project names in non-deleted conversations (sorted A→Z). */
export function listProjectNames(conversations: readonly Conversation[] | null | undefined): string[] {
  const set = new Set<string>();
  for (const c of conversations ?? []) {
    if (c.status !== 'deleted' && c.project && c.project.trim()) set.add(c.project);
  }
  return Array.from(set).sort(cmpStr);
}

/** Encode a scope into the query tail used by `graph:<query>` / `timeline:<query>` tab keys. */
export function encodeCanvasScope(scope: CanvasScope): string {
  const norm = normalizeCanvasScope(scope);
  const p = new URLSearchParams();
  if (norm.range !== 'all') p.set('range', norm.range);
  if (norm.project) p.set('project', norm.project);
  if (norm.branch) p.set('branch', norm.branch);
  if (norm.task) p.set('task', norm.task);
  if (norm.agent) p.set('agent', norm.agent);
  return p.toString();
}

export function parseCanvasScopeQuery(query: string): CanvasScope {
  const clean = query.replace(/^\?/, '');
  const p = new URLSearchParams(clean);
  return normalizeCanvasScope({
    range: normalizeTimeRange(p.get('range')),
    project: p.get('project') ?? '',
    branch: p.get('branch') ?? undefined,
    task: p.get('task') ?? undefined,
    agent: p.get('agent') ?? undefined,
  });
}

/** Extract initial scope from a tab key (`graph` / `graph:<query>` / `timeline` / `timeline:<query>`). */
export function scopeFromCanvasViewKey(viewKey: string, base: 'graph' | 'timeline'): CanvasScope {
  const k = String(viewKey ?? '');
  if (k === base) return { ...DEFAULT_CANVAS_SCOPE };
  if (k.startsWith(`${base}:`)) return parseCanvasScopeQuery(k.slice(base.length + 1));
  if (k.startsWith(`${base}?`)) return parseCanvasScopeQuery(k.slice(base.length + 1));
  return { ...DEFAULT_CANVAS_SCOPE };
}

/** Concrete tab key for opening a Graph / Timeline tab with a given initial scope. */
export function canvasViewKey(base: 'graph' | 'timeline', scope: Partial<CanvasScope> = {}): string {
  const q = encodeCanvasScope({ ...DEFAULT_CANVAS_SCOPE, ...scope });
  return q ? `${base}:${q}` : base;
}

/* ------------------------------------------------------------------ */
/* Graph: data model                                                   */
/* ------------------------------------------------------------------ */

export interface BuildGraphOptions {
  /** only count conversations that are unread for at least one recipient */
  unreadOnly?: boolean;
  /** which retired agents to include: `involved` (default) = only with conversations, `all`, `none` */
  retired?: 'involved' | 'all' | 'none';
}

export interface GraphNode {
  id: string;
  code: string;
  name: string;
  /** raw agent role (`lead` / `builder` / `reviewer` / …), `human` for HUMAN */
  role: string;
  roleKey: NodeRole;
  human: boolean;
  retired: boolean;
  status: string;
  initials: string;
  color: string;
  /** conversations sent by this node */
  sent: number;
  /** conversations received by this node (per recipient) */
  received: number;
  /** sent + received */
  total: number;
  /** 22–38 px, scaled by involvement */
  radius: number;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  /** conversations from → to (weight = message count) */
  count: number;
  /** of those, how many are unread */
  unread: number;
  /** strongest pair(s) get the accent stroke */
  strong: boolean;
}

export interface GraphData {
  /** HUMAN first, then agents ordered lead → builder → reviewer → other (snapshot order within a role) */
  nodes: GraphNode[];
  /** sorted by count desc, then from, then to */
  edges: GraphEdge[];
  maxEdge: number;
  maxTotal: number;
  /** conversations counted into edges */
  conversations: number;
  /** conversations skipped (deleted, ALL-only, unknown actor, filtered out by unreadOnly) */
  skipped: number;
}

/**
 * Build the relationship graph from a snapshot:
 * nodes = HUMAN + agents; edges = `from → each recipient` (`ALL` skipped, deleted skipped),
 * counted in conversations. Recipients that are neither agents nor HUMAN are skipped.
 */
export function buildGraphData(
  snapshot: Snapshot | null | undefined,
  opts: BuildGraphOptions = {},
): GraphData {
  const unreadOnly = opts.unreadOnly === true;
  const retiredMode = opts.retired ?? 'involved';
  const agents = snapshot?.agents ?? [];
  const convs = snapshot?.conversations ?? [];

  const known = new Set<string>([HUMAN, ...agents.map((a) => a.code)]);
  const sent = new Map<string, number>();
  const received = new Map<string, number>();
  const edgeCounts = new Map<string, { count: number; unread: number }>();

  let conversations = 0;
  let skipped = 0;

  for (const conv of convs) {
    if (conv.status === 'deleted') { skipped += 1; continue; }
    if (unreadOnly && !isUnreadConversation(conv)) { skipped += 1; continue; }
    const from = conv.from;
    if (!known.has(from)) { skipped += 1; continue; }
    const seen = new Set<string>();
    const recipients: string[] = [];
    for (const r of conv.to ?? []) {
      if (!r || r === ALL || r === from || seen.has(r) || !known.has(r)) continue;
      seen.add(r);
      recipients.push(r);
    }
    if (!recipients.length) { skipped += 1; continue; }
    conversations += 1;
    sent.set(from, (sent.get(from) ?? 0) + 1);
    const unread = isUnreadConversation(conv) ? 1 : 0;
    for (const r of recipients) {
      received.set(r, (received.get(r) ?? 0) + 1);
      const key = `${from}\u0000${r}`;
      const cur = edgeCounts.get(key) ?? { count: 0, unread: 0 };
      cur.count += 1;
      cur.unread += unread;
      edgeCounts.set(key, cur);
    }
  }

  // node order: HUMAN, then agents sorted by role rank (stable by snapshot order)
  const orderIndex = new Map<string, number>();
  agents.forEach((a, i) => orderIndex.set(a.code, i));
  const sortedAgents = agents
    .map((a, i) => ({ a, i }))
    .sort((x, y) => roleRank(x.a.role) - roleRank(y.a.role) || x.i - y.i);

  const drafts: Omit<GraphNode, 'radius'>[] = [];
  drafts.push({
    id: HUMAN,
    code: HUMAN,
    name: 'HUMAN',
    role: 'human',
    roleKey: 'human',
    human: true,
    retired: false,
    status: 'human',
    initials: initialsFor(HUMAN),
    color: roleColor('human'),
    sent: sent.get(HUMAN) ?? 0,
    received: received.get(HUMAN) ?? 0,
    total: (sent.get(HUMAN) ?? 0) + (received.get(HUMAN) ?? 0),
  });
  for (const { a } of sortedAgents) {
    const retired = a.status === 'retired';
    const s = sent.get(a.code) ?? 0;
    const r = received.get(a.code) ?? 0;
    const involved = s + r > 0;
    if (retired && retiredMode === 'none') continue;
    if (retired && retiredMode === 'involved' && !involved) continue;
    const roleKey = nodeRole({ role: a.role, retired });
    drafts.push({
      id: a.code,
      code: a.code,
      name: a.name || a.code,
      role: a.role || '',
      roleKey,
      human: false,
      retired,
      status: a.status || 'active',
      initials: initialsFor(a.code, a.name),
      color: roleColor(roleKey),
      sent: s,
      received: r,
      total: s + r,
    });
  }

  const maxTotal = drafts.reduce((m, n) => Math.max(m, n.total), 0);
  const nodes: GraphNode[] = drafts.map((n) => ({
    ...n,
    radius: maxTotal > 0 ? round1(22 + 16 * (n.total / maxTotal)) : 22,
  }));

  const rawEdges = Array.from(edgeCounts.entries())
    .map(([key, v]) => {
      const [from, to] = key.split('\u0000');
      return { id: `${from}→${to}`, from, to, count: v.count, unread: v.unread, strong: false };
    })
    .filter((e) => known.has(e.from) && known.has(e.to))
    .sort((a, b) => b.count - a.count || cmpStr(a.from, b.from) || cmpStr(a.to, b.to));

  const maxEdge = rawEdges.reduce((m, e) => Math.max(m, e.count), 0);
  const edges: GraphEdge[] = rawEdges.map((e) => ({
    ...e,
    strong: e.count === maxEdge && (maxEdge > 1 || rawEdges.length === 1),
  }));

  return { nodes, edges, maxEdge, maxTotal, conversations, skipped };
}

/* ------------------------------------------------------------------ */
/* Graph: layout                                                       */
/* ------------------------------------------------------------------ */

export type GraphLayoutMode = 'force' | 'circle';

export interface GraphLayoutOptions {
  mode?: GraphLayoutMode;
  width?: number;
  height?: number;
  /** force-layout FR iterations (default 120) */
  iterations?: number;
}

export interface PositionedNode extends GraphNode {
  x: number;
  y: number;
}

export interface EdgeLabel {
  x: number;
  y: number;
  text: string;
}

export interface PositionedEdge {
  id: string;
  from: string;
  to: string;
  count: number;
  strong: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** quadratic bezier control point (curved, never overlaps the reverse arc) */
  qx: number;
  qy: number;
  /** SVG path data `M x1 y1 Q qx qy x2 y2` */
  d: string;
  width: number;
  color: string;
  opacity: number;
  /** count bubble (only for the top weighted edges) */
  label: EdgeLabel | null;
}

/**
 * Build a soft curved edge between two node circles:
 * - endpoints trimmed to the circle rims (+gap);
 * - quadratic control point offset along the left normal, so `A→B` and `B→A`
 *   bow to opposite sides automatically and never overlap.
 */
export function buildCurvedEdgePath(
  a: { x: number; y: number; radius: number },
  b: { x: number; y: number; radius: number },
  opts: { bend?: number; offset?: number } = {},
): { x1: number; y1: number; x2: number; y2: number; qx: number; qy: number; d: string } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.max(0.01, Math.hypot(dx, dy));
  const ux = dx / d;
  const uy = dy / d;
  const nx = -uy;
  const ny = ux;
  const off = opts.offset ?? 0;
  const gap = 3;
  const x1 = a.x + ux * (a.radius + gap) + nx * off;
  const y1 = a.y + uy * (a.radius + gap) + ny * off;
  const x2 = b.x - ux * (b.radius + gap) + nx * off;
  const y2 = b.y - uy * (b.radius + gap) + ny * off;
  const bend = opts.bend ?? Math.min(42, d * 0.13);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const qx = round1(mx + nx * bend);
  const qy = round1(my + ny * bend);
  const rx1 = round1(x1);
  const ry1 = round1(y1);
  const rx2 = round1(x2);
  const ry2 = round1(y2);
  return { x1: rx1, y1: ry1, x2: rx2, y2: ry2, qx, qy, d: `M ${rx1} ${ry1} Q ${qx} ${qy} ${rx2} ${ry2}` };
}

/** Point on the quadratic curve at parameter t∈[0,1] (t=0.5 = visual midpoint). */
export function pointOnQuadratic(x1: number, y1: number, qx: number, qy: number, x2: number, y2: number, t: number): { x: number; y: number } {
  const u = 1 - t;
  return { x: u * u * x1 + 2 * u * t * qx + t * t * x2, y: u * u * y1 + 2 * u * t * qy + t * t * y2 };
}

export interface GraphLayout {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  width: number;
  height: number;
}

/** Layout region (node centers stay inside; leaves room for labels below and beside nodes). */
export const GRAPH_REGION = { left: 66, right: 694, top: 58, bottom: 442 } as const;

/** Rough rendered width of a node label at 12px mono (7px per char). */
function labelWidth(code: string): number {
  return Math.max(20, String(code ?? '').length * 7);
}

/**
 * Deterministic graph layout:
 * - `circle`: nodes evenly spread on an ellipse (first node at the top);
 * - `force`: seeded circular start → Fruchterman–Reingold repulsion/attraction with a
 *   collision term sized by node radius + label width → final overlap relaxation.
 * No randomness: the same input always yields the same coordinates, all within bounds.
 */
export function layoutGraph(data: GraphData, opts: GraphLayoutOptions = {}): GraphLayout {
  const mode: GraphLayoutMode = opts.mode === 'circle' ? 'circle' : 'force';
  const W = opts.width ?? 760;
  const H = opts.height ?? 520;
  const nodes = data.nodes;
  const edges = data.edges;
  const n = nodes.length;
  if (n === 0) return { nodes: [], edges: [], width: W, height: H };

  const region = { left: GRAPH_REGION.left, right: W - (760 - GRAPH_REGION.right), top: GRAPH_REGION.top, bottom: H - (520 - GRAPH_REGION.bottom) };
  const cx = (region.left + region.right) / 2;
  const cy = (region.top + region.bottom) / 2;
  const rx = Math.max(0, (region.right - region.left) / 2 - 12);
  const ry = Math.max(0, (region.bottom - region.top) / 2 - 12);

  const pos: { x: number; y: number }[] = nodes.map((_, i) => {
    if (n === 1) return { x: cx, y: cy };
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });

  if (mode === 'force' && n > 1) {
    const iterations = Math.max(1, Math.trunc(opts.iterations ?? 120));
    const er = nodes.map((nd) => nd.radius + 0.28 * labelWidth(nd.code));
    // start closer to the centre than the final ring so the force layout has room to expand
    for (const p of pos) {
      p.x = cx + (p.x - cx) * 0.62;
      p.y = cy + (p.y - cy) * 0.62;
    }
    const area = (region.right - region.left) * (region.bottom - region.top);
    const regW0 = region.right - region.left;
    const regH0 = region.bottom - region.top;
    // generous natural distance so small/medium graphs spread across the canvas
    // instead of clumping into a tiny central ball
    const k = Math.min(Math.min(regW0, regH0) * 0.46, Math.max(150, Math.sqrt(area / Math.max(1, n)) * 1.18));
    const idxById = new Map(nodes.map((nd, i) => [nd.id, i]));
    const springs: { i: number; j: number; mult: number }[] = [];
    for (const e of edges) {
      const i = idxById.get(e.from);
      const j = idxById.get(e.to);
      if (i === undefined || j === undefined || i === j) continue;
      springs.push({ i, j, mult: 0.8 + 0.08 * Math.min(e.count, 6) });
    }
    const clampPos = (p: { x: number; y: number }) => {
      p.x = clamp(p.x, region.left, region.right);
      p.y = clamp(p.y, region.top, region.bottom);
    };
    let temp = Math.min(region.right - region.left, region.bottom - region.top) * 0.22;

    for (let it = 0; it < iterations; it += 1) {
      const disp = pos.map(() => ({ x: 0, y: 0 }));
      // pairwise repulsion (+ collision boost)
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          let dx = pos[i].x - pos[j].x;
          let dy = pos[i].y - pos[j].y;
          let d = Math.hypot(dx, dy);
          if (d < 0.01) {
            dx = i - j || 0.5;
            dy = 0.5;
            d = Math.hypot(dx, dy);
          }
          const ux = dx / d;
          const uy = dy / d;
          let f = ((k * k) / d) * 0.85;
          const minD = er[i] + er[j] + 8;
          if (d < minD) f += (minD - d) * 1.6;
          disp[i].x += ux * f;
          disp[i].y += uy * f;
          disp[j].x -= ux * f;
          disp[j].y -= uy * f;
        }
      }
      // edge springs
      for (const s of springs) {
        const dx = pos[s.i].x - pos[s.j].x;
        const dy = pos[s.i].y - pos[s.j].y;
        const d = Math.max(0.01, Math.hypot(dx, dy));
        const f = ((d * d) / k) * s.mult * 0.36;
        const ux = dx / d;
        const uy = dy / d;
        disp[s.i].x -= ux * f;
        disp[s.i].y -= uy * f;
        disp[s.j].x += ux * f;
        disp[s.j].y += uy * f;
      }
      for (let i = 0; i < n; i += 1) {
        const len = Math.hypot(disp[i].x, disp[i].y);
        if (len > 0) {
          const step = Math.min(len, temp) / len;
          pos[i].x += disp[i].x * step;
          pos[i].y += disp[i].y * step;
        }
        clampPos(pos[i]);
      }
      temp = temp * 0.985 + 0.05;
    }

    // final overlap relaxation (pure separation, clamped to the region)
    const minGap = (i: number, j: number) => er[i] + er[j] + 10;
    for (let it = 0; it < 40; it += 1) {
      let moved = false;
      for (let i = 0; i < n; i += 1) {
        for (let j = i + 1; j < n; j += 1) {
          let dx = pos[j].x - pos[i].x;
          let dy = pos[j].y - pos[i].y;
          let d = Math.hypot(dx, dy);
          if (d < 0.01) {
            dx = 1;
            dy = 0.3;
            d = Math.hypot(dx, dy);
          }
          const need = minGap(i, j);
          if (d < need) {
            const push = (need - d) / 2;
            const ux = dx / d;
            const uy = dy / d;
            pos[i].x -= ux * push;
            pos[i].y -= uy * push;
            pos[j].x += ux * push;
            pos[j].y += uy * push;
            clampPos(pos[i]);
            clampPos(pos[j]);
            moved = true;
          }
        }
      }
      if (!moved) break;
    }

    // recenter the result in the region (pure shift, clamped so nothing leaves the region)
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pos) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const regW = region.right - region.left;
    const regH = region.bottom - region.top;
    const dx = maxX - minX <= regW ? clamp(cx - (minX + maxX) / 2, region.left - minX, region.right - maxX) : 0;
    const dy = maxY - minY <= regH ? clamp(cy - (minY + maxY) / 2, region.top - minY, region.bottom - maxY) : 0;
    if (dx !== 0 || dy !== 0) {
      for (const p of pos) {
        p.x += dx;
        p.y += dy;
      }
    }
  }

  const placed: PositionedNode[] = nodes.map((nd, i) => ({
    ...nd,
    x: round1(pos[i].x),
    y: round1(pos[i].y),
  }));
  const out = recomputeGraphEdges(placed, edges);
  return { nodes: placed, edges: out, width: W, height: H };
}

/** Curved edge geometry + weight strokes + count bubbles for a set of node positions. */
export function recomputeGraphEdges(placed: PositionedNode[], edges: GraphEdge[]): PositionedEdge[] {
  const byId = new Map(placed.map((nd) => [nd.id, nd]));
  const maxCount = Math.max(1, edges.reduce((m, e) => Math.max(m, e.count), 0));
  const edgeKeys = new Set(edges.map((e) => `${e.from}\u0000${e.to}`));
  const strongCount = edges.reduce((m, e) => (e.strong ? Math.max(m, e.count) : m), 0);
  const out: PositionedEdge[] = [];

  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const reverse = edgeKeys.has(`${e.to}\u0000${e.from}`);
    const bend = reverse ? Math.min(74, Math.hypot(b.x - a.x, b.y - a.y) * 0.24) : Math.min(42, Math.hypot(b.x - a.x, b.y - a.y) * 0.14);
    const curve = buildCurvedEdgePath(a, b, { bend, offset: reverse ? 3.5 : 0 });
    const strong = e.strong;
    const reverseStrong = !strong && reverse && strongCount > 0 && edges.some(
      (o) => o.to === e.from && o.from === e.to && o.strong,
    );
    const width = 1.1 + 3.1 * (e.count / maxCount);
    out.push({
      id: e.id,
      from: e.from,
      to: e.to,
      count: e.count,
      strong,
      ...curve,
      width: round2(width),
      color: strong || reverseStrong ? 'var(--accent)' : 'var(--border2)',
      opacity: strong ? 1 : reverseStrong ? 0.55 : 0.85,
      label: null,
    });
  }

  const labelled = out
    .filter((e) => e.count >= 2)
    .sort((a, b) => b.count - a.count || cmpStr(a.id, b.id))
    .slice(0, 8);
  for (const e of labelled) {
    const mx = (e.x1 + e.x2) / 2;
    const my = (e.y1 + e.y2) / 2;
    const vx = e.qx - mx;
    const vy = e.qy - my;
    const vl = Math.max(0.01, Math.hypot(vx, vy));
    const mid = pointOnQuadratic(e.x1, e.y1, e.qx, e.qy, e.x2, e.y2, 0.5);
    e.label = {
      x: round1(mid.x + (vx / vl) * 13),
      y: round1(mid.y + (vy / vl) * 13 + 3.5),
      text: String(e.count),
    };
  }

  return out;
}

/**
 * Ego-network subgraph around `agentCode` (the agent itself + every direct
 * counterparty, keeping only edges between them). Empty / unknown agent → unchanged.
 */
export function egoGraphData(data: GraphData, agentCode: string | undefined): GraphData {
  const code = String(agentCode ?? '').trim();
  if (!code) return data;
  const keep = new Set<string>([code]);
  const edges = data.edges.filter((e) => {
    if (e.from === code) { keep.add(e.to); return true; }
    if (e.to === code) { keep.add(e.from); return true; }
    return false;
  });
  // also keep edges among direct neighbours so small clusters stay coherent
  const innerEdges = data.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const innerIds = new Set(innerEdges.map((e) => e.id));
  for (const e of edges) if (!innerIds.has(e.id)) innerEdges.push(e);
  const nodes = data.nodes.filter((n) => keep.has(n.id));
  if (!nodes.some((n) => n.id === code)) return { nodes: data.nodes.filter((n) => n.id === HUMAN || n.total > 0), edges: [], maxEdge: 0, maxTotal: data.maxTotal, conversations: 0, skipped: data.conversations + data.skipped };
  const maxEdge = innerEdges.reduce((m, e) => Math.max(m, e.count), 0);
  const maxTotal = nodes.reduce((m, n) => Math.max(m, n.total), 0);
  const relabelled = innerEdges.map((e) => ({ ...e, strong: maxEdge > 0 && e.count === maxEdge }));
  return {
    nodes: nodes.map((n) => ({ ...n, radius: maxTotal > 0 ? round1(22 + 16 * (n.total / maxTotal)) : 22 })),
    edges: relabelled,
    maxEdge,
    maxTotal,
    conversations: data.conversations,
    skipped: data.skipped,
  };
}

/**
 * Latest conversation involving `code` (sorted by `updatedAt`, then `createdAt`, then conv id):
 * - an agent is involved when it is the sender or an explicit recipient;
 * - HUMAN is involved when it sent the conversation or `to` includes HUMAN / ALL.
 * Open conversations win over deleted ones (deleted only when nothing else exists).
 */
export function pickLatestConvForAgent(
  snapshot: Snapshot | null | undefined,
  code: string,
): Conversation | null {
  const convs = snapshot?.conversations ?? [];
  const target = String(code ?? '');
  if (!target) return null;
  const involves = (c: Conversation): boolean => {
    const to = c.to ?? [];
    if (target === HUMAN) return c.from === HUMAN || to.includes(HUMAN) || to.includes(ALL);
    return c.from === target || to.includes(target);
  };
  const ts = (c: Conversation): number => {
    const u = Date.parse(c.updatedAt ?? '');
    if (Number.isFinite(u)) return u;
    const cr = Date.parse(c.createdAt ?? '');
    return Number.isFinite(cr) ? cr : 0;
  };
  const hits = convs.filter(involves).sort((a, b) => ts(b) - ts(a) || cmpStr(String(b.conv), String(a.conv)));
  if (!hits.length) return null;
  const open = hits.find((c) => c.status !== 'deleted');
  return open ?? hits[0];
}

/* ------------------------------------------------------------------ */
/* Timeline: data model + layout                                       */
/* ------------------------------------------------------------------ */

export const TL_WIDTH = 760;
export const TL_HEIGHT = 520;
/** left gutter holding lane labels */
export const TL_LEFT = 122;
export const TL_RIGHT = 736;
/** top of the vertical tick lines; tick labels sit 14px above */
export const TL_TICK_TOP = 58;
/** top/bottom of the lane area */
export const TL_TOP = 84;
export const TL_BOTTOM = 494;
/** minimum horizontal distance between two points on the same sub-row */
export const TL_ROW_GAP = 16;
/** horizontal padding inside the plot for the first/last event */
const TL_X_PAD = 8;
const TL_TICK_COUNT = 6;

export interface TimelineLane {
  id: string;
  label: string;
  /** agent role (`lead` / `builder` / `reviewer` / …), `human` for HUMAN */
  role: string;
  human: boolean;
  retired: boolean;
  color: string;
  /** lane label anchor x */
  x: number;
  /** lane center line y */
  y: number;
  top: number;
  bottom: number;
  height: number;
  /** number of stacked sub-rows in this lane (≥ 1) */
  depth: number;
  events: number;
}

export interface TimelineEvent {
  id: string;
  conv: string;
  convShort: string;
  ver: number;
  /** latest version of the conversation */
  versions: number;
  ts: string;
  tsMs: number;
  /** create | revise | delete | restore | … */
  type: string;
  actor: string;
  laneId: string;
  laneIndex: number;
  /** sub-row inside the lane (0 = top) for events that collide horizontally */
  row: number;
  x: number;
  y: number;
  kind: string;
  color: string;
  subject: string;
  priority: string;
  replyTo: string | null;
  perm: boolean;
  deleted: boolean;
  isLatest: boolean;
  isCreate: boolean;
  /** short text shown above the point (`c164`, `c164 v3`, `4069 perm`) */
  label: string;
  showLabel: boolean;
}

export interface TimelineLink {
  id: string;
  fromConv: string;
  toConv: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** cubic bezier path */
  d: string;
  color: string;
  dashed: boolean;
}

export interface TimelineTick {
  x: number;
  ms: number;
  label: string;
}

export type TimelineSpacing = 'time' | 'even';

export interface BuildTimelineOptions {
  /**
   * `time` (default): linear by real timestamp (bursts may stack).
   * `even`: by global chronological order at equal intervals across the plot
   * width — dense bursts spread out in sequence order instead of piling into one column.
   */
  spacing?: TimelineSpacing;
}

export interface TimelineData {
  lanes: TimelineLane[];
  events: TimelineEvent[];
  links: TimelineLink[];
  ticks: TimelineTick[];
  range: { minMs: number; maxMs: number };
  empty: boolean;
  rowHeight: number;
  bounds: { left: number; right: number; top: number; bottom: number };
  /** spacing mode actually used */
  spacing: TimelineSpacing;
  /** rightmost x of lane lines / content (>= bounds.right when `even` overflows 760) */
  contentRight: number;
}

/** `HH:mm` local clock; `withDate` prepends `MM-DD `. */
export function formatClock(ms: number, withDate = false): string {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (!withDate) return `${hh}:${mm}`;
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mo}-${dd} ${hh}:${mm}`;
}

/** Cubic bezier connecting a reply's create point to the target's latest point. */
export function timelineLinkPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dy) < 4) {
    // same lane: bow the curve vertically so it stays visible
    const bend = Math.max(18, Math.min(44, Math.abs(dx) * 0.16)) * (y1 < TL_HEIGHT / 2 ? -1 : 1);
    return `M ${round1(x1)} ${round1(y1)} C ${round1(x1 + dx * 0.25)} ${round1(y1 + bend)}, ${round1(x2 - dx * 0.25)} ${round1(y2 + bend)}, ${round1(x2)} ${round1(y2)}`;
  }
  return `M ${round1(x1)} ${round1(y1)} C ${round1(x1)} ${round1(y1 + dy * 0.45)}, ${round1(x2)} ${round1(y2 - dy * 0.45)}, ${round1(x2)} ${round1(y2)}`;
}

/**
 * Build the swimlane timeline:
 * - one lane per actor that appears in version events, ordered lead → builder → reviewer → other → HUMAN;
 * - x = event time (linear, padded 8px); same-lane events closer than 16px stack into extra rows
 *   (row heights adapt so a burst of events stays readable and clickable);
 * - labels are placed above points, greedily skipping ones that would overlap on the same row;
 * - replyTo conversations draw a cubic link from their first event to the target's latest event.
 */
export function buildTimelineData(
  snapshot: Snapshot | null | undefined,
  opts: BuildTimelineOptions = {},
): TimelineData {
  const spacing: TimelineSpacing = opts.spacing === 'even' ? 'even' : 'time';
  const left = TL_LEFT;
  const right = TL_RIGHT;
  const top = TL_TOP;
  const bottom = TL_BOTTOM;
  const bounds = { left, right, top, bottom };
  const empty = (): TimelineData => ({
    lanes: [], events: [], links: [], ticks: [], range: { minMs: 0, maxMs: 0 }, empty: true, rowHeight: 0, bounds,
    spacing, contentRight: right,
  });
  const agents = snapshot?.agents ?? [];
  const convs = snapshot?.conversations ?? [];
  if (!convs.length) return empty();

  interface RawDraft {
    conv: Conversation;
    v: VersionInfo;
    actor: string;
    tsMs: number;
  }
  const raw: RawDraft[] = [];
  for (const conv of convs) {
    const versions: VersionInfo[] = Array.isArray(conv.versions) && conv.versions.length
      ? [...conv.versions].sort((a, b) => a.ver - b.ver)
      : [{
          ver: conv.latestVer || 1,
          ts: conv.createdAt,
          type: 'create',
          actor: { name: conv.from, kind: 'agent' },
          chars: 0,
          subject: conv.subject,
          deleted: false,
        }];
    for (const v of versions) {
      const actor = v.actor && v.actor.name ? v.actor.name : (conv.from || HUMAN);
      const tsMs = firstFinite(
        Date.parse(v.ts ?? ''),
        Date.parse(conv.updatedAt ?? ''),
        Date.parse(conv.createdAt ?? ''),
      );
      raw.push({ conv, v, actor, tsMs });
    }
  }
  if (!raw.length) return empty();

  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const r of raw) {
    if (r.tsMs < minMs) minMs = r.tsMs;
    if (r.tsMs > maxMs) maxMs = r.tsMs;
  }
  const span = maxMs - minMs;
  const xOf = (ms: number): number => (
    span > 0 ? left + TL_X_PAD + ((ms - minMs) / span) * (right - left - 2 * TL_X_PAD) : (left + right) / 2
  );
  let contentRight = right;

  // --- lanes -------------------------------------------------------------
  const agentByCode = new Map(agents.map((a) => [a.code, a]));
  const agentIndex = new Map(agents.map((a, i) => [a.code, i]));
  const laneIds = Array.from(new Set(raw.map((r) => r.actor)));
  const orderOf = (id: string): number => {
    if (id === HUMAN) return 1e6;
    return agentIndex.get(id) ?? 5e5;
  };
  laneIds.sort((a, b) => {
    const ra = roleRank(agentByCode.get(a)?.role, a === HUMAN);
    const rb = roleRank(agentByCode.get(b)?.role, b === HUMAN);
    return ra - rb || orderOf(a) - orderOf(b) || cmpStr(a, b);
  });

  // --- events (per lane, sorted by time) --------------------------------
  const events: TimelineEvent[] = [];
  const byLane = new Map<string, TimelineEvent[]>();
  for (const r of raw) {
    const type = r.v.type || 'create';
    const ev: TimelineEvent = {
      id: `${r.conv.conv}:${r.v.ver}`,
      conv: r.conv.conv,
      convShort: shortConv(r.conv.conv),
      ver: r.v.ver,
      versions: r.conv.latestVer,
      ts: r.v.ts ?? '',
      tsMs: r.tsMs,
      type,
      actor: r.actor,
      laneId: r.actor,
      laneIndex: -1,
      row: 0,
      x: round1(xOf(r.tsMs)),
      y: 0,
      kind: r.conv.kind || 'info',
      color: kindColor(r.conv.kind),
      subject: r.v.subject ?? r.conv.subject ?? '',
      priority: r.conv.priority || 'normal',
      replyTo: r.conv.replyTo ?? null,
      perm: !!r.conv.perm,
      deleted: type === 'delete' || !!r.v.deleted,
      isLatest: r.v.ver === r.conv.latestVer,
      isCreate: type === 'create',
      label: '',
      showLabel: false,
    };
    events.push(ev);
    const list = byLane.get(ev.laneId) ?? [];
    list.push(ev);
    byLane.set(ev.laneId, list);
  }
  const seqSorted: TimelineEvent[] = [];
  if (spacing === 'even') {
    seqSorted.push(...events);
    seqSorted.sort((a, b) => a.tsMs - b.tsMs || a.ver - b.ver || cmpStr(a.id, b.id));
    // distribute evenly across the visible plot width: every event is on screen at
    // once; wheel zoom / Shift+wheel X-stretch pulls dense stretches further apart.
    const n = seqSorted.length;
    const spanX = right - left - 2 * TL_X_PAD;
    seqSorted.forEach((ev, i) => {
      ev.x = round1(n > 1 ? left + TL_X_PAD + (i * spanX) / (n - 1) : (left + right) / 2);
    });
    contentRight = right;
  }
  for (const list of byLane.values()) {
    list.sort((a, b) => a.tsMs - b.tsMs || a.ver - b.ver || cmpStr(a.conv, b.conv));
  }

  // --- row assignment + lane geometry ------------------------------------
  let totalRows = 0;
  const depthById = new Map<string, number>();
  for (const id of laneIds) {
    const list = byLane.get(id) ?? [];
    const rowEnds: number[] = [];
    for (const ev of list) {
      let row = rowEnds.findIndex((end) => ev.x - end >= TL_ROW_GAP);
      if (row < 0) {
        row = rowEnds.length;
        rowEnds.push(Number.NEGATIVE_INFINITY);
      }
      rowEnds[row] = ev.x;
      ev.row = row;
    }
    const depth = Math.max(1, rowEnds.length);
    depthById.set(id, depth);
    totalRows += depth;
  }
  const rowHeight = (bottom - top) / Math.max(1, totalRows);

  const lanes: TimelineLane[] = [];
  let cursor = top;
  laneIds.forEach((id, li) => {
    const depth = depthById.get(id) ?? 1;
    const height = depth * rowHeight;
    const laneTop = cursor;
    cursor += height;
    const agent = agentByCode.get(id);
    const human = id === HUMAN;
    const retired = agent?.status === 'retired';
    const roleKey = nodeRole({ role: agent?.role, retired, human });
    const centerY = laneTop + rowHeight / 2;
    const list = byLane.get(id) ?? [];
    for (const ev of list) {
      ev.laneIndex = li;
      ev.y = round1(laneTop + ev.row * rowHeight + rowHeight / 2);
    }
    lanes.push({
      id,
      label: id,
      role: human ? 'human' : (agent?.role?.trim() || 'agent'),
      human,
      retired,
      color: roleColor(roleKey),
      x: left - 6,
      y: round1(centerY),
      top: round1(laneTop),
      bottom: round1(laneTop + height),
      height: round1(height),
      depth,
      events: list.length,
    });
  });

  // --- point labels (greedy, per lane+row) -------------------------------
  for (const id of laneIds) {
    const list = byLane.get(id) ?? [];
    for (const ev of list) {
      ev.label = ev.convShort + (ev.ver > 1 && ev.isLatest ? ` v${ev.ver}` : '') + (ev.perm ? ' perm' : '');
    }
  }
  if (rowHeight >= 16) {
    for (const id of laneIds) {
      const list = byLane.get(id) ?? [];
      const placedByRow = new Map<number, { x: number; w: number }[]>();
      for (const ev of list) {
        const w = ev.label.length * 6 + 2;
        const placed = placedByRow.get(ev.row) ?? [];
        if (placed.every((p) => Math.abs(p.x - ev.x) >= (p.w + w) / 2 + 3)) {
          ev.showLabel = true;
          placed.push({ x: ev.x, w });
          placedByRow.set(ev.row, placed);
        }
      }
    }
  }

  // --- ticks -------------------------------------------------------------
  const ticks: TimelineTick[] = [];
  const withDate = new Date(minMs).toDateString() !== new Date(maxMs).toDateString();
  if (spacing === 'even' && seqSorted.length > 0) {
    const seenMs = new Set<string>();
    for (let k = 0; k < TL_TICK_COUNT; k += 1) {
      const idx = Math.round((k * (seqSorted.length - 1)) / (TL_TICK_COUNT - 1));
      const ev = seqSorted[idx];
      const key = `${idx}`;
      if (seenMs.has(key)) continue;
      seenMs.add(key);
      ticks.push({ x: round1(ev.x), ms: ev.tsMs, label: formatClock(ev.tsMs, withDate) });
    }
  } else if (span <= 0) {
    ticks.push({ x: round1(xOf(minMs)), ms: minMs, label: formatClock(minMs, withDate) });
  } else {
    for (let i = 0; i < TL_TICK_COUNT; i += 1) {
      const ms = minMs + (span * i) / (TL_TICK_COUNT - 1);
      ticks.push({ x: round1(xOf(ms)), ms: Math.round(ms), label: formatClock(ms, withDate) });
    }
  }

  // --- replyTo links -----------------------------------------------------
  const eventsByConv = new Map<string, TimelineEvent[]>();
  for (const ev of events) {
    const arr = eventsByConv.get(ev.conv) ?? [];
    arr.push(ev);
    eventsByConv.set(ev.conv, arr);
  }
  const links: TimelineLink[] = [];
  for (const conv of convs) {
    const target = conv.replyTo;
    if (!target) continue;
    const srcList = eventsByConv.get(conv.conv);
    const tgtList = eventsByConv.get(target);
    if (!srcList || !srcList.length || !tgtList || !tgtList.length) continue;
    const src = srcList.reduce((a, b) => (b.tsMs < a.tsMs || (b.tsMs === a.tsMs && b.ver < a.ver) ? b : a));
    const tgt = tgtList.reduce((a, b) => (b.tsMs > a.tsMs || (b.tsMs === a.tsMs && b.ver > a.ver) ? b : a));
    links.push({
      id: `${shortConv(conv.conv)}-${shortConv(target)}`,
      fromConv: conv.conv,
      toConv: target,
      x1: src.x,
      y1: src.y,
      x2: tgt.x,
      y2: tgt.y,
      d: timelineLinkPath(src.x, src.y, tgt.x, tgt.y),
      color: 'var(--info)',
      dashed: conv.kind === 'question' || conv.kind === 'decision_request',
    });
  }

  return {
    lanes,
    events,
    links,
    ticks,
    range: { minMs, maxMs },
    empty: false,
    rowHeight: round2(rowHeight),
    bounds,
    spacing,
    contentRight,
  };
}

/** Timeline zoom: viewBox cropped around `(cx, cy)` by `zoom` (1 = full 760×520), clamped to the canvas. */
export function zoomViewBox(zoom: number, cx: number, cy: number, width = TL_WIDTH, height = TL_HEIGHT): string {
  const z = clamp(Number.isFinite(zoom) ? zoom : 1, 1, 6);
  if (z === 1) return `0 0 ${width} ${height}`;
  const w = width / z;
  const h = height / z;
  const x = clamp(cx - w / 2, 0, width - w);
  const y = clamp(cy - h / 2, 0, height - h);
  return `${round1(x)} ${round1(y)} ${round1(w)} ${round1(h)}`;
}

/* ------------------------------------------------------------------ */
/* Mail: window state + progressive disclosure                         */
/* ------------------------------------------------------------------ */

export interface WindowTextState {
  conv: string;
  ver: number;
  latestVer: number;
  versions: number;
  subject: string;
  /** create | revise | delete | restore */
  type: string;
  /** accumulated text (grows with Load next / Load all) */
  text: string;
  /** char range of `text` in the full body (code points) */
  start: number;
  end: number;
  total: number;
  remaining: number;
  next: { from: number; to: number } | null;
  deleted: boolean;
  perm: boolean;
}

export function fromWindow(win: ConversationWindow): WindowTextState {
  const start = Math.max(0, Number(win.start) || 0);
  const end = Math.max(start, Number(win.end) || 0);
  const total = Math.max(end, Number(win.total) || 0);
  const next = win.next && Number.isFinite(Number(win.next.from)) && Number.isFinite(Number(win.next.to))
    ? { from: Number(win.next.from), to: Number(win.next.to) }
    : null;
  return {
    conv: win.conv,
    ver: win.ver,
    latestVer: win.latestVer,
    versions: win.versions,
    subject: win.subject || '',
    type: win.type || 'create',
    text: win.text ?? '',
    start,
    end,
    total,
    remaining: Math.max(0, Number(win.remaining) || Math.max(0, total - end)),
    next,
    deleted: !!win.deleted,
    perm: !!win.perm,
  };
}

/**
 * Merge a follow-up window response into the current text state:
 * - different conv/version, or a response starting at/before what we already have → replace;
 * - overlapping window (server includes `overlap` chars before the requested offset) → append only
 *   the new code points (code-point aware, matching the server's char indexing);
 * - response fully inside the current text → keep the text, refresh metadata.
 */
export function mergeWindow(prev: WindowTextState | null, resp: ConversationWindow): WindowTextState {
  const next = fromWindow(resp);
  if (!prev || prev.conv !== next.conv || prev.ver !== next.ver) return next;
  if (next.start <= prev.start) return next;
  const cps = Array.from(next.text);
  const overlap = prev.end - next.start;
  const meta = {
    latestVer: next.latestVer,
    versions: next.versions,
    total: next.total,
    remaining: next.remaining,
    next: next.next,
    deleted: next.deleted || prev.deleted,
    type: next.type,
    subject: next.subject,
  };
  if (overlap >= cps.length) {
    return { ...prev, ...meta, end: Math.max(prev.end, next.end) };
  }
  const appended = overlap > 0 ? cps.slice(overlap).join('') : next.text;
  return {
    ...prev,
    ...meta,
    text: prev.text + appended,
    end: Math.max(prev.end, next.end),
  };
}

/** First/refresh request: `0-300` (or `0-<keepEnd>` to keep expanded text across snapshot refreshes). */
export function rangeForInitial(keepEnd = 0): string {
  const end = Math.max(0, Math.round(Number(keepEnd) || 0));
  return end > MAIL_PAGE_SIZE ? `0-${end}` : `0-${MAIL_PAGE_SIZE}`;
}

/** Next slice request: prefer the server's `next` window, else continue from `end`. */
export function rangeForNext(win: WindowTextState, page = MAIL_PAGE_SIZE): string | null {
  if (win.next && win.next.to > win.next.from) return `${win.next.from}-${win.next.to}`;
  if (win.end < win.total) return `${win.end}-${Math.min(win.total, win.end + page)}`;
  return null;
}

/** True when more of the body is still unloaded. */
export function windowHasMore(win: WindowTextState): boolean {
  return win.end < win.total;
}

/* ------------------------------------------------------------------ */
/* Mail: body parsing (lead line, paragraphs, numbered items, `code`)  */
/* ------------------------------------------------------------------ */

export interface InlineToken {
  type: 'text' | 'code';
  value: string;
}

/** Split a line into plain text and inline `` `code` `` spans. */
export function tokenizeInline(text: string): InlineToken[] {
  const s = String(text ?? '');
  const out: InlineToken[] = [];
  const pushText = (value: string): void => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last && last.type === 'text') last.value += value;
    else out.push({ type: 'text', value });
  };
  let i = 0;
  while (i < s.length) {
    const start = s.indexOf('`', i);
    if (start < 0) {
      pushText(s.slice(i));
      break;
    }
    const end = s.indexOf('`', start + 1);
    if (end < 0 || end === start + 1) {
      // unmatched or empty backticks → literal text
      pushText(s.slice(i, start + 1));
      i = start + 1;
      continue;
    }
    if (start > i) pushText(s.slice(i, start));
    out.push({ type: 'code', value: s.slice(start + 1, end) });
    i = end + 1;
  }
  return out;
}

export interface BodyLine {
  type: 'p' | 'item';
  text: string;
  /** `1)` / `2.` marker for numbered items */
  num?: string;
}

export interface ParsedBody {
  /** first non-empty line (styled `.lead`), null when the body is empty */
  lead: string | null;
  lines: BodyLine[];
}

/** Parse a raw body: first line = lead, blank lines separate blocks, `1)` / `2.` lines become items. */
export function parseBody(text: string): ParsedBody {
  const raw = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  const rows: string[] = [];
  for (const l of raw) {
    if (l.trim() === '') continue;
    rows.push(l);
  }
  if (!rows.length) return { lead: null, lines: [] };
  const lead = rows[0];
  const lines: BodyLine[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const line = rows[i];
    const m = /^(\d+[.)])\s+(.*)$/.exec(line);
    if (m) lines.push({ type: 'item', num: m[1], text: m[2] });
    else lines.push({ type: 'p', text: line });
  }
  return { lead, lines };
}

/* ------------------------------------------------------------------ */
/* Mail: diff formatting                                               */
/* ------------------------------------------------------------------ */

export type DiffLineClass = 'dh' | 'add' | 'del' | 'ctx';

export interface DiffViewLine {
  cls: DiffLineClass;
  text: string;
}

export interface DiffView {
  a: number;
  b: number;
  identical: boolean;
  bodyChanged: boolean;
  changesCount: number;
  lines: DiffViewLine[];
}

export function formatDiffValue(v: unknown): string {
  if (v === null || v === undefined) return '(none)';
  if (Array.isArray(v)) return v.length ? v.map((x) => String(x)).join(', ') : '(none)';
  if (typeof v === 'string') return v === '' ? '""' : v;
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

/** DiffResult → flat list of `.inline-diff` rows (field headers, field -/+, body line diff). */
export function buildDiffView(result: DiffResult): DiffView {
  const lines: DiffViewLine[] = [];
  const changes = Array.isArray(result.changes) ? result.changes : [];
  for (const ch of changes) {
    lines.push({ cls: 'dh', text: ch.field });
    lines.push({ cls: 'del', text: `- ${ch.field}: ${formatDiffValue(ch.from)}` });
    lines.push({ cls: 'add', text: `+ ${ch.field}: ${formatDiffValue(ch.to)}` });
  }
  const bodyDiff = Array.isArray(result.bodyDiff) ? result.bodyDiff : [];
  if (result.bodyChanged) {
    lines.push({ cls: 'dh', text: 'body' });
    for (const ln of bodyDiff) {
      const op = ln.op === '+' ? 'add' : ln.op === '-' ? 'del' : 'ctx';
      const prefix = ln.op === '+' ? '+ ' : ln.op === '-' ? '- ' : '  ';
      lines.push({ cls: op, text: prefix + ln.line });
    }
  }
  const identical = changes.length === 0 && !result.bodyChanged;
  return {
    a: result.a,
    b: result.b,
    identical,
    bodyChanged: !!result.bodyChanged,
    changesCount: changes.length,
    lines,
  };
}
