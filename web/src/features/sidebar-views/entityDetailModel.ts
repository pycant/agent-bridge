/**
 * Pure models for the `agent:<code>` and `project:<scope>` detail tabs.
 * No React, no DOM — deterministic and unit-testable.
 */

import type { Conversation } from '../../api/types';
import { matchesProjectScope, type ProjectScope } from '../sidebar/inboxModel';

export interface PartnerStat {
  code: string;
  sentTo: number;
  receivedFrom: number;
  total: number;
}

export interface ProjectShare {
  project: string;
  count: number;
}

export interface AgentRelationSummary {
  convs: Conversation[];
  sent: number;
  received: number;
  total: number;
  partners: PartnerStat[];
  projects: ProjectShare[];
}

function convTs(c: Conversation): number {
  const u = Date.parse(c.updatedAt ?? '');
  if (Number.isFinite(u)) return u;
  const cr = Date.parse(c.createdAt ?? '');
  return Number.isFinite(cr) ? cr : 0;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Involvement rule consistent with the rest of the GUI (HUMAN also includes ALL). */
export function involvesAgentCode(c: Conversation, code: string): boolean {
  const to = c.to ?? [];
  if (code === 'HUMAN') return c.from === 'HUMAN' || to.includes('HUMAN') || to.includes('ALL');
  return c.from === code || to.includes(code);
}

/** Sender / recipient / top partners / project distribution for one agent. */
export function agentRelationSummary(
  conversations: readonly Conversation[] | null | undefined,
  code: string,
): AgentRelationSummary {
  const convs = (conversations ?? []).filter((c) => c.status !== 'deleted' && involvesAgentCode(c, code));
  const sorted = convs.slice().sort((a, b) => convTs(b) - convTs(a) || cmpStr(a.conv, b.conv));
  const partnerMap = new Map<string, PartnerStat>();
  const projMap = new Map<string, number>();
  let sent = 0;
  let received = 0;

  for (const c of convs) {
    if (c.from === code) sent += 1;
    const isRecipient = code === 'HUMAN'
      ? c.to.includes('HUMAN') || c.to.includes('ALL')
      : c.to.includes(code);
    if (isRecipient) received += 1;
    if (c.project) projMap.set(c.project, (projMap.get(c.project) ?? 0) + 1);

    const touch = (other: string, dir: 'out' | 'in') => {
      if (!other || other === code || other === 'ALL') return;
      const cur = partnerMap.get(other) ?? { code: other, sentTo: 0, receivedFrom: 0, total: 0 };
      if (dir === 'out') cur.sentTo += 1;
      else cur.receivedFrom += 1;
      cur.total = cur.sentTo + cur.receivedFrom;
      partnerMap.set(other, cur);
    };
    if (c.from === code) {
      for (const r of c.to) if (r !== 'ALL') touch(r, 'out');
    } else {
      touch(c.from, 'in');
    }
  }

  const partners = Array.from(partnerMap.values()).sort((a, b) => b.total - a.total || cmpStr(a.code, b.code));
  const projects = Array.from(projMap.entries())
    .map(([project, count]) => ({ project, count }))
    .sort((a, b) => b.count - a.count || cmpStr(a.project, b.project));

  return { convs: sorted, sent, received, total: convs.length, partners, projects };
}

export interface ParticipantStat {
  code: string;
  count: number;
}

/** Top active senders/recipients inside a project scope (for member jump chips). */
export function projectParticipantStats(
  conversations: readonly Conversation[] | null | undefined,
  scope: ProjectScope,
): ParticipantStat[] {
  const counts = new Map<string, number>();
  for (const c of conversations ?? []) {
    if (c.status === 'deleted' || !matchesProjectScope(c, scope)) continue;
    const add = (id: string) => {
      if (id && id !== 'ALL') counts.set(id, (counts.get(id) ?? 0) + 1);
    };
    add(c.from);
    for (const r of c.to ?? []) add(r);
  }
  return Array.from(counts.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || cmpStr(a.code, b.code));
}

/** Tab key for a project scope (`project:<encoded scopeKey>`). */
export function projectViewKey(scope: ProjectScope): string {
  const parts = [scope.project ?? ''];
  if (scope.branch) parts.push(scope.branch);
  if (scope.branch && scope.task) parts.push(scope.task);
  return `project:${encodeURIComponent(parts.join('|'))}`;
}

export function projectScopeFromViewKey(viewKey: string): ProjectScope {
  const raw = String(viewKey ?? '').startsWith('project:') ? viewKey.slice(8) : viewKey;
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch { /* keep raw */ }
  if (!decoded || decoded === 'all') return {};
  const parts = decoded.split('|');
  const scope: ProjectScope = { project: parts[0] };
  if (parts[1]) scope.branch = parts[1];
  if (parts[1] && parts[2]) scope.task = parts[2];
  return scope;
}

export function agentCodeFromViewKey(viewKey: string): string {
  const raw = String(viewKey ?? '').startsWith('agent:') ? viewKey.slice(6) : viewKey;
  try { return decodeURIComponent(raw).trim(); } catch { return raw.trim(); }
}

export function agentViewKey(code: string): string {
  return `agent:${encodeURIComponent(code)}`;
}
