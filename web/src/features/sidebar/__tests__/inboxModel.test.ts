import { beforeEach, describe, expect, it } from 'vitest';
import type { Conversation, Read, SavedViewFilter, Snapshot } from '../../../api/types';
import { DEFAULT_PROFILE } from '../../../core/candidates';
import {
  INBOX_CHIPS,
  addIds,
  buildProjectTree,
  chipCounts,
  filterBySavedView,
  filterConversations,
  groupConversations,
  invertSelection,
  isCandidateConv,
  isUnreadForHuman,
  kindDotClass,
  matchesAgent,
  matchesInboxFilter,
  matchesSavedViewFilter,
  participantsOf,
  pairKeyOf,
  pairVolumes,
  projectScopeStats,
  retainVisible,
  routeLabel,
  scopeConversations,
  scopeFromKey,
  scopeKey,
  scopeLabel,
  selectAllIds,
  selectionState,
  sortConversations,
  timeBucket,
  toggleAll,
  toggleId,
  type InboxModelContext,
} from '../inboxModel';
import {
  INBOX_LIST_ATTR,
  SEARCH_EVENT,
  applySearchEvent,
  clearFilters,
  clearProjectFilter,
  getFilter,
  hasActiveFilters,
  installSearchBridge,
  resetFilterStore,
  setAgentFilter,
  setFilter,
  setKindFilter,
  setProjectFilter,
  setQuery,
  setUnreadOnly,
  subscribeFilter,
  uninstallSearchBridgeForTests,
} from '../filterStore';

const TS = '2026-12-22T08:00:00.000Z';

function conv(over: Partial<Conversation> & { conv: string }): Conversation {
  const base: Conversation = {
    conv: over.conv,
    owner: 'main',
    project: 'studio',
    branch: 'gui/user-view',
    task: 'v0',
    subject: 'subject',
    from: 'main',
    to: ['workbuddy'],
    toDesc: null,
    replyTo: null,
    kind: 'report',
    priority: 'normal',
    status: 'open',
    latestVer: 1,
    createdAt: TS,
    updatedAt: TS,
    readBy: [],
    acl: { owner: 'main', manager: null, revise: [], delete: [] },
    versions: [{ ver: 1, ts: TS, type: 'create', actor: { name: 'main', kind: 'agent' }, chars: 100, subject: null, deleted: false }],
  };
  return { ...base, ...over };
}

function reads(list: [string, number, string, string?][]): Read[] {
  return list.map(([c, ver, agent, ts]) => ({ conv: c, ver, agent, ts: ts ?? TS }));
}

function snap(convs: Conversation[], rds: Read[] = []): Pick<Snapshot, 'conversations' | 'reads'> {
  return { conversations: convs, reads: rds };
}

/* ------------------------------------------------------------------ */

describe('unread / candidate / address semantics', () => {
  it('unread = addressed to HUMAN/ALL and latestVer newer than the last HUMAN read', () => {
    const toHuman = conv({ conv: 'c1', to: ['HUMAN'], latestVer: 2 });
    expect(isUnreadForHuman(toHuman, [])).toBe(true);
    expect(isUnreadForHuman(toHuman, reads([['c1', 1, 'HUMAN']]))).toBe(true);
    expect(isUnreadForHuman(toHuman, reads([['c1', 2, 'HUMAN']]))).toBe(false);
    // another agent's read does not mark HUMAN's copy read
    expect(isUnreadForHuman(toHuman, reads([['c1', 2, 'studio-dev']]))).toBe(true);
    // ALL broadcast counts as addressed to HUMAN
    expect(isUnreadForHuman(conv({ conv: 'c2', to: ['ALL'] }), [])).toBe(true);
    // addressed to another agent only
    expect(isUnreadForHuman(conv({ conv: 'c3', to: ['studio-dev'] }), [])).toBe(false);
    // toDesc-only candidates are never unread
    expect(isUnreadForHuman(conv({ conv: 'c4', to: [], toDesc: 'whoever does UI' }), [])).toBe(false);
    // deleted conversations are never unread
    expect(isUnreadForHuman(conv({ conv: 'c5', to: ['HUMAN'], status: 'deleted' }), [])).toBe(false);
  });

  it('isCandidateConv requires toDesc-only', () => {
    expect(isCandidateConv(conv({ conv: 'a', to: [], toDesc: 'ui person' }))).toBe(true);
    expect(isCandidateConv(conv({ conv: 'b', to: ['HUMAN'], toDesc: 'ui person' }))).toBe(false);
    expect(isCandidateConv(conv({ conv: 'c', to: [], toDesc: '  ' }))).toBe(false);
  });

  it('agent filter: HUMAN → addressed to HUMAN/ALL; others → from / to / toDesc', () => {
    const a = conv({ conv: 'a', from: 'studio-dev', to: ['workbuddy'] });
    expect(matchesAgent(a, 'studio-dev')).toBe(true);
    expect(matchesAgent(a, 'workbuddy')).toBe(true);
    expect(matchesAgent(a, 'main')).toBe(false);
    expect(matchesAgent(a, 'HUMAN')).toBe(false);
    expect(matchesAgent(conv({ conv: 'b', to: ['ALL'] }), 'HUMAN')).toBe(true);
    expect(matchesAgent(conv({ conv: 'c', to: [], toDesc: 'ask studio-dev' }), 'studio-dev')).toBe(true);
  });

  it('kindDotClass maps kinds to base.css colour classes', () => {
    expect(kindDotClass('report')).toBe('k-report');
    expect(kindDotClass('question')).toBe('k-question');
    expect(kindDotClass('task')).toBe('k-task');
    expect(kindDotClass('decision_request')).toBe('k-decision');
    expect(kindDotClass('ack')).toBe('k-ack');
    expect(kindDotClass('info')).toBe('k-info');
    expect(kindDotClass('weird')).toBe('k-info');
  });

  it('routeLabel renders from → recipients or (toDesc)', () => {
    expect(routeLabel(conv({ conv: 'a', from: 'main', to: ['studio-dev', 'HUMAN'] }))).toBe('main → studio-dev, HUMAN');
    expect(routeLabel(conv({ conv: 'b', from: 'main', to: [], toDesc: 'ui person' }))).toBe('main → (ui person)');
    expect(routeLabel(conv({ conv: 'c', from: 'main', to: [] }))).toBe('main → —');
  });
});

