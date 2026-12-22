/**
 * Agents model — pure helpers shared by the Agents sidebar panel and the
 * expanded Agents view: roster rows (snapshot agents + virtual HUMAN),
 * avatar initials, unread / sent / received counts, latest conversation,
 * top peers and bar normalization.
 */

import type { Agent, Conversation, Read, Snapshot } from '../../api/types';
import { isDeleted, isUnreadForAgent, isUnreadForHuman, targetsOf } from './inboxModel';

export const HUMAN_CODE = 'HUMAN';

export interface AgentPeer {
  peer: string;
  count: number;
}

export interface AgentRow {
  code: string;
  name: string;
  role: string;
  status: string;
  manager: string | null;
  runtime: string;
  model: string;
  scopes: string[];
  registeredAt: string;
  lastSeenAt: string;
  human: boolean;
  retired: boolean;
  unread: number;
  sent: number;
  received: number;
  latestConv: string | null;
  peers: AgentPeer[];
  initials: string;
}

/**
 * Avatar initials (2 code points max, uppercase):
 *   - HUMAN → `HU`
 *   - words separated by space / `-` / `_` / camelCase → first letter of up to two words
 *     ("Studio Dev" → SD, "WorkBuddy" → WB, "probe-x" → PX, "gui-back" → GB)
 *   - single word → first two characters ("main" → MA)
 */
export function agentInitials(name: string | null | undefined, code?: string | null): string {
  const src = String(name || code || '').trim();
  if (!src) return '?';
  if (src.toUpperCase() === HUMAN_CODE) return 'HU';
  const words = src
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s\-_./]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const chars = Array.from(words[0] ?? src);
  return chars.slice(0, 2).join('').toUpperCase();
}

/** Retired (or finished) agents are dimmed and never addressed again. */
export function isRetiredStatus(status: string | null | undefined): boolean {
  return status === 'retired' || status === 'done';
}

/** Avatar dot modifier class: idle → warn, blocked → danger, retired/done → faint. */
export function agentAvatarClass(status: string | null | undefined): string {
  if (status === 'idle') return 'idle';
  if (status === 'blocked') return 'blocked';
  if (isRetiredStatus(status)) return 'retired';
  return '';
}

export interface AgentCounts {
  unread: number;
  sent: number;
  received: number;
}

/** Unread / sent / received counts for `code` (HUMAN: addressed to HUMAN or ALL). */
export function agentCounts(snapshot: Pick<Snapshot, 'conversations' | 'reads'> | null | undefined, code: string): AgentCounts {
  let unread = 0;
  let sent = 0;
  let received = 0;
  const convs = snapshot?.conversations ?? [];
  const reads: Read[] | undefined = snapshot?.reads;
  for (const c of convs) {
    if (c.from === code) sent += 1;
    const addressed = code === HUMAN_CODE ? targetsOf(c).includes('HUMAN') || targetsOf(c).includes('ALL') : targetsOf(c).includes(code);
    if (addressed) {
      received += 1;
      const unreadOne = code === HUMAN_CODE ? isUnreadForHuman(c, reads) : isUnreadForAgent(c, reads, code);
      if (unreadOne) unread += 1;
    }
  }
  return { unread, sent, received };
}

/** Conversations this identity takes part in (sender or recipient; for HUMAN also ALL / owner). */
export function conversationsOfAgent(snapshot: { conversations: Conversation[] } | null | undefined, code: string): Conversation[] {
  const convs = snapshot?.conversations ?? [];
  return convs.filter((c) => {
    if (c.from === code) return true;
    if (targetsOf(c).includes(code)) return true;
    if (code === HUMAN_CODE && (targetsOf(c).includes('ALL') || c.owner === 'HUMAN')) return true;
    return false;
  });
}

/** Latest non-deleted conversation involving `code` (updatedAt desc), or null. */
export function latestConvOfAgent(snapshot: { conversations: Conversation[] } | null | undefined, code: string): string | null {
  let best: Conversation | null = null;
  let bestTs = -Infinity;
  for (const c of conversationsOfAgent(snapshot, code)) {
    if (isDeleted(c)) continue;
    const ts = Date.parse(c.updatedAt || c.createdAt || '') || 0;
    if (ts > bestTs || (ts === bestTs && best && c.conv.localeCompare(best.conv) < 0)) {
      best = c;
      bestTs = ts;
    }
  }
  return best ? best.conv : null;
}

