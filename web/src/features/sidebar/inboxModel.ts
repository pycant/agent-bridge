/**
 * Inbox list model — pure helpers (filter / chips / sort / group / selection /
 * project tree / saved-view filter). No DOM, no React → unit-testable.
 *
 * Derived purely from `snapshot.conversations`, `snapshot.reads` and the
 * candidate ranking for the active perspective:
 *   - unread (HUMAN)  = addressed to HUMAN/ALL and latestVer > max read ver for HUMAN
 *   - candidates      = toDesc-only conversations listed for the viewed perspective
 *                       (never counted as unread; see core/candidates.ts)
 */

import type { Conversation, Read, SavedViewFilter, Snapshot } from '../../api/types';
import type { GroupBy, SortBy } from '../../settings/settingsStore';
import { t } from '../../i18n/i18n';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type InboxChip = 'all' | 'unread' | 'toMe' | 'sent' | 'candidates' | 'deleted';
export const INBOX_CHIPS: InboxChip[] = ['all', 'unread', 'toMe', 'sent', 'candidates', 'deleted'];

export interface InboxModelContext {
  /** "now" for time buckets (defaults to Date.now()) */
  nowMs?: number;
  reads?: Read[];
  /** agent code → role, for "Agent role" grouping */
  roles?: Record<string, string>;
  /** agent code → platform, for the platform filter / "Platform" grouping */
  platforms?: Record<string, string>;
  /** conv ids listed as candidates for the current perspective */
  candidateListed?: ReadonlySet<string>;
  /** whose Inbox is viewed (default HUMAN): unread / toMe(recipient) / sent(sender) follow this */
  perspective?: string;
}

export interface InboxFilterLike {
  project?: string;
  branch?: string;
  task?: string;
  agent?: string;
  kind?: string;
  platform?: string;
  q?: string;
  unreadOnly?: boolean;
}

export interface InboxGroup {
  key: string;
  /** '' for the ungrouped ("None") list */
  label: string;
  count: number;
  items: Conversation[];
  /** sort bucket for time/unread groups (0 = first) */
  order: number;
}

export interface ChipCounts {
  all: number;
  unread: number;
  toMe: number;
  sent: number;
  candidates: number;
  deleted: number;
}

export const ALL_KINDS_FALLBACK = ['info', 'question', 'report', 'task', 'decision_request', 'ack'];

const KIND_DOT: Record<string, string> = {
  info: 'k-info',
  question: 'k-question',
  report: 'k-report',
  task: 'k-task',
  decision_request: 'k-decision',
  ack: 'k-ack',
};

/** `kdot` colour class for a conversation kind (base.css `.k-*`). */
export function kindDotClass(kind: string | null | undefined): string {
  return KIND_DOT[String(kind ?? '')] ?? 'k-info';
}

/* ------------------------------------------------------------------ */
/* Read / unread helpers                                               */
/* ------------------------------------------------------------------ */

export function maxReadVer(reads: readonly Read[] | undefined, conv: string, agent: string): number {
  let max = -1;
  for (const r of reads ?? []) {
    if (r.conv !== conv || r.agent !== agent) continue;
    const v = Number(r.ver);
    if (Number.isFinite(v) && v > max) max = v;
  }
  return max;
}

export function isDeleted(conv: Conversation): boolean {
  return conv.status === 'deleted';
}

export function targetsOf(conv: Conversation): string[] {
  return Array.isArray(conv.to) ? conv.to : [];
}

/** Addressed to HUMAN or ALL (drives HUMAN unread). */
export function isAddressedToHuman(conv: Conversation): boolean {
  const to = targetsOf(conv);
  return to.includes('HUMAN') || to.includes('ALL');
}

/** Directly "to me" (HUMAN explicitly listed). */
export function isToMe(conv: Conversation): boolean {
  return targetsOf(conv).includes('HUMAN');
}

export function isSentByHuman(conv: Conversation): boolean {
  return conv.from === 'HUMAN';
}

/** `from → to` (or `(toDesc)`) label used by rows / tables. */
export function routeLabel(conv: Conversation): string {
  const to = targetsOf(conv);
  const toLabel = to.length ? to.join(', ') : (conv.toDesc ? `(${conv.toDesc})` : '—');
  return `${conv.from || '—'} → ${toLabel}`;
}

/** Addressed to `code` (HUMAN also matches ALL broadcasts). */
export function isAddressedToAgent(conv: Conversation, code: string): boolean {
  const to = targetsOf(conv);
  if (code === 'HUMAN') return to.includes('HUMAN') || to.includes('ALL');
  return to.includes(code);
}