describe('chips + filters', () => {
  const convs = [
    conv({ conv: 'open-to-human', to: ['HUMAN'], latestVer: 2, subject: 'alpha bug' }),
    conv({ conv: 'open-to-all', to: ['ALL'], subject: 'broadcast' }),
    conv({ conv: 'sent', from: 'HUMAN', to: ['studio-dev'], subject: 'from me' }),
    conv({ conv: 'other', from: 'studio-review', to: ['workbuddy'], subject: 'other traffic', kind: 'task' }),
    conv({ conv: 'cand', from: 'main', to: [], toDesc: 'whoever does UI', subject: 'candidate ask', project: 'agent-bridge', branch: 'main', task: 'audit-doc' }),
    conv({ conv: 'dead', to: ['HUMAN'], status: 'deleted', subject: 'tombstone' }),
  ];
  const rds = reads([['open-to-human', 1, 'HUMAN']]);
  const ctx: InboxModelContext = { reads: rds, roles: { main: 'lead', 'studio-dev': 'builder' }, candidateListed: new Set(['cand']) };

  it('exposes six chips', () => {
    expect(INBOX_CHIPS).toEqual(['all', 'unread', 'toMe', 'sent', 'candidates', 'deleted']);
  });

  it('chipCounts counts each chip from snapshot + reads + listed candidates', () => {
    expect(chipCounts(snap(convs, rds), ctx)).toEqual({
      all: 5,
      unread: 2, // open-to-human (v2 > read v1) + open-to-all
      toMe: 1, // open-to-human explicitly lists HUMAN
      sent: 1,
      candidates: 1,
      deleted: 1,
    });
  });

  it('candidate chip only counts live listed candidate ids', () => {
    const c = chipCounts(snap(convs, rds), { ...ctx, candidateListed: new Set(['cand', 'dead', 'missing']) });
    expect(c.candidates).toBe(1);
  });

  it('every chip filters as expected', () => {
    const s = snap(convs, rds);
    expect(filterConversations(s, 'all', {}, ctx).map((c) => c.conv)).toEqual([
      'open-to-human', 'open-to-all', 'sent', 'other', 'cand',
    ]);
    expect(filterConversations(s, 'unread', {}, ctx).map((c) => c.conv)).toEqual(['open-to-human', 'open-to-all']);
    expect(filterConversations(s, 'toMe', {}, ctx).map((c) => c.conv)).toEqual(['open-to-human']);
    expect(filterConversations(s, 'sent', {}, ctx).map((c) => c.conv)).toEqual(['sent']);
    expect(filterConversations(s, 'candidates', {}, ctx).map((c) => c.conv)).toEqual(['cand']);
    expect(filterConversations(s, 'deleted', {}, ctx).map((c) => c.conv)).toEqual(['dead']);
  });

  it('secondary filters intersect with the active chip', () => {
    const s = snap(convs, rds);
    expect(filterConversations(s, 'unread', { q: 'alpha' }, ctx).map((c) => c.conv)).toEqual(['open-to-human']);
    expect(filterConversations(s, 'all', { kind: 'task' }, ctx).map((c) => c.conv)).toEqual(['other']);
    expect(filterConversations(s, 'all', { project: 'agent-bridge', branch: 'main', task: 'audit-doc' }, ctx).map((c) => c.conv)).toEqual(['cand']);
    expect(filterConversations(s, 'all', { agent: 'HUMAN' }, ctx).map((c) => c.conv)).toEqual(['open-to-human', 'open-to-all']);
    expect(filterConversations(s, 'all', { agent: 'studio-dev' }, ctx).map((c) => c.conv)).toEqual(['sent']);
    expect(filterConversations(s, 'all', { unreadOnly: true }, ctx).map((c) => c.conv)).toEqual(['open-to-human', 'open-to-all']);
    expect(filterConversations(s, 'all', { q: 'whoever' }, ctx).map((c) => c.conv)).toEqual(['cand']);
    expect(filterConversations(s, 'all', { q: 'BROADCAST' }, ctx).map((c) => c.conv)).toEqual(['open-to-all']);
  });

  it('filter treats "-" as the empty project / branch / task', () => {
    const c = conv({ conv: 'x', project: '', branch: '', task: '' });
    expect(matchesInboxFilter(c, { project: '-', branch: '-', task: '-' })).toBe(true);
    expect(matchesInboxFilter(c, { project: 'studio' })).toBe(false);
  });
});