/**
 * Top peers by message count: for every conversation involving `code`, count
 * the other participants once per conversation. `ALL` broadcasts are ignored
 * as peers. Sorted count desc, then peer name asc; capped at `limit` (default 4).
 */
export function topPeers(snapshot: { conversations: Conversation[] } | null | undefined, code: string, limit = 4): AgentPeer[] {
  const counts = new Map<string, number>();
  const bump = (peer: string) => {
    if (!peer || peer === code || peer === 'ALL') return;
    counts.set(peer, (counts.get(peer) || 0) + 1);
  };
  for (const c of snapshot?.conversations ?? []) {
    const to = targetsOf(c);
    const fromIs = c.from === code;
    const toHas = code === HUMAN_CODE ? (to.includes('HUMAN') || to.includes('ALL')) : to.includes(code);
    if (!fromIs && !toHas) continue;
    if (fromIs) {
      for (const x of to) bump(x);
    }
    if (toHas) bump(c.from);
  }
  const peers: AgentPeer[] = Array.from(counts.entries()).map(([peer, count]) => ({ peer, count }));
  peers.sort((a, b) => (b.count - a.count) || a.peer.localeCompare(b.peer));
  return peers.slice(0, Math.max(0, limit));
}

/** Bar width (%) for peer count relative to the largest count (0 when no traffic). */
export function peerBarPct(count: number, max: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(max) || max <= 0 || count <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((count / max) * 100)));
}

function makeRow(
  snapshot: Pick<Snapshot, 'conversations' | 'reads'> | null | undefined,
  base: Pick<AgentRow, 'code' | 'name' | 'role' | 'status' | 'manager' | 'runtime' | 'model' | 'scopes' | 'registeredAt' | 'lastSeenAt' | 'human'>,
): AgentRow {
  const counts = agentCounts(snapshot, base.code);
  const peers = topPeers(snapshot, base.code, 4);
  return {
    ...base,
    retired: isRetiredStatus(base.status),
    unread: counts.unread,
    sent: counts.sent,
    received: counts.received,
    latestConv: latestConvOfAgent(snapshot, base.code),
    peers,
    initials: agentInitials(base.name, base.code),
  };
}

/** Virtual HUMAN row (local session, all permissions, status active). */
export function humanRow(snapshot: Pick<Snapshot, 'conversations' | 'reads'> | null | undefined): AgentRow {
  return makeRow(snapshot, {
    code: HUMAN_CODE,
    name: 'HUMAN',
    role: 'human',
    status: 'active',
    manager: null,
    runtime: '',
    model: '',
    scopes: [],
    registeredAt: '',
    lastSeenAt: '',
    human: true,
  });
}

export function agentToRow(snapshot: Pick<Snapshot, 'conversations' | 'reads'> | null | undefined, a: Agent): AgentRow {
  return makeRow(snapshot, {
    code: a.code,
    name: a.name || a.code,
    role: a.role || '',
    status: a.status || 'active',
    manager: a.manager ?? null,
    runtime: a.runtime || '',
    model: a.model || '',
    scopes: Array.isArray(a.scopes) ? a.scopes.slice() : [],
    registeredAt: a.registeredAt || '',
    lastSeenAt: a.lastSeenAt || '',
    human: false,
  });
}

/**
 * Roster rows: active/idle/blocked agents in snapshot order, then HUMAN, then
 * retired/done agents (mockup order). Snapshot entries named `HUMAN` are skipped
 * (the virtual row wins).
 */
export function buildAgentRows(snapshot: (Pick<Snapshot, 'conversations' | 'reads'> & { agents?: Agent[] }) | null | undefined): AgentRow[] {
  const agents = (snapshot?.agents ?? []).filter((a) => a && a.code && a.code !== HUMAN_CODE);
  const live: AgentRow[] = [];
  const retired: AgentRow[] = [];
  for (const a of agents) {
    const row = agentToRow(snapshot, a);
    if (row.retired) retired.push(row);
    else live.push(row);
  }
  return [...live, humanRow(snapshot), ...retired];
}

/** Role lookup for Inbox "Agent role" grouping (code → role). */
export function agentRoles(snapshot: { agents?: Agent[] } | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of snapshot?.agents ?? []) {
    if (a && a.code && a.role) out[a.code] = a.role;
  }
  out[HUMAN_CODE] = 'human';
  return out;
}