/** Unread for HUMAN: addressed to HUMAN/ALL and latestVer newer than the last HUMAN read receipt. */
export function isUnreadForHuman(conv: Conversation, reads?: readonly Read[]): boolean {
  if (isDeleted(conv)) return false;
  if (!isAddressedToHuman(conv)) return false;
  return Number(conv.latestVer) > maxReadVer(reads, conv.conv, 'HUMAN');
}

/** Unread for an agent: addressed to it and latestVer newer than its last read receipt. */
export function isUnreadForAgent(conv: Conversation, reads: readonly Read[] | undefined, code: string): boolean {
  if (isDeleted(conv)) return false;
  if (!isAddressedToAgent(conv, code)) return false;
  return Number(conv.latestVer) > maxReadVer(reads, conv.conv, code);
}

export function perspectiveCode(ctx: InboxModelContext = {}): string {
  const p = String(ctx.perspective || '').trim();
  return p || 'HUMAN';
}

/** Unread for the viewed perspective identity (HUMAN or a specific agent code). */
export function unreadForPerspective(conv: Conversation, ctx: InboxModelContext = {}): boolean {
  const p = perspectiveCode(ctx);
  if (p === 'HUMAN') return isUnreadForHuman(conv, ctx.reads);
  return isUnreadForAgent(conv, ctx.reads, p);
}

/** "Recipient side": addressed to the viewed perspective identity. */
export function isToPerspective(conv: Conversation, ctx: InboxModelContext = {}): boolean {
  const p = perspectiveCode(ctx);
  if (p === 'HUMAN') return isToMe(conv);
  return isAddressedToAgent(conv, p);
}

/** "Sender side": sent by the viewed perspective identity. */
export function isSentByPerspective(conv: Conversation, ctx: InboxModelContext = {}): boolean {
  const p = perspectiveCode(ctx);
  if (p === 'HUMAN') return isSentByHuman(conv);
  return conv.from === p;
}

/** toDesc-only conversation (no named recipients, non-empty target description). */
export function isCandidateConv(conv: Conversation): boolean {
  return targetsOf(conv).length === 0 && typeof conv.toDesc === 'string' && conv.toDesc.trim() !== '';
}

/* ------------------------------------------------------------------ */
/* Agent / text / filter matching                                      */
/* ------------------------------------------------------------------ */

/** Agent filter: HUMAN → addressed to HUMAN/ALL; others → sender, recipient or toDesc mentions the code. */
export function matchesAgent(conv: Conversation, code: string): boolean {
  if (!code) return true;
  if (code === 'HUMAN') return isAddressedToHuman(conv);
  if (conv.from === code) return true;
  if (targetsOf(conv).includes(code)) return true;
  const desc = conv.toDesc ?? '';
  return desc !== '' && desc.includes(code);
}

export function textMatches(conv: Conversation, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    conv.subject,
    conv.from,
    targetsOf(conv).join(' '),
    conv.toDesc ?? '',
    conv.conv,
    conv.project,
    conv.branch,
    conv.task,
    conv.kind,
    conv.owner,
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(needle);
}

/** Platforms of the agents involved (sender + recipients; HUMAN/ALL ignored), sorted unique. */
export function convPlatforms(conv: Conversation, ctx: InboxModelContext = {}): string[] {
  const set = new Set<string>();
  const map = ctx.platforms ?? {};
  const add = (code: string | null | undefined) => {
    if (!code || code === 'HUMAN' || code === 'ALL') return;
    const p = String(map[code] ?? '').trim().toLowerCase();
    if (p) set.add(p);
  };
  add(conv.from);
  for (const x of targetsOf(conv)) add(x);
  return Array.from(set).sort();
}

export function convPlatformKey(conv: Conversation, ctx: InboxModelContext = {}): string {
  return convPlatforms(conv, ctx).join('+');
}

/** Project / branch / task / agent / kind / platform / q / unreadOnly — independent of the chip. */
export function matchesInboxFilter(conv: Conversation, filter: InboxFilterLike, ctx: InboxModelContext = {}): boolean {
  if (filter.project && (conv.project || '-') !== filter.project) return false;
  if (filter.branch && (conv.branch || '-') !== filter.branch) return false;
  if (filter.task && (conv.task || '-') !== filter.task) return false;
  if (filter.kind && conv.kind !== filter.kind) return false;
  if (filter.platform && !convPlatforms(conv, ctx).includes(filter.platform.trim().toLowerCase())) return false;
  if (filter.agent && !matchesAgent(conv, filter.agent)) return false;
  if (filter.unreadOnly && !unreadForPerspective(conv, ctx)) return false;
  if (filter.q && !textMatches(conv, filter.q)) return false;
  return true;
}

