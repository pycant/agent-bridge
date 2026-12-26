/**
 * Thread aggregation for bridge replyTo chains (pure, deterministic).
 *
 * Protocol rule: a reply is a NEW conversation with `replyTo` pointing at the
 * parent. `buildThreadChain` walks up `replyTo` from a conversation to its root,
 * then collects the root + every descendant reply connected to it and sorts the
 * whole chain chronologically (by creation timestamp, then conv id), so related
 * back-and-forth shows up as one conversation thread instead of scattered cards.
 */

import type { Conversation } from '../../api/types';

export interface ThreadChain {
  convs: Conversation[];
  /** total related conversations found before any display cap */
  total: number;
}

function tsOf(c: Conversation): number {
  const raw = c.createdAt || c.versions?.[0]?.ts || c.updatedAt || '';
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

export function buildThreadChain(
  conversations: readonly Conversation[] | null | undefined,
  convId: string,
  limit = 60,
): ThreadChain {
  const all = conversations ?? [];
  const byConv = new Map<string, Conversation>();
  for (const c of all) byConv.set(c.conv, c);
  const self = byConv.get(convId) || all.find((c) => c.conv.endsWith(convId));
  if (!self) return { convs: [], total: 0 };

  // Walk parents up to the root (cycle-safe)
  let root = self;
  const seen = new Set<string>([root.conv]);
  while (root.replyTo && byConv.has(root.replyTo) && !seen.has(root.replyTo)) {
    root = byConv.get(root.replyTo)!;
    seen.add(root.conv);
  }

  // Children index by replyTo target
  const children = new Map<string, Conversation[]>();
  for (const c of all) {
    if (!c.replyTo) continue;
    const list = children.get(c.replyTo) ?? [];
    list.push(c);
    children.set(c.replyTo, list);
  }

  // BFS over descendants of root
  const members = new Map<string, Conversation>([[root.conv, root]]);
  const queue: Conversation[] = [root];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const child of children.get(cur.conv) ?? []) {
      if (members.has(child.conv)) continue;
      members.set(child.conv, child);
      queue.push(child);
    }
  }

  const sorted = Array.from(members.values()).sort((a, b) => tsOf(a) - tsOf(b) || (a.conv < b.conv ? -1 : a.conv > b.conv ? 1 : 0));
  return { convs: sorted.slice(0, Math.max(1, limit)), total: sorted.length };
}

/** Compact label for a thread card: short subject (fallback short conv id) + sender arrow. */
export function threadCardTitle(c: Conversation): string {
  const s = String(c.subject || '').trim() || c.conv.slice(-4);
  return s.length > 18 ? `${s.slice(0, 17)}…` : s;
}