describe('sorting', () => {
  const rds = reads([]);
  const a = conv({ conv: 'a', subject: 'Bravo', updatedAt: '2026-12-22T08:00:00.000Z', latestVer: 1, versions: [{ ver: 1, ts: TS, type: 'create', actor: null, chars: 10, subject: null, deleted: false }] });
  const b = conv({ conv: 'b', subject: 'alpha', updatedAt: '2026-12-22T09:00:00.000Z', latestVer: 3, versions: [{ ver: 1, ts: TS, type: 'create', actor: null, chars: 500, subject: null, deleted: false }] });
  const c = conv({ conv: 'c', subject: 'Charlie', updatedAt: '2026-12-22T07:00:00.000Z', latestVer: 2, to: ['HUMAN'], versions: [{ ver: 1, ts: TS, type: 'create', actor: null, chars: 50, subject: null, deleted: false }] });
  const list = [a, b, c];
  const ctx: InboxModelContext = { reads: rds };

  it('newest: unread first, then updatedAt desc', () => {
    expect(sortConversations(list, 'newest', ctx).map((x) => x.conv)).toEqual(['c', 'b', 'a']);
  });

  it('oldest: updatedAt asc', () => {
    expect(sortConversations(list, 'oldest', ctx).map((x) => x.conv)).toEqual(['c', 'a', 'b']);
  });

  it('subject: A→Z case-insensitive', () => {
    expect(sortConversations(list, 'subject', ctx).map((x) => x.conv)).toEqual(['b', 'a', 'c']);
  });

  it('version: latestVer desc', () => {
    expect(sortConversations(list, 'version', ctx).map((x) => x.conv)).toEqual(['b', 'c', 'a']);
  });

  it('chars: total version chars desc', () => {
    expect(sortConversations(list, 'chars', ctx).map((x) => x.conv)).toEqual(['b', 'c', 'a']);
  });

  it('pair: pair volume desc', () => {
    const p1 = conv({ conv: 'p1', from: 'main', to: ['studio-dev'], updatedAt: '2026-12-22T01:00:00.000Z' });
    const p2 = conv({ conv: 'p2', from: 'studio-dev', to: ['main'], updatedAt: '2026-12-22T02:00:00.000Z' });
    const p3 = conv({ conv: 'p3', from: 'main', to: ['workbuddy'], updatedAt: '2026-12-22T05:00:00.000Z' });
    const sorted = sortConversations([p1, p2, p3], 'pair', ctx).map((x) => x.conv);
    // main ⇄ studio-dev has 2 conversations > main ⇄ workbuddy (1)
    expect(sorted).toEqual(['p2', 'p1', 'p3']);
  });

  it('pair keys are unordered and ignore ALL', () => {
    expect(pairKeyOf(conv({ conv: 'x', from: 'studio-dev', to: ['main'] }))).toBe(pairKeyOf(conv({ conv: 'y', from: 'main', to: ['studio-dev'] })));
    expect(pairKeyOf(conv({ conv: 'z', from: 'HUMAN', to: ['ALL', 'studio-dev'] }))).toBe('HUMAN ⇄ studio-dev');
    const p1 = conv({ conv: 'p1', from: 'main', to: ['studio-dev'] });
    const p2 = conv({ conv: 'p2', from: 'studio-dev', to: ['main'] });
    const p3 = conv({ conv: 'p3', from: 'main', to: ['workbuddy'] });
    const vol = pairVolumes([p1, p2, conv({ conv: 'q', from: 'main', to: ['studio-dev'] }), p3]);
    expect(vol.get('main ⇄ studio-dev')).toBe(3);
    expect(vol.get('main ⇄ workbuddy')).toBe(1);
    expect(participantsOf(conv({ conv: 'k', from: 'main', to: ['ALL', 'main', 'dev'] }))).toEqual(['main', 'dev']);
  });

  it('does not mutate the input array', () => {
    const input = [a, b, c];
    sortConversations(input, 'oldest', ctx);
    expect(input.map((x) => x.conv)).toEqual(['a', 'b', 'c']);
  });
});