/** Quick chip predicate (before the secondary filters). */
export function matchesChip(conv: Conversation, chip: InboxChip, ctx: InboxModelContext = {}): boolean {
  const deleted = isDeleted(conv);
  switch (chip) {
    case 'deleted':
      return deleted;
    case 'candidates':
      return !deleted && Boolean(ctx.candidateListed?.has(conv.conv));
    case 'unread':
      return !deleted && unreadForPerspective(conv, ctx);
    case 'toMe':
      return !deleted && isToPerspective(conv, ctx);
    case 'sent':
      return !deleted && isSentByPerspective(conv, ctx);
    case 'all':
    default:
      return !deleted;
  }
}

/** Filtered conversations for a chip + secondary filters (unsorted; caller sorts/groups). */
export function filterConversations(
  snapshot: Pick<Snapshot, 'conversations'> | null | undefined,
  chip: InboxChip,
  filter: InboxFilterLike = {},
  ctx: InboxModelContext = {},
): Conversation[] {
  const convs = snapshot?.conversations ?? [];
  return convs.filter((c) => matchesChip(c, chip, ctx) && matchesInboxFilter(c, filter, ctx));
}

export function chipCounts(snapshot: Pick<Snapshot, 'conversations'> | null | undefined, ctx: InboxModelContext = {}): ChipCounts {
  const convs = snapshot?.conversations ?? [];
  const listed = ctx.candidateListed;
  const out: ChipCounts = { all: 0, unread: 0, toMe: 0, sent: 0, candidates: listed ? listed.size : 0, deleted: 0 };
  for (const c of convs) {
    if (isDeleted(c)) { out.deleted += 1; continue; }
    out.all += 1;
    if (unreadForPerspective(c, ctx)) out.unread += 1;
    if (isToPerspective(c, ctx)) out.toMe += 1;
    if (isSentByPerspective(c, ctx)) out.sent += 1;
  }
  // A listed candidate id may be stale (acked/deleted since the fetch) — count only live, listed ones.
  if (listed && listed.size) {
    let n = 0;
    for (const c of convs) if (!isDeleted(c) && listed.has(c.conv)) n += 1;
    out.candidates = n;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Saved-view filters (`custom:<id>`)                                  */
/* ------------------------------------------------------------------ */

/** Apply a `SavedViewFilter` (labels: `status` defaults to `open`). */
export function matchesSavedViewFilter(conv: Conversation, filter: SavedViewFilter, ctx: InboxModelContext = {}): boolean {
  const status = filter.status ?? 'open';
  if (status === 'open' && isDeleted(conv)) return false;
  if (status === 'deleted' && !isDeleted(conv)) return false;
  if (filter.project && conv.project !== filter.project) return false;
  if (filter.branch && conv.branch !== filter.branch) return false;
  if (filter.task && conv.task !== filter.task) return false;
  if (filter.agent && !matchesAgent(conv, filter.agent)) return false;
  if (Array.isArray(filter.kinds) && filter.kinds.length > 0 && !filter.kinds.includes(conv.kind)) return false;
  if (filter.unreadOnly && !unreadForPerspective(conv, ctx)) return false;
  if (filter.text && !textMatches(conv, filter.text)) return false;
  return true;
}

export function filterBySavedView(
  snapshot: Pick<Snapshot, 'conversations'> | null | undefined,
  filter: SavedViewFilter,
  ctx: InboxModelContext = {},
): Conversation[] {
  return (snapshot?.conversations ?? []).filter((c) => matchesSavedViewFilter(c, filter, ctx));
}

/* ------------------------------------------------------------------ */
/* Sorting                                                             */
/* ------------------------------------------------------------------ */

function tsOf(conv: Conversation): number {
  return Date.parse(conv.updatedAt || conv.createdAt || '') || 0;
}

/** Total characters across all versions (list sort "Chars"). */
export function convChars(conv: Conversation): number {
  let n = 0;
  for (const v of conv.versions ?? []) n += Number(v.chars) || 0;
  return n;
}

/** Participants of a conversation (sender + recipients, 'ALL' excluded). */
export function participantsOf(conv: Conversation): string[] {
  const out: string[] = [];
  const push = (x: string) => { if (x && x !== 'ALL' && !out.includes(x)) out.push(x); };
  push(conv.from);
  for (const x of targetsOf(conv)) push(x);
  return out;
}

/** Unordered participant pair key (e.g. `main ⇄ studio-dev`), or the toDesc for candidates. */
export function pairKeyOf(conv: Conversation): string {
  const people = participantsOf(conv).slice().sort((a, b) => a.localeCompare(b));
  if (people.length >= 2) return `${people[0]} ⇄ ${people[1]}`;
  if (people.length === 1) return people[0];
  return (conv.toDesc ?? '').trim() || '—';
}

/** Conversation count per unordered participant pair ("pair volume"). */
export function pairVolumes(convs: readonly Conversation[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of convs) {
    const pair = pairKeyOf(c);
    if (pair === '—') continue;
    m.set(pair, (m.get(pair) || 0) + 1);
  }
  return m;
}

function bySubject(a: Conversation, b: Conversation): number {
  return a.subject.localeCompare(b.subject, undefined, { sensitivity: 'base' }) || a.conv.localeCompare(b.conv);
}

/**
 * Sort conversations (returns a new array).
 * - newest: unread (HUMAN) first, then updatedAt desc (spec: "Newest, unread first")
 * - oldest: updatedAt asc
 * - subject: A→Z
 * - version: latestVer desc, then newest
 * - chars: total version chars desc, then newest
 * - pair: pair volume desc, then newest
 */
export function sortConversations(convs: readonly Conversation[], sortBy: SortBy, ctx: InboxModelContext = {}): Conversation[] {
  const list = convs.slice();
  const newest = (a: Conversation, b: Conversation) => (tsOf(b) - tsOf(a)) || a.conv.localeCompare(b.conv);
  if (sortBy === 'oldest') {
    list.sort((a, b) => (tsOf(a) - tsOf(b)) || a.conv.localeCompare(b.conv));
  } else if (sortBy === 'subject') {
    list.sort(bySubject);
  } else if (sortBy === 'version') {
    list.sort((a, b) => (Number(b.latestVer) - Number(a.latestVer)) || newest(a, b));
  } else if (sortBy === 'chars') {
    list.sort((a, b) => (convChars(b) - convChars(a)) || newest(a, b));
  } else if (sortBy === 'pair') {
    const vol = pairVolumes(convs);
    list.sort((a, b) => ((vol.get(pairKeyOf(b)) || 0) - (vol.get(pairKeyOf(a)) || 0)) || newest(a, b));
  } else {
    // newest (default): unread first, then newest
    list.sort((a, b) => {
      const ua = isUnreadForHuman(a, ctx.reads) ? 0 : 1;
      const ub = isUnreadForHuman(b, ctx.reads) ? 0 : 1;
      return (ua - ub) || newest(a, b);
    });
  }
  return list;
}

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

const DAY_MS = 86400000;

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export type TimeBucket = 'today' | 'yesterday' | 'thisWeek' | 'earlier';

/** Local-time bucket: today / yesterday / this week (last 7 days incl. today) / earlier. */
export function timeBucket(conv: Conversation, nowMs: number = Date.now()): TimeBucket {
  const ts = tsOf(conv);
  if (!ts) return 'earlier';
  const today = startOfLocalDay(nowMs);
  if (ts >= today) return 'today';
  if (ts >= today - DAY_MS) return 'yesterday';
  if (ts >= today - 6 * DAY_MS) return 'thisWeek';
  return 'earlier';
}

function makeGroup(key: string, label: string, items: Conversation[], order: number): InboxGroup {
  return { key, label, count: items.length, items, order };
}

function countDescThenLabel(a: InboxGroup, b: InboxGroup): number {
  return (b.count - a.count) || a.label.localeCompare(b.label);
}

/**
 * Group conversations (already filtered + sorted). Group order follows the
 * sort order inside each group; empty groups are omitted.
 */
export function groupConversations(
  convs: readonly Conversation[],
  groupBy: GroupBy,
  ctx: InboxModelContext = {},
): InboxGroup[] {
  if (convs.length === 0) return [];
  if (groupBy === 'none') return [makeGroup('all', '', convs.slice(), 0)];

  if (groupBy === 'time') {
    const nowMs = ctx.nowMs ?? Date.now();
    const buckets: { key: TimeBucket; label: string; order: number }[] = [
      { key: 'today', label: t('inbox.time.today'), order: 0 },
      { key: 'yesterday', label: t('inbox.time.yesterday'), order: 1 },
      { key: 'thisWeek', label: t('inbox.time.thisWeek'), order: 2 },
      { key: 'earlier', label: t('inbox.time.earlier'), order: 3 },
    ];
    const map = new Map<TimeBucket, Conversation[]>();
    for (const c of convs) {
      const b = timeBucket(c, nowMs);
      const arr = map.get(b);
      if (arr) arr.push(c);
      else map.set(b, [c]);
    }
    const out: InboxGroup[] = [];
    for (const b of buckets) {
      const items = map.get(b.key);
      if (items && items.length) out.push(makeGroup(b.key, b.label, items, b.order));
    }
    return out;
  }

  if (groupBy === 'unread') {
    const unread = convs.filter((c) => isUnreadForHuman(c, ctx.reads));
    const read = convs.filter((c) => !isUnreadForHuman(c, ctx.reads));
    const out: InboxGroup[] = [];
    if (unread.length) out.push(makeGroup('unread', t('inbox.chip.unread'), unread, 0));
    if (read.length) out.push(makeGroup('read', t('inbox.unreadGroup.read'), read, 1));
    return out;
  }

  // keyed groupings
  const keyOf = (c: Conversation): string => {
    switch (groupBy) {
      case 'project': return c.project || '-';
      case 'role': return (ctx.roles?.[c.from] ?? '').trim() || '—';
      case 'agent': return c.from || '—';
      case 'pair': return pairKeyOf(c);
      case 'kind': return c.kind || '—';
      case 'platform': return convPlatformKey(c, ctx) || t('inbox.platform.none');
      default: return 'all';
    }
  };
  const map = new Map<string, Conversation[]>();
  for (const c of convs) {
    const k = keyOf(c);
    const arr = map.get(k);
    if (arr) arr.push(c);
    else map.set(k, [c]);
  }
  const groups: InboxGroup[] = [];
  for (const [k, items] of map) groups.push(makeGroup(`${groupBy}:${k}`, k, items, 0));
  groups.sort(countDescThenLabel);
  groups.forEach((g, i) => { g.order = i; });
  return groups;
}

/* ------------------------------------------------------------------ */
/* Selection helpers                                                   */
/* ------------------------------------------------------------------ */

export type SelectionState = 'all' | 'some' | 'none';

export function selectionState(ids: readonly string[], selected: ReadonlySet<string>): SelectionState {
  if (ids.length === 0) return 'none';
  let hit = 0;
  for (const id of ids) if (selected.has(id)) hit += 1;
  if (hit === 0) return 'none';
  return hit === ids.length ? 'all' : 'some';
}

export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Invert the selection across the visible ids (hidden ids are dropped). */
export function invertSelection(ids: readonly string[], selected: ReadonlySet<string>): Set<string> {
  const next = new Set<string>();
  for (const id of ids) if (!selected.has(id)) next.add(id);
  return next;
}

export function selectAllIds(ids: readonly string[]): Set<string> {
  return new Set(ids);
}

/** Add every id not yet selected (used by "Select all in group"). */
export function addIds(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  for (const id of ids) next.add(id);
  return next;
}

/** Keep only ids that are still visible (selection reset on filter change). */
export function retainVisible(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const visible = new Set(ids);
  const next = new Set<string>();
  for (const id of selected) if (visible.has(id)) next.add(id);
  return next;
}

/** Select-all header semantics: all selected → clear; otherwise select every visible id. */
export function toggleAll(ids: readonly string[], selected: ReadonlySet<string>): Set<string> {
  return selectionState(ids, selected) === 'all' ? new Set<string>() : new Set(ids);
}

/* ------------------------------------------------------------------ */
/* Project tree (Projects panel + expanded Projects view)              */
/* ------------------------------------------------------------------ */

export interface ProjectTaskNode {
  task: string;
  count: number;
}

export interface ProjectBranchNode {
  branch: string;
  count: number;
  tasks: ProjectTaskNode[];
}

export interface ProjectNode {
  project: string;
  count: number;
  branches: ProjectBranchNode[];
}

export interface ProjectScope {
  project?: string;
  branch?: string;
  task?: string;
}

export const ALL_SCOPE: ProjectScope = {};

function byCountThenName<T extends { count: number }>(name: (n: T) => string) {
  return (a: T, b: T) => (b.count - a.count) || name(a).localeCompare(name(b));
}

/**
 * Build the project → branch → task tree from conversations.
 * Empty project / branch / task become `-`; only existing combinations are
 * listed; siblings sort by count desc then name; counts aggregate children.
 */
export function buildProjectTree(convs: readonly Conversation[]): ProjectNode[] {
  const projects = new Map<string, Map<string, Map<string, number>>>();
  for (const c of convs) {
    const p = c.project || '-';
    const b = c.branch || '-';
    const tk = c.task || '-';
    let branches = projects.get(p);
    if (!branches) { branches = new Map(); projects.set(p, branches); }
    let tasks = branches.get(b);
    if (!tasks) { tasks = new Map(); branches.set(b, tasks); }
    tasks.set(tk, (tasks.get(tk) || 0) + 1);
  }
  const out: ProjectNode[] = [];
  for (const [project, branchesMap] of projects) {
    const branches: ProjectBranchNode[] = [];
    let projectCount = 0;
    for (const [branch, tasksMap] of branchesMap) {
      const tasks: ProjectTaskNode[] = [];
      let branchCount = 0;
      for (const [task, count] of tasksMap) {
        tasks.push({ task, count });
        branchCount += count;
      }
      tasks.sort(byCountThenName((n) => n.task));
      branches.push({ branch, count: branchCount, tasks });
      projectCount += branchCount;
    }
    branches.sort(byCountThenName((n) => n.branch));
    out.push({ project, count: projectCount, branches });
  }
  out.sort(byCountThenName((n) => n.project));
  return out;
}

/** Serialize a scope as `all` | `project` | `project|branch` | `project|branch|task` (also used for `data-scope`). */
export function scopeKey(scope: ProjectScope): string {
  if (!scope.project) return 'all';
  const parts = [scope.project];
  if (scope.branch) parts.push(scope.branch);
  if (scope.branch && scope.task) parts.push(scope.task);
  return parts.join('|');
}

export function scopeFromKey(key: string): ProjectScope {
  if (!key || key === 'all') return {};
  const parts = key.split('|');
  const scope: ProjectScope = { project: parts[0] };
  if (parts[1]) scope.branch = parts[1];
  if (parts[1] && parts[2]) scope.task = parts[2];
  return scope;
}

/** Scope label: "All projects" or `project / branch / task`. */
export function scopeLabel(scope: ProjectScope): string {
  if (!scope.project) return t('projects.all');
  const parts = [scope.project];
  if (scope.branch) parts.push(scope.branch);
  if (scope.branch && scope.task) parts.push(scope.task);
  return parts.join(' / ');
}

export function matchesProjectScope(conv: Conversation, scope: ProjectScope): boolean {
  if (scope.project && (conv.project || '-') !== scope.project) return false;
  if (scope.branch && (conv.branch || '-') !== scope.branch) return false;
  if (scope.task && (conv.task || '-') !== scope.task) return false;
  return true;
}

export function scopeConversations(convs: readonly Conversation[], scope: ProjectScope): Conversation[] {
  return convs.filter((c) => matchesProjectScope(c, scope));
}

export interface ProjectScopeStats {
  conversations: number;
  unread: number;
  agents: number;
  kinds: { kind: string; count: number }[];
  rows: Conversation[];
}

export interface ProjectScopeStatsOptions extends InboxModelContext {
  /** 'activity' (updatedAt desc, default) | 'subject' (A→Z) */
  sort?: 'activity' | 'subject';
}

/** KPI + kind summary + table rows for a scope (expanded Projects view). */
export function projectScopeStats(
  convs: readonly Conversation[],
  scope: ProjectScope,
  opts: ProjectScopeStatsOptions = {},
): ProjectScopeStats {
  const scoped = scopeConversations(convs, scope);
  const rows = scoped.slice();
  if (opts.sort === 'subject') {
    rows.sort(bySubject);
  } else {
    rows.sort((a, b) => (tsOf(b) - tsOf(a)) || a.conv.localeCompare(b.conv));
  }
  let unread = 0;
  const people = new Set<string>();
  const kinds = new Map<string, number>();
  for (const c of scoped) {
    if (isUnreadForHuman(c, opts.reads)) unread += 1;
    people.add(c.from);
    for (const x of targetsOf(c)) people.add(x);
    if (targetsOf(c).length === 0 && c.toDesc) people.add(c.toDesc);
    kinds.set(c.kind, (kinds.get(c.kind) || 0) + 1);
  }
  const kindRows = Array.from(kinds.entries()).map(([kind, count]) => ({ kind, count }));
  kindRows.sort(byCountThenName((k) => k.kind));
  return { conversations: scoped.length, unread, agents: people.size, kinds: kindRows, rows };
}