describe('grouping (8 modes)', () => {
  const now = new Date(2026, 11, 22, 12, 0, 0).getTime();
  const iso = (d: Date) => d.toISOString();
  const convs = [
    conv({ conv: 'today', from: 'studio-dev', to: ['workbuddy'], project: 'studio', kind: 'report', updatedAt: iso(new Date(2026, 11, 22, 9, 0, 0)) }),
    conv({ conv: 'yday', from: 'main', to: ['studio-dev'], project: 'studio', kind: 'task', updatedAt: iso(new Date(2026, 11, 21, 9, 0, 0)) }),
    conv({ conv: 'week', from: 'workbuddy', to: ['main'], project: 'agent-bridge', kind: 'task', updatedAt: iso(new Date(2026, 11, 18, 9, 0, 0)) }),
    conv({ conv: 'old', from: 'main', to: ['HUMAN'], project: 'studio', kind: 'report', updatedAt: iso(new Date(2026, 11, 10, 9, 0, 0)) }),
  ];
  const ctx: InboxModelContext = { nowMs: now, reads: [], roles: { main: 'lead', 'studio-dev': 'builder', workbuddy: 'reviewer', HUMAN: 'human' } };

  it('time buckets: today / yesterday / this week / earlier', () => {
    expect(timeBucket(convs[0], now)).toBe('today');
    expect(timeBucket(convs[1], now)).toBe('yesterday');
    expect(timeBucket(convs[2], now)).toBe('thisWeek');
    expect(timeBucket(convs[3], now)).toBe('earlier');
    const groups = groupConversations(convs, 'time', ctx);
    expect(groups.map((g) => g.key)).toEqual(['today', 'yesterday', 'thisWeek', 'earlier']);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 1, 1]);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'This week', 'Earlier']);
  });

  it('none → single unlabeled group', () => {
    const groups = groupConversations(convs, 'none', ctx);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe('');
    expect(groups[0].count).toBe(4);
  });

  it('project: count desc then name asc, with group counts', () => {
    const groups = groupConversations(convs, 'project', ctx);
    expect(groups.map((g) => g.label)).toEqual(['studio', 'agent-bridge']);
    expect(groups.map((g) => g.count)).toEqual([3, 1]);
    expect(groups[0].items.map((c) => c.conv)).toEqual(['today', 'yday', 'old']);
  });

  it('role: groups by sender role', () => {
    const groups = groupConversations(convs, 'role', ctx);
    expect(groups.map((g) => g.label)).toEqual(['lead', 'builder', 'reviewer']);
    expect(groups[0].items.map((c) => c.conv)).toEqual(['yday', 'old']);
  });

  it('agent: groups by sender', () => {
    const groups = groupConversations(convs, 'agent', ctx);
    expect(groups.map((g) => g.label)).toEqual(['main', 'studio-dev', 'workbuddy']);
    expect(groups[0].count).toBe(2);
  });

  it('pair: groups by unordered participant pair', () => {
    const groups = groupConversations(convs, 'pair', ctx);
    expect(groups.map((g) => g.label)).toEqual(['HUMAN ⇄ main', 'main ⇄ studio-dev', 'main ⇄ workbuddy', 'studio-dev ⇄ workbuddy']);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(4);
  });

  it('kind: groups by kind', () => {
    const groups = groupConversations(convs, 'kind', ctx);
    expect(groups.map((g) => g.label)).toEqual(['report', 'task']);
    expect(groups.map((g) => g.count)).toEqual([2, 2]);
  });

  it('unread: unread bucket first then read', () => {
    const list = [conv({ conv: 'u', to: ['HUMAN'], updatedAt: iso(new Date(2026, 11, 22, 10, 0, 0)) }), conv({ conv: 'r', to: ['HUMAN'], updatedAt: iso(new Date(2026, 11, 22, 9, 0, 0)) })];
    const rds = reads([['r', 1, 'HUMAN']]);
    const groups = groupConversations(list, 'unread', { ...ctx, reads: rds });
    expect(groups.map((g) => g.key)).toEqual(['unread', 'read']);
    expect(groups.map((g) => g.label)).toEqual(['Unread', 'Read']);
    expect(groups[0].items.map((c) => c.conv)).toEqual(['u']);
    expect(groups[1].items.map((c) => c.conv)).toEqual(['r']);
  });

  it('empty input → no groups', () => {
    expect(groupConversations([], 'time', ctx)).toEqual([]);
  });

  it('groupConversations preserves the input order inside each group', () => {
    const sorted = sortConversations(convs, 'oldest', ctx);
    const groups = groupConversations(sorted, 'project', ctx);
    const studio = groups.find((g) => g.label === 'studio')!;
    expect(studio.items.map((c) => c.conv)).toEqual(['old', 'yday', 'today']);
  });
});

describe('selection helpers', () => {
  const ids = ['a', 'b', 'c'];

  it('selectionState: none / some / all', () => {
    expect(selectionState(ids, new Set())).toBe('none');
    expect(selectionState(ids, new Set(['a']))).toBe('some');
    expect(selectionState(ids, new Set(['a', 'b', 'c']))).toBe('all');
    expect(selectionState([], new Set())).toBe('none');
  });

  it('toggleId adds and removes', () => {
    const s1 = toggleId(new Set(), 'a');
    expect([...s1]).toEqual(['a']);
    expect([...toggleId(s1, 'a')]).toEqual([]);
  });

  it('invertSelection selects visible ids not yet selected (drops hidden ids)', () => {
    const s = new Set(['a', 'hidden']);
    expect([...invertSelection(ids, s)].sort()).toEqual(['b', 'c']);
    expect([...invertSelection(ids, new Set())].sort()).toEqual(['a', 'b', 'c']);
    expect([...invertSelection(ids, selectAllIds(ids))]).toEqual([]);
  });

  it('toggleAll: none/some → all; all → none', () => {
    expect([...toggleAll(ids, new Set())].sort()).toEqual(['a', 'b', 'c']);
    expect([...toggleAll(ids, new Set(['b']))].sort()).toEqual(['a', 'b', 'c']);
    expect([...toggleAll(ids, selectAllIds(ids))]).toEqual([]);
  });

  it('addIds / retainVisible do not mutate the input set', () => {
    const s = new Set(['a']);
    const more = addIds(s, ['b', 'c']);
    expect([...s]).toEqual(['a']);
    expect([...more].sort()).toEqual(['a', 'b', 'c']);
    const kept = retainVisible(new Set(['a', 'gone']), ids);
    expect([...kept]).toEqual(['a']);
  });
});

describe('project tree + scope stats', () => {
  const convs = [
    conv({ conv: 'c1', project: 'studio', branch: 'gui/user-view', task: 'v0', updatedAt: '2026-12-22T09:00:00.000Z' }),
    conv({ conv: 'c2', project: 'studio', branch: 'gui/user-view', task: 'v0', updatedAt: '2026-12-22T10:00:00.000Z', to: ['HUMAN'], kind: 'task' }),
    conv({ conv: 'c3', project: 'studio', branch: '', task: '', updatedAt: '2026-12-22T08:00:00.000Z' }),
    conv({ conv: 'c4', project: 'agent-bridge', branch: 'main', task: 'audit-doc', updatedAt: '2026-12-22T11:00:00.000Z' }),
    conv({ conv: 'c5', project: 'agent-bridge', branch: 'main', task: 'audit-doc', updatedAt: '2026-12-22T07:00:00.000Z', from: 'studio-review' }),
    conv({ conv: 'c6', project: 'agent-bridge', branch: 'main', task: 'audit-doc', updatedAt: '2026-12-21T07:00:00.000Z' }),
    conv({ conv: 'c7', project: '', branch: '', task: '', updatedAt: '2026-12-20T07:00:00.000Z' }),
  ];

  it('builds project → branch → task with counts sorted desc then name', () => {
    const tree = buildProjectTree(convs);
    expect(tree.map((p) => p.project)).toEqual(['agent-bridge', 'studio', '-']);
    expect(tree.map((p) => p.count)).toEqual([3, 3, 1]);
    const studio = tree.find((p) => p.project === 'studio')!;
    expect(studio.branches.map((b) => b.branch)).toEqual(['gui/user-view', '-']);
    expect(studio.branches.map((b) => b.count)).toEqual([2, 1]);
    expect(studio.branches[0].tasks).toEqual([{ task: 'v0', count: 2 }]);
    expect(studio.branches[1].tasks).toEqual([{ task: '-', count: 1 }]);
    // tie (3 vs 3): name asc → agent-bridge before studio
    expect(tree[0].project).toBe('agent-bridge');
  });

  it('scope keys round-trip', () => {
    expect(scopeKey({})).toBe('all');
    expect(scopeFromKey('all')).toEqual({});
    expect(scopeKey({ project: 'studio' })).toBe('studio');
    expect(scopeKey({ project: 'studio', branch: 'gui/user-view', task: 'v0' })).toBe('studio|gui/user-view|v0');
    expect(scopeFromKey('studio|gui/user-view|v0')).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
    expect(scopeFromKey('studio|gui/user-view')).toEqual({ project: 'studio', branch: 'gui/user-view' });
    expect(scopeKey({ project: 'studio', task: 'v0' })).toBe('studio');
  });

  it('scopeLabel', () => {
    expect(scopeLabel({})).toBe('All projects');
    expect(scopeLabel({ project: 'studio' })).toBe('studio');
    expect(scopeLabel({ project: 'studio', branch: 'gui/user-view', task: 'v0' })).toBe('studio / gui/user-view / v0');
  });

  it('scopeConversations filters by hierarchy (with "-" for empty)', () => {
    expect(scopeConversations(convs, {}).map((c) => c.conv)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
    expect(scopeConversations(convs, { project: 'studio' }).map((c) => c.conv)).toEqual(['c1', 'c2', 'c3']);
    expect(scopeConversations(convs, { project: 'studio', branch: '-' }).map((c) => c.conv)).toEqual(['c3']);
    expect(scopeConversations(convs, { project: 'agent-bridge', branch: 'main', task: 'audit-doc' }).map((c) => c.conv)).toEqual(['c4', 'c5', 'c6']);
    expect(scopeConversations(convs, { project: '-', branch: '-', task: '-' }).map((c) => c.conv)).toEqual(['c7']);
  });

  it('projectScopeStats: KPIs, kind summary and activity ordering', () => {
    const rds = reads([['c1', 1, 'HUMAN']]); // c1 is not addressed to HUMAN → c2 stays unread
    const all = projectScopeStats(convs, {}, { reads: rds });
    expect(all.conversations).toBe(7);
    expect(all.unread).toBe(1); // c2 (v1 > no read; c2 latestVer 1)
    expect(all.rows.map((c) => c.conv)).toEqual(['c4', 'c2', 'c1', 'c3', 'c5', 'c6', 'c7']);
    expect(all.agents).toBeGreaterThanOrEqual(3);
    expect(all.kinds.find((k) => k.kind === 'report')?.count).toBe(6);
    expect(all.kinds.find((k) => k.kind === 'task')?.count).toBe(1);

    const studio = projectScopeStats(convs, { project: 'studio' }, { reads: rds });
    expect(studio.conversations).toBe(3);
    expect(studio.unread).toBe(1);
    // agents: from main / studio-dev / HUMAN + recipients → distinct
    expect(studio.agents).toBeGreaterThanOrEqual(3);

    const bySubject = projectScopeStats(convs, { project: 'studio' }, { reads: rds, sort: 'subject' });
    // all subjects are 'subject' → tie broken by conv asc
    expect(bySubject.rows.map((c) => c.conv)).toEqual(['c1', 'c2', 'c3']);
  });

  it('empty scope stats', () => {
    const st = projectScopeStats([], {}, {});
    expect(st.conversations).toBe(0);
    expect(st.unread).toBe(0);
    expect(st.rows).toEqual([]);
    expect(st.kinds).toEqual([]);
  });
});

describe('saved-view filter matching', () => {
  const rds = reads([['u', 1, 'HUMAN']]);
  const ctx: InboxModelContext = { reads: rds };
  const open = conv({ conv: 'o', to: ['HUMAN'], latestVer: 2, subject: 'Fix UI bug', kind: 'task', project: 'studio', branch: 'gui', task: 'v0', from: 'studio-dev' });
  const read = conv({ conv: 'r', to: ['HUMAN'], subject: 'report done', kind: 'report', project: 'studio', branch: 'gui', task: 'v0', from: 'studio-review' });
  const cand = conv({ conv: 'c', to: [], toDesc: 'whoever', subject: 'candidate', kind: 'question', project: 'agent-bridge', branch: 'main', task: 'audit', from: 'main' });
  const dead = conv({ conv: 'd', to: ['HUMAN'], status: 'deleted', subject: 'deleted thing', kind: 'report' });
  const all = [open, read, cand, dead];

  it('status defaults to open and can be deleted/all', () => {
    expect(filterBySavedView({ conversations: all }, {}, ctx).map((c) => c.conv)).toEqual(['o', 'r', 'c']);
    expect(filterBySavedView({ conversations: all }, { status: 'deleted' }, ctx).map((c) => c.conv)).toEqual(['d']);
    expect(filterBySavedView({ conversations: all }, { status: 'all' }, ctx).map((c) => c.conv)).toEqual(['o', 'r', 'c', 'd']);
  });

  it('matches project/branch/task/agent/kinds/unreadOnly/text', () => {
    const f: SavedViewFilter = { project: 'studio', branch: 'gui', task: 'v0', kinds: ['task'], unreadOnly: true, text: 'bug' };
    expect(all.filter((c) => matchesSavedViewFilter(c, f, ctx)).map((c) => c.conv)).toEqual(['o']);
    expect(all.filter((c) => matchesSavedViewFilter(c, { agent: 'main' }, ctx)).map((c) => c.conv)).toEqual(['c']);
    expect(all.filter((c) => matchesSavedViewFilter(c, { agent: 'HUMAN' }, ctx)).map((c) => c.conv)).toEqual(['o', 'r']);
    expect(all.filter((c) => matchesSavedViewFilter(c, { kinds: ['report', 'question'] }, ctx)).map((c) => c.conv)).toEqual(['r', 'c']);
    expect(all.filter((c) => matchesSavedViewFilter(c, { text: 'CANDIDATE' }, ctx)).map((c) => c.conv)).toEqual(['c']);
    // empty kinds array = no kind restriction
    expect(all.filter((c) => matchesSavedViewFilter(c, { kinds: [] }, ctx)).length).toBe(3);
  });
});

describe('filterStore', () => {
  beforeEach(() => {
    resetFilterStore();
    uninstallSearchBridgeForTests();
    document.body.innerHTML = '';
  });

  it('project filter clears agent; agent filter clears project/branch/task', () => {
    setAgentFilter('studio-dev');
    expect(getFilter()).toEqual({ agent: 'studio-dev' });
    setProjectFilter('studio', 'gui/user-view', 'v0');
    expect(getFilter()).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
    setAgentFilter('main');
    expect(getFilter()).toEqual({ agent: 'main' });
  });

  it('keeps independent filters (q / kind / unreadOnly) across project/agent switches', () => {
    setQuery('bug');
    setKindFilter('task');
    setUnreadOnly(true);
    setProjectFilter('studio');
    expect(getFilter()).toEqual({ q: 'bug', kind: 'task', unreadOnly: true, project: 'studio' });
    setAgentFilter('main');
    expect(getFilter()).toEqual({ q: 'bug', kind: 'task', unreadOnly: true, agent: 'main' });
    clearProjectFilter();
    expect(getFilter().agent).toBe('main');
  });

  it('All projects clears project/branch/task only', () => {
    setProjectFilter('studio', 'gui', 'v0');
    setKindFilter('task');
    clearProjectFilter();
    expect(getFilter()).toEqual({ kind: 'task' });
  });

  it('agent toggle: same code clears, other code switches', () => {
    setAgentFilter('main', true);
    expect(getFilter().agent).toBe('main');
    setAgentFilter('main', true);
    expect(getFilter().agent).toBeUndefined();
    setAgentFilter('main', true);
    setAgentFilter('workbuddy', true);
    expect(getFilter().agent).toBe('workbuddy');
    setAgentFilter(null);
    expect(getFilter().agent).toBeUndefined();
  });

  it('setProjectFilter(project, branch) clears task; no project clears scope', () => {
    setProjectFilter('studio', 'gui', 'v0');
    setProjectFilter('studio', 'gui');
    expect(getFilter()).toEqual({ project: 'studio', branch: 'gui' });
    setProjectFilter(null);
    expect(getFilter()).toEqual({});
  });

  it('setFilter with project clears agent and stale branch/task', () => {
    setAgentFilter('main');
    setFilter({ project: 'studio' });
    expect(getFilter()).toEqual({ project: 'studio' });
    setProjectFilter('studio', 'gui', 'v0');
    setFilter({ project: 'agent-bridge' });
    expect(getFilter()).toEqual({ project: 'agent-bridge' });
    setFilter({ agent: 'workbuddy' });
    expect(getFilter()).toEqual({ agent: 'workbuddy' });
    setFilter({ agent: undefined });
    expect(getFilter()).toEqual({});
  });

  it('q keeps raw text so spaces can be typed; blank q clears', () => {
    setQuery('hello ');
    expect(getFilter().q).toBe('hello ');
    setQuery('   ');
    expect(getFilter().q).toBeUndefined();
  });

  it('hasActiveFilters + clearFilters + normalize drops blanks', () => {
    expect(hasActiveFilters()).toBe(false);
    setQuery('   ');
    expect(hasActiveFilters()).toBe(false);
    setFilter({ project: '   ', q: '   ', unreadOnly: false });
    expect(getFilter()).toEqual({});
    expect(hasActiveFilters()).toBe(false);
    setFilter({ branch: ' studio ', q: '  keep me ' });
    expect(getFilter()).toEqual({ branch: 'studio', q: '  keep me ' });
    expect(hasActiveFilters()).toBe(true);
    clearFilters();
    expect(getFilter()).toEqual({});
    expect(hasActiveFilters()).toBe(false);
  });

  it('setFilter: an agent patch clears the project scope (mutual exclusion)', () => {
    setProjectFilter('studio', 'gui', 'v0');
    setFilter({ agent: 'workbuddy' });
    expect(getFilter()).toEqual({ agent: 'workbuddy' });
  });

  it('notifies subscribers on change', () => {
    let n = 0;
    const off = subscribeFilter(() => { n += 1; });
    setQuery('a');
    setQuery('a'); // no-op
    setUnreadOnly(true);
    off();
    setQuery('b');
    expect(n).toBe(2);
  });

  it('applySearchEvent sets q from string or {q} detail', () => {
    applySearchEvent('from topbar');
    expect(getFilter().q).toBe('from topbar');
    applySearchEvent({ q: 'obj form' });
    expect(getFilter().q).toBe('obj form');
    applySearchEvent({ query: 'alt' });
    expect(getFilter().q).toBe('alt');
    applySearchEvent({ text: 'txt' });
    expect(getFilter().q).toBe('txt');
    applySearchEvent(undefined);
    expect(getFilter().q).toBeUndefined();
  });

  it('bridge:search window event updates q and focuses the inbox list', async () => {
    installSearchBridge();
    const list = document.createElement('div');
    list.setAttribute(INBOX_LIST_ATTR, '');
    list.tabIndex = -1;
    document.body.appendChild(list);
    window.dispatchEvent(new CustomEvent(SEARCH_EVENT, { detail: 'perm request' }));
    expect(getFilter().q).toBe('perm request');
    await new Promise((r) => setTimeout(r, 80));
    expect(document.activeElement).toBe(list);
  });
});

describe('default profile sanity', () => {
  it('default candidate profile is the spec default (floor 0.30, top 3, 72h)', () => {
    expect(DEFAULT_PROFILE.floor).toBe(0.3);
    expect(DEFAULT_PROFILE.topN).toBe(3);
    expect(DEFAULT_PROFILE.halfLifeH).toBe(72);
  });
});

describe('platform filter & grouping', () => {
  it('matchesInboxFilter filters by participant platform; groupConversations groups by involved platforms', () => {
    const ctx: InboxModelContext = { platforms: { main: 'workbuddy', 'studio-dev': 'codex', workbuddy: 'workbuddy', rev: 'claude-code' } };
    const a = conv({ conv: 'p1', from: 'main', to: ['studio-dev'], subject: 'to codex' });
    const b = conv({ conv: 'p2', from: 'main', to: ['workbuddy'], subject: 'to wb' });
    const c = conv({ conv: 'p3', from: 'studio-dev', to: ['rev', 'workbuddy'], subject: 'cross' });
    const list = [a, b, c];
    expect(matchesInboxFilter(a, { platform: 'codex' }, ctx)).toBe(true);
    expect(matchesInboxFilter(b, { platform: 'codex' }, ctx)).toBe(false);
    expect(matchesInboxFilter(b, { platform: 'workbuddy' }, ctx)).toBe(true);
    expect(matchesInboxFilter(c, { platform: 'claude-code' }, ctx)).toBe(true);
    const groups = groupConversations(list, 'platform', ctx);
    const byKey = Object.fromEntries(groups.map((g) => [g.label, g.items.map((x) => x.conv)]));
    expect(byKey['codex+workbuddy']).toEqual(['p1']);
    expect(byKey['workbuddy']).toEqual(['p2']);
    expect(byKey['claude-code+codex+workbuddy']).toEqual(['p3']);
    const un = groupConversations([a], 'platform', {});
    expect(un[0].items).toHaveLength(1);
  });
});
