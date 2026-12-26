import { describe, expect, it } from 'vitest';
import { MOCK_SNAPSHOT } from '../../../api/mockFixture';
import type {
  Agent,
  Conversation,
  ConversationWindow,
  DiffResult,
  Snapshot,
  VersionInfo,
} from '../../../api/types';
import {
  ALL,
  GRAPH_REGION,
  HUMAN,
  MAIL_PAGE_SIZE,
  ROLE_COLORS,
  TL_BOTTOM,
  TL_LEFT,
  TL_RIGHT,
  TL_TOP,
  buildCurvedEdgePath,
  buildDiffView,
  buildGraphData,
  buildTimelineData,
  canvasViewKey,
  egoGraphData,
  filterConversationsByScope,
  listProjectNames,
  parseCanvasScopeQuery,
  recomputeGraphEdges,
  scopeFromCanvasViewKey,
  scopeSnapshot,
  formatClock,
  formatDiffValue,
  fromWindow,
  initialsFor,
  isAddressedToHuman,
  isUnreadConversation,
  kindClass,
  kindColor,
  layoutGraph,
  mergeWindow,
  nodeRole,
  parseBody,
  pickLatestConvForAgent,
  rangeForInitial,
  rangeForNext,
  roleColor,
  roleRank,
  shortConv,
  timelineLinkPath,
  tokenizeInline,
  windowHasMore,
  zoomViewBox,
  type WindowTextState,
} from '../helpers';
import { CENTER_TEXT, centerText } from '../text';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const TS0 = '2026-12-22T04:00:00.000Z';

function agent(code: string, role: string, status = 'active', name?: string): Agent {
  return {
    code,
    name: name ?? code,
    runtime: '',
    model: '',
    role,
    scopes: [],
    manager: null,
    status,
    registeredAt: TS0,
    lastSeenAt: TS0,
  };
}

function ver(n: number, type = 'create', actor: string | null = 'a', ts = TS0): VersionInfo {
  return { ver: n, ts, type, actor: actor ? { name: actor, kind: 'agent' } : null, chars: 10, subject: `s${n}`, deleted: type === 'delete' };
}

function conv(over: Partial<Conversation> & { conv: string }): Conversation {
  return {
    owner: 'main',
    project: 'proj',
    branch: 'main',
    task: 't1',
    subject: `subject ${over.conv}`,
    from: 'main',
    to: ['dev'],
    toDesc: null,
    replyTo: null,
    kind: 'task',
    priority: 'normal',
    status: 'open',
    latestVer: 1,
    createdAt: TS0,
    updatedAt: TS0,
    readBy: [],
    acl: { owner: 'main', manager: null, revise: ['HUMAN'], delete: ['HUMAN'] },
    versions: [ver(1)],
    ...over,
  };
}

function snap(agents: Agent[], conversations: Conversation[]): Snapshot {
  return { schemaVersion: 1, generatedAt: TS0, agents, conversations, reads: [], perms: [] };
}

function win(over: Partial<ConversationWindow> = {}): ConversationWindow {
  return {
    conv: 'c-1',
    ver: 1,
    latestVer: 1,
    versions: 1,
    subject: 'subj',
    type: 'create',
    total: 0,
    start: 0,
    end: 0,
    requestedFrom: 0,
    overlap: 0,
    text: '',
    remaining: 0,
    next: null,
    prevVer: null,
    deleted: false,
    ...over,
  };
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

describe('small helpers', () => {
  it('shortConv keeps the last 4 chars', () => {
    expect(shortConv('c-1797929250696-bf50')).toBe('bf50');
    expect(shortConv('abcd')).toBe('abcd');
    expect(shortConv('ab')).toBe('ab');
    expect(shortConv('')).toBe('');
  });

  it('initialsFor derives 1–2 letter initials', () => {
    expect(initialsFor('HUMAN')).toBe('HU');
    expect(initialsFor('main')).toBe('M');
    expect(initialsFor('studio-dev')).toBe('SD');
    expect(initialsFor('studio-review')).toBe('SR');
    expect(initialsFor('workbuddy', 'WorkBuddy')).toBe('WB');
    expect(initialsFor('gui-canvas')).toBe('GC');
    expect(initialsFor('probe-x')).toBe('PX');
    expect(initialsFor('workbuddy')).toBe('W');
    expect(initialsFor('someAgent')).toBe('SA');
    expect(initialsFor('')).toBe('?');
  });

  it('roles: rank, nodeRole and colors', () => {
    expect(roleRank('lead')).toBe(0);
    expect(roleRank('builder')).toBe(1);
    expect(roleRank('reviewer')).toBe(2);
    expect(roleRank('')).toBe(3);
    expect(roleRank('anything', true)).toBe(4);
    expect(nodeRole({ human: true })).toBe('human');
    expect(nodeRole({ role: 'builder', retired: true })).toBe('retired');
    expect(nodeRole({ role: 'Lead' })).toBe('lead');
    expect(nodeRole({ role: 'reviewer' })).toBe('reviewer');
    expect(nodeRole({ role: 'builder' })).toBe('builder');
    expect(nodeRole({ role: 'ops' })).toBe('agent');
    expect(roleColor('human')).toBe('var(--accent)');
    expect(roleColor('lead')).toBe('var(--info)');
    expect(roleColor('builder')).toBe('var(--accent)');
    expect(roleColor('reviewer')).toBe('var(--teal)');
    expect(roleColor('retired')).toBe('var(--faint)');
    expect(Object.keys(ROLE_COLORS)).toHaveLength(6);
  });

  it('kindClass / kindColor map kinds to badge + SVG tokens', () => {
    expect(kindClass('task')).toBe('task');
    expect(kindClass('decision_request')).toBe('decision');
    expect(kindClass('weird')).toBe('info');
    expect(kindColor('task')).toBe('var(--k-task)');
    expect(kindColor('report')).toBe('var(--k-report)');
    expect(kindColor('question')).toBe('var(--k-question)');
    expect(kindColor('info')).toBe('var(--k-info)');
    expect(kindColor('decision_request')).toBe('var(--k-decision)');
    expect(kindColor('ack')).toBe('var(--k-ack)');
    expect(kindColor('nope')).toBe('var(--muted)');
  });

  it('center text dictionaries have identical keys and interpolate params', () => {
    expect(Object.keys(CENTER_TEXT['zh-CN']).sort()).toEqual(Object.keys(CENTER_TEXT.en).sort());
    for (const key of Object.keys(CENTER_TEXT.en) as (keyof typeof CENTER_TEXT.en)[]) {
      expect(CENTER_TEXT.en[key].trim()).not.toBe('');
      expect(CENTER_TEXT['zh-CN'][key].trim()).not.toBe('');
    }
    expect(centerText('en', 'graph.tooltip', { code: 'main', role: 'lead', sent: 2, received: 3 })).toContain('main · lead · 2 sent · 3 received');
    expect(centerText('zh-CN', 'mail.showing', { from: 0, to: 300, total: 900 })).toContain('0–300');
    expect(centerText('en', 'mail.verOf', { ver: 1, latest: 3 })).toBe('v1 of 3');
  });
});

/* ------------------------------------------------------------------ */
/* Unread semantics                                                    */
/* ------------------------------------------------------------------ */

describe('unread semantics', () => {
  it('isAddressedToHuman covers sender, direct recipient and ALL', () => {
    expect(isAddressedToHuman(conv({ conv: 'a', from: HUMAN, to: ['dev'] }))).toBe(true);
    expect(isAddressedToHuman(conv({ conv: 'b', from: 'main', to: ['dev', HUMAN] }))).toBe(true);
    expect(isAddressedToHuman(conv({ conv: 'c', from: 'main', to: [ALL] }))).toBe(true);
    expect(isAddressedToHuman(conv({ conv: 'd', from: 'main', to: ['dev'] }))).toBe(false);
  });

  it('isUnreadConversation: HUMAN-directed waits for HUMAN read; agent↔agent waits for recipients; candidates are never unread', () => {
    const toHuman = conv({ conv: 'x1', from: 'main', to: ['dev', HUMAN] });
    expect(isUnreadConversation(toHuman)).toBe(true);
    expect(isUnreadConversation({ ...toHuman, readBy: ['dev'] })).toBe(true); // dev read it, HUMAN did not
    expect(isUnreadConversation({ ...toHuman, readBy: ['dev', HUMAN] })).toBe(false);

    const toAll = conv({ conv: 'x2', from: 'main', to: [ALL] });
    expect(isUnreadConversation(toAll)).toBe(true);
    expect(isUnreadConversation({ ...toAll, readBy: [HUMAN] })).toBe(false);

    const pair = conv({ conv: 'x3', from: 'main', to: ['dev'] });
    expect(isUnreadConversation(pair)).toBe(true);
    expect(isUnreadConversation({ ...pair, readBy: ['dev'] })).toBe(false);

    const candidate = conv({ conv: 'x4', from: 'main', to: [], toDesc: 'someone' });
    expect(isUnreadConversation(candidate)).toBe(false);

    const fromHuman = conv({ conv: 'x5', from: HUMAN, to: ['dev'] });
    expect(isUnreadConversation(fromHuman)).toBe(true); // dev has not read it yet
    expect(isUnreadConversation({ ...fromHuman, readBy: ['dev'] })).toBe(false);

    expect(isUnreadConversation(conv({ conv: 'x6', status: 'deleted', from: 'main', to: ['dev'] }))).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Graph data                                                          */
/* ------------------------------------------------------------------ */

describe('buildGraphData', () => {
  const agents = [
    agent('main', 'lead'),
    agent('dev', 'builder'),
    agent('rev', 'reviewer'),
    agent('old', 'builder', 'retired'),
    agent('idle', 'builder', 'retired'),
  ];
  const conversations = [
    conv({ conv: 'c1', from: 'main', to: ['dev'], updatedAt: '2026-12-22T04:01:00.000Z' }),
    conv({ conv: 'c2', from: 'main', to: ['dev', 'rev'], kind: 'report' }),
    conv({ conv: 'c3', from: 'dev', to: ['main'] }),
    conv({ conv: 'c4', from: 'rev', to: ['dev', HUMAN] }),
    conv({ conv: 'c5', from: 'old', to: ['main'] }), // retired but involved → included
    conv({ conv: 'c6', from: 'main', to: [ALL] }), // ALL-only → skipped
    conv({ conv: 'c7', from: 'main', to: ['ghost'] }), // unknown recipient → skipped
    conv({ conv: 'c8', from: 'ghost', to: ['main'] }), // unknown sender → skipped
    conv({ conv: 'c9', from: 'main', to: ['dev'], toDesc: null, status: 'deleted' }), // deleted → skipped
    conv({ conv: 'c10', from: 'main', to: [], toDesc: 'candidate' }), // candidate → skipped
  ];

  it('builds nodes (HUMAN + agents) and counts edges per ordered pair', () => {
    const g = buildGraphData(snap(agents, conversations));
    expect(g.nodes.map((n) => n.id)).toEqual(['HUMAN', 'main', 'dev', 'old', 'rev']); // lead, builders, retired builder, reviewer
    expect(g.nodes.some((n) => n.id === 'idle')).toBe(false); // retired + uninvolved
    expect(g.edges.map((e) => `${e.from}->${e.to}:${e.count}`)).toEqual([
      'main->dev:2',
      'dev->main:1',
      'main->rev:1',
      'old->main:1',
      'rev->HUMAN:1',
      'rev->dev:1',
    ]);
    expect(g.conversations).toBe(4 + 1); // c1..c4 + c5
    expect(g.skipped).toBe(5); // c6..c10
    expect(g.maxEdge).toBe(2);

    const main = g.nodes.find((n) => n.id === 'main')!;
    expect(main.sent).toBe(2); // c1, c2
    expect(main.received).toBe(2); // c3, c5
    expect(main.total).toBe(4);
    const dev = g.nodes.find((n) => n.id === 'dev')!;
    expect(dev.roleKey).toBe('builder');
    expect(dev.sent).toBe(1);
    expect(dev.received).toBe(3); // c1, c2, c4
    const human = g.nodes.find((n) => n.id === HUMAN)!;
    expect(human.human).toBe(true);
    expect(human.initials).toBe('HU');
    expect(human.received).toBe(1);
    expect(g.nodes.find((n) => n.id === 'old')!.retired).toBe(true);
    expect(g.nodes.find((n) => n.id === 'old')!.color).toBe('var(--faint)');
  });

  it('flags the strongest edge(s) and scales radius 22–38', () => {
    const g = buildGraphData(snap(agents, conversations));
    expect(g.edges.filter((e) => e.strong).map((e) => e.id)).toEqual(['main→dev']);
    for (const n of g.nodes) {
      expect(n.radius).toBeGreaterThanOrEqual(22);
      expect(n.radius).toBeLessThanOrEqual(38);
    }
    const maxTotal = Math.max(...g.nodes.map((n) => n.total));
    expect(g.nodes.find((n) => n.total === maxTotal)!.radius).toBeCloseTo(38, 5);
    expect(g.edges.find((e) => e.strong)!.count).toBe(2);
  });

  it('retired option: all / none / involved', () => {
    const all = buildGraphData(snap(agents, conversations), { retired: 'all' });
    expect(all.nodes.map((n) => n.id)).toEqual(['HUMAN', 'main', 'dev', 'old', 'idle', 'rev']);
    const none = buildGraphData(snap(agents, conversations), { retired: 'none' });
    expect(none.nodes.some((n) => n.id === 'old' || n.id === 'idle')).toBe(false);
  });

  it('unreadOnly counts only conversations unread for at least one recipient', () => {
    const c = [
      conv({ conv: 'u1', from: 'main', to: ['dev'] }), // unread (dev)
      conv({ conv: 'u2', from: 'main', to: ['dev'], readBy: ['dev'] }), // read
      conv({ conv: 'u3', from: 'main', to: [HUMAN], readBy: ['dev'] }), // HUMAN has not read
      conv({ conv: 'u4', from: 'main', to: [HUMAN], readBy: [HUMAN] }), // read
      conv({ conv: 'u5', from: 'dev', to: ['main'], readBy: ['main'] }), // read
      conv({ conv: 'u6', from: 'main', to: ['dev'], toDesc: 'x' }), // explicit to → counts
    ];
    const g = buildGraphData(snap(agents, c), { unreadOnly: true });
    expect(g.edges.map((e) => `${e.from}->${e.to}:${e.count}/${e.unread}`)).toEqual(['main->dev:2/2', 'main->HUMAN:1/1']);
    expect(g.conversations).toBe(3);
    expect(g.skipped).toBe(3);
  });

  it('handles an empty snapshot and single 1-count edges', () => {
    const empty = buildGraphData(null);
    expect(empty.nodes.map((n) => n.id)).toEqual([HUMAN]); // the virtual HUMAN node always exists
    expect(empty.nodes[0].total).toBe(0);
    expect(empty.nodes[0].radius).toBe(22);
    expect(empty.edges).toEqual([]);
    expect(empty.maxEdge).toBe(0);

    const one = buildGraphData(snap([agent('main', 'lead'), agent('dev', 'builder')], [conv({ conv: 'c1', from: 'main', to: ['dev'] })]));
    expect(one.edges).toHaveLength(1);
    expect(one.edges[0].strong).toBe(true); // a lone edge is still the strongest pair

    const many = buildGraphData(snap([agent('main', 'lead'), agent('dev', 'builder'), agent('rev', 'reviewer')], [
      conv({ conv: 'c1', from: 'main', to: ['dev'] }),
      conv({ conv: 'c2', from: 'main', to: ['rev'] }),
    ]));
    expect(many.edges.every((e) => e.strong)).toBe(false); // several 1-count edges → none highlighted
  });

  it('works on the bundled mock fixture', () => {
    const g = buildGraphData(MOCK_SNAPSHOT);
    expect(g.nodes).toHaveLength(10);
    expect(g.nodes[0].id).toBe(HUMAN);
    expect(g.nodes.some((n) => n.id === 'probe-x')).toBe(false); // retired, no conversations
    expect(g.edges).toHaveLength(13);
    const top = g.edges[0];
    expect(top.from).toBe('workbuddy');
    expect(top.to).toBe('studio-dev');
    expect(top.count).toBe(5);
    expect(top.strong).toBe(true);
    expect(g.edges.find((e) => e.from === 'studio-dev' && e.to === 'workbuddy')!.strong).toBe(false);
    expect(g.conversations).toBe(20);
    expect(g.skipped).toBe(1); // the toDesc-only candidate

    const unread = buildGraphData(MOCK_SNAPSHOT, { unreadOnly: true });
    expect(unread.conversations).toBe(11);
    expect(unread.edges.reduce((m, e) => Math.max(m, e.count), 0)).toBe(3);
    expect(unread.edges.every((e) => e.unread === e.count)).toBe(true);
    expect(unread.edges.find((e) => e.from === 'workbuddy' && e.to === 'studio-dev')!.count).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Graph layout                                                        */
/* ------------------------------------------------------------------ */

describe('layoutGraph', () => {
  const g = buildGraphData(MOCK_SNAPSHOT);
  const regionOf = (W: number, H: number) => ({
    left: GRAPH_REGION.left,
    right: W - (760 - GRAPH_REGION.right),
    top: GRAPH_REGION.top,
    bottom: H - (520 - GRAPH_REGION.bottom),
  });

  it('is deterministic for both modes', () => {
    const a = layoutGraph(g, { mode: 'force' });
    const b = layoutGraph(g, { mode: 'force' });
    expect(a.nodes.map((n) => [n.id, n.x, n.y])).toEqual(b.nodes.map((n) => [n.id, n.x, n.y]));
    const c = layoutGraph(g, { mode: 'circle' });
    const d = layoutGraph(g, { mode: 'circle' });
    expect(c.nodes.map((n) => [n.x, n.y])).toEqual(d.nodes.map((n) => [n.x, n.y]));
  });

  it('force layout stays inside the region, separates nodes and is recentred', () => {
    const L = layoutGraph(g, { mode: 'force' });
    const r = regionOf(L.width, L.height);
    for (const n of L.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(r.left);
      expect(n.x).toBeLessThanOrEqual(r.right);
      expect(n.y).toBeGreaterThanOrEqual(r.top);
      expect(n.y).toBeLessThanOrEqual(r.bottom);
      expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true);
    }
    // no two node circles overlap (plus breathing room)
    for (let i = 0; i < L.nodes.length; i += 1) {
      for (let j = i + 1; j < L.nodes.length; j += 1) {
        const d = Math.hypot(L.nodes[i].x - L.nodes[j].x, L.nodes[i].y - L.nodes[j].y);
        expect(d).toBeGreaterThanOrEqual(L.nodes[i].radius + L.nodes[j].radius + 6);
      }
    }
    const xs = L.nodes.map((n) => n.x);
    const ys = L.nodes.map((n) => n.y);
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - cx)).toBeLessThan(1);
    expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - cy)).toBeLessThan(1);
  });

  it('circle layout places nodes on an ellipse (first node at the top)', () => {
    const L = layoutGraph(g, { mode: 'circle' });
    const r = regionOf(L.width, L.height);
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    const rx = (r.right - r.left) / 2 - 12;
    const ry = (r.bottom - r.top) / 2 - 12;
    for (const n of L.nodes) {
      const v = ((n.x - cx) / rx) ** 2 + ((n.y - cy) / ry) ** 2;
      expect(v).toBeCloseTo(1, 2);
    }
    expect(L.nodes[0].id).toBe(HUMAN);
    expect(L.nodes[0].x).toBeCloseTo(cx, 0);
    expect(L.nodes[0].y).toBeCloseTo(cy - ry, 0);
  });

  it('handles 0 and 1 node', () => {
    const empty = layoutGraph({ nodes: [], edges: [], maxEdge: 0, maxTotal: 0, conversations: 0, skipped: 0 });
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);
    const one = layoutGraph(buildGraphData(snap([agent('main', 'lead')], [])));
    expect(one.nodes).toHaveLength(2); // HUMAN + main
    const single = layoutGraph({ ...buildGraphData(snap([], [])), nodes: [{ ...g.nodes[0] }] });
    expect(single.nodes[0].x).toBe(380);
    expect(single.nodes[0].y).toBe(250);
  });

  it('builds edge geometry: trimmed, coloured, weighted and labelled', () => {
    const L = layoutGraph(g, { mode: 'force' });
    const byId = new Map(L.nodes.map((n) => [n.id, n]));
    expect(L.edges).toHaveLength(13);
    const strong = L.edges.find((e) => e.from === 'workbuddy' && e.to === 'studio-dev')!;
    expect(strong.strong).toBe(true);
    expect(strong.color).toBe('var(--accent)');
    expect(strong.width).toBeGreaterThan(4);
    expect(strong.label).toEqual({ x: expect.any(Number), y: expect.any(Number), text: '5' });

    const reverse = L.edges.find((e) => e.from === 'studio-dev' && e.to === 'workbuddy')!;
    expect(reverse.strong).toBe(false);
    expect(reverse.color).toBe('var(--accent)'); // reverse of the strongest pair stays accented (faded)
    expect(reverse.opacity).toBeLessThan(1);
    expect(reverse.label!.text).toBe('3');

    // trimmed segments start/end outside the node circles
    const a = byId.get(strong.from)!;
    const b = byId.get(strong.to)!;
    const dA = Math.hypot(strong.x1 - a.x, strong.y1 - a.y);
    const dB = Math.hypot(strong.x2 - b.x, strong.y2 - b.y);
    expect(dA).toBeGreaterThanOrEqual(a.radius);
    expect(dB).toBeGreaterThanOrEqual(b.radius);

    // a weak 1-count edge has no count bubble and border colour
    const weak = L.edges.find((e) => e.from === 'studio-review' && e.to === HUMAN)!;
    expect(weak.label).toBeNull();
    expect(weak.color).toBe('var(--border2)');
    expect(weak.width).toBeLessThan(strong.width);
  });

  it('puts bidirectional pairs on opposite sides of each other', () => {
    const L = layoutGraph(g, { mode: 'circle' });
    const f = L.edges.find((e) => e.from === 'workbuddy' && e.to === 'studio-dev')!;
    const r = L.edges.find((e) => e.from === 'studio-dev' && e.to === 'workbuddy')!;
    const midF = { x: (f.x1 + f.x2) / 2, y: (f.y1 + f.y2) / 2 };
    const midR = { x: (r.x1 + r.x2) / 2, y: (r.y1 + r.y2) / 2 };
    const sep = Math.hypot(midF.x - midR.x, midF.y - midR.y);
    expect(sep).toBeGreaterThan(5);
  });
});

/* ------------------------------------------------------------------ */
/* pickLatestConvForAgent                                              */
/* ------------------------------------------------------------------ */

describe('pickLatestConvForAgent', () => {
  const conversations = [
    conv({ conv: 'c-old', from: 'main', to: ['dev'], updatedAt: '2026-12-22T04:00:00.000Z' }),
    conv({ conv: 'c-new', from: 'rev', to: ['main'], updatedAt: '2026-12-22T05:00:00.000Z' }),
    conv({ conv: 'c-del', from: 'main', to: ['dev'], status: 'deleted', updatedAt: '2026-12-22T06:00:00.000Z' }),
    conv({ conv: 'c-all', from: 'main', to: [ALL], updatedAt: '2026-12-22T04:30:00.000Z' }),
    conv({ conv: 'c-cand', from: 'main', to: [], toDesc: 'dev', updatedAt: '2026-12-22T07:00:00.000Z' }),
  ];
  const s = snap([agent('main', 'lead'), agent('dev', 'builder'), agent('rev', 'reviewer')], conversations);

  it('picks the newest open conversation involving the agent (sent or received)', () => {
    expect(pickLatestConvForAgent(s, 'dev')!.conv).toBe('c-old'); // c-del is deleted, c-cand is toDesc-only
    expect(pickLatestConvForAgent(s, 'main')!.conv).toBe('c-cand'); // main sent the candidate (newest open one)
    expect(pickLatestConvForAgent(s, 'rev')!.conv).toBe('c-new');
  });

  it('HUMAN is involved when sender or direct/ALL recipient', () => {
    expect(pickLatestConvForAgent(s, HUMAN)!.conv).toBe('c-all');
    const s2 = snap([], [
      conv({ conv: 'h1', from: HUMAN, to: ['dev'], updatedAt: '2026-12-22T04:00:00.000Z' }),
      conv({ conv: 'h2', from: 'main', to: ['dev', HUMAN], updatedAt: '2026-12-22T05:00:00.000Z' }),
    ]);
    expect(pickLatestConvForAgent(s2, HUMAN)!.conv).toBe('h2');
  });

  it('falls back to a deleted conversation when nothing else involves the agent', () => {
    const only = snap([agent('dev', 'builder')], [conv({ conv: 'd1', from: 'dev', to: ['main'], status: 'deleted', updatedAt: '2026-12-22T05:00:00.000Z' })]);
    expect(pickLatestConvForAgent(only, 'dev')!.conv).toBe('d1');
  });

  it('returns null when the agent has no conversations / inputs are empty', () => {
    expect(pickLatestConvForAgent(s, 'nobody')).toBeNull();
    expect(pickLatestConvForAgent(s, '')).toBeNull();
    expect(pickLatestConvForAgent(null, 'main')).toBeNull();
  });

  it('fixture: studio-dev → 25ab, HUMAN → 4069, probe-x → null', () => {
    expect(pickLatestConvForAgent(MOCK_SNAPSHOT, 'studio-dev')!.conv.endsWith('25ab')).toBe(true);
    expect(pickLatestConvForAgent(MOCK_SNAPSHOT, HUMAN)!.conv.endsWith('4069')).toBe(true);
    expect(pickLatestConvForAgent(MOCK_SNAPSHOT, 'probe-x')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

describe('buildTimelineData', () => {
  const agents = [agent('main', 'lead'), agent('dev', 'builder'), agent('rev', 'reviewer')];
  const conversations = [
    conv({
      conv: 'c-1',
      from: 'main',
      to: ['dev'],
      kind: 'task',
      latestVer: 2,
      versions: [ver(1, 'create', 'main', '2026-12-22T04:00:00.000Z'), ver(2, 'revise', 'rev', '2026-12-22T04:10:00.000Z')],
    }),
    conv({
      conv: 'c-2',
      from: 'dev',
      to: ['main'],
      kind: 'report',
      replyTo: 'c-1',
      latestVer: 3,
      versions: [
        ver(1, 'create', 'dev', '2026-12-22T04:20:00.000Z'),
        ver(2, 'delete', 'dev', '2026-12-22T04:30:00.000Z'),
        ver(3, 'restore', 'dev', '2026-12-22T04:40:00.000Z'),
      ],
    }),
    conv({
      conv: 'c-3',
      from: HUMAN,
      to: ['main'],
      kind: 'question',
      replyTo: 'c-2',
      latestVer: 1,
      versions: [ver(1, 'create', null, '2026-12-22T04:50:00.000Z')], // actor missing → conv.from
    }),
    conv({
      conv: 'c-4',
      from: 'main',
      to: ['dev'],
      kind: 'info',
      replyTo: 'missing-conv',
      latestVer: 1,
      versions: [ver(1, 'create', 'ghost', '2026-12-22T05:00:00.000Z')], // unknown actor gets its own lane
    }),
  ];
  const data = buildTimelineData(snap(agents, conversations));

  it('orders lanes lead → builder → reviewer → other → HUMAN and skips unused agents', () => {
    expect(data.lanes.map((l) => l.id)).toEqual(['main', 'dev', 'rev', 'ghost', HUMAN]);
    expect(data.lanes.map((l) => l.role)).toEqual(['lead', 'builder', 'reviewer', 'agent', 'human']);
    expect(data.lanes[4].human).toBe(true);
    expect(data.lanes.map((l) => l.events)).toEqual([1, 3, 1, 1, 1]);
    expect(data.empty).toBe(false);
  });

  it('assigns events to the actor lane with fallbacks and keeps version flags', () => {
    const byId = new Map(data.events.map((e) => [e.id, e]));
    expect(data.events).toHaveLength(7);
    const c3 = byId.get('c-3:1')!;
    expect(c3.actor).toBe(HUMAN);
    expect(c3.laneId).toBe(HUMAN);
    expect(c3.isCreate).toBe(true);
    expect(c3.isLatest).toBe(true);
    expect(c3.kind).toBe('question');
    expect(c3.color).toBe('var(--k-question)');

    const del = byId.get('c-2:2')!;
    expect(del.type).toBe('delete');
    expect(del.deleted).toBe(true);
    expect(del.isLatest).toBe(false);
    expect(del.isCreate).toBe(false);
    const restore = byId.get('c-2:3')!;
    expect(restore.type).toBe('restore');
    expect(restore.isLatest).toBe(true);
    expect(restore.deleted).toBe(false);

    const created = byId.get('c-1:1')!;
    expect(created.laneId).toBe('main');
    expect(byId.get('c-1:2')!.laneId).toBe('rev');
  });

  it('maps time linearly onto x and emits 6 ticks inside the plot', () => {
    expect(data.range.minMs).toBe(Date.parse('2026-12-22T04:00:00.000Z'));
    expect(data.range.maxMs).toBe(Date.parse('2026-12-22T05:00:00.000Z'));
    expect(data.ticks).toHaveLength(6);
    expect(data.ticks[0].ms).toBe(data.range.minMs);
    expect(data.ticks[5].ms).toBe(data.range.maxMs);
    for (const tk of data.ticks) {
      expect(tk.x).toBeGreaterThan(TL_LEFT);
      expect(tk.x).toBeLessThan(TL_RIGHT);
      expect(tk.label).toMatch(/^\d{2}:\d{2}$/);
    }
    const sorted = [...data.events].sort((a, b) => a.tsMs - b.tsMs);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].tsMs > sorted[i - 1].tsMs) expect(sorted[i].x).toBeGreaterThan(sorted[i - 1].x);
    }
  });

  it('stacks same-lane collisions into rows and keeps every point inside the plot', () => {
    const burst = [agent('main', 'lead'), agent('dev', 'builder')];
    const convs: Conversation[] = [];
    for (let i = 0; i < 6; i += 1) {
      convs.push(conv({
        conv: `b-${i}`,
        from: 'main',
        to: ['dev'],
        versions: [ver(1, 'create', 'main', `2026-12-22T04:00:0${i}.000Z`)],
      }));
    }
    convs.push(conv({ conv: 'late', from: 'main', to: ['dev'], versions: [ver(1, 'create', 'main', '2026-12-22T06:00:00.000Z')] }));
    const d = buildTimelineData(snap(burst, convs));
    const mainLane = d.lanes.find((l) => l.id === 'main')!;
    expect(mainLane.depth).toBe(6); // six events within 5s collide → six rows
    const rows = d.events.filter((e) => e.laneId === 'main').map((e) => e.row);
    expect(rows.sort()).toEqual([0, 0, 1, 2, 3, 4, 5]); // the late event reuses row 0
    const totalRows = d.lanes.reduce((n, l) => n + l.depth, 0);
    expect(d.rowHeight).toBeCloseTo((TL_BOTTOM - TL_TOP) / totalRows, 1);
    for (const ev of d.events) {
      expect(ev.y).toBeGreaterThanOrEqual(TL_TOP);
      expect(ev.y).toBeLessThanOrEqual(TL_BOTTOM);
      expect(ev.x).toBeGreaterThanOrEqual(TL_LEFT);
      expect(ev.x).toBeLessThanOrEqual(TL_RIGHT);
    }
    for (const lane of d.lanes) {
      expect(lane.top).toBeGreaterThanOrEqual(TL_TOP);
      expect(lane.bottom).toBeLessThanOrEqual(TL_BOTTOM + 0.01);
      expect(lane.y).toBeCloseTo(lane.top + d.rowHeight / 2, 0); // lane line = primary row
    }
  });

  it('shows labels greedily without overlapping on the same row', () => {
    const burst = [agent('main', 'lead'), agent('dev', 'builder')];
    const at = (sec: number) => new Date(Date.parse('2026-12-22T04:00:00.000Z') + sec * 1000).toISOString();
    const stamps = [0, 8, 16, 24, 245]; // 8s apart → ~19.5px on the x axis (same row, labels collide)
    const convs: Conversation[] = stamps.map((sec, i) => conv({
      conv: `c-1797000000000-a00${i}`,
      from: 'main',
      to: ['dev'],
      versions: [ver(1, 'create', 'main', at(sec))],
    }));
    const d = buildTimelineData(snap(burst, convs));
    const mainLane = d.lanes.find((l) => l.id === 'main')!;
    expect(mainLane.depth).toBe(1); // all five share one row (≥ 16px apart)
    const labelled = d.events.filter((e) => e.showLabel);
    expect(labelled.map((e) => e.ver)).toHaveLength(3); // 1st, 3rd and last fit; 2nd and 4th would overlap
    for (let i = 1; i < labelled.length; i += 1) {
      expect(labelled[i].x - labelled[i - 1].x).toBeGreaterThanOrEqual(28);
    }
    expect(d.events.every((e) => e.label === shortConv(e.conv))).toBe(true);
  });

  it('derives point labels (short conv, latest version suffix, perm)', () => {
    const withPerm = snap([agent('main', 'lead')], [
      conv({
        conv: 'c-1797000000000-abcd',
        from: 'main',
        to: ['dev'],
        kind: 'question',
        perm: { conv: 'c-1797000000000-abcd', scope: 'revise' },
        latestVer: 2,
        versions: [ver(1, 'create', 'main', '2026-12-22T04:00:00.000Z'), ver(2, 'revise', 'main', '2026-12-22T04:01:00.000Z')],
      }),
    ]);
    const d = buildTimelineData(withPerm);
    const labels = d.events.map((e) => e.label).sort();
    expect(labels).toEqual(['abcd perm', 'abcd v2 perm']);
    expect(d.events.find((e) => e.ver === 1)!.showLabel).toBe(true);
  });

  it('links replyTo conversations from the reply create to the target latest event', () => {
    expect(data.links.map((l) => l.id)).toEqual(['c-2-c-1', 'c-3-c-2']);
    const ids = data.links.map((l) => l.toConv);
    expect(ids).toEqual(['c-1', 'c-2']); // c-4 → missing-conv is skipped
    const c2 = data.links.find((l) => l.fromConv === 'c-2')!;
    const c1Latest = data.events.find((e) => e.id === 'c-1:2')!;
    const c2Create = data.events.find((e) => e.id === 'c-2:1')!;
    expect([c2.x1, c2.y1, c2.x2, c2.y2]).toEqual([c2Create.x, c2Create.y, c1Latest.x, c1Latest.y]);
    expect(c2.d.startsWith('M ')).toBe(true);
    expect(c2.d).toContain(' C ');
    expect(c2.color).toBe('var(--info)');
    expect(c2.dashed).toBe(false);

    const c3 = data.links.find((l) => l.fromConv === 'c-3')!;
    expect(c3.toConv).toBe('c-2');
    expect(c3.x2).toBe(data.events.find((e) => e.id === 'c-2:3')!.x); // target's latest version
    expect(c3.dashed).toBe(true); // question reply
  });

  it('handles empty input and single events at the same timestamp', () => {
    expect(buildTimelineData(null).empty).toBe(true);
    expect(buildTimelineData(snap([], [])).lanes).toEqual([]);
    const single = buildTimelineData(snap([agent('main', 'lead')], [
      conv({ conv: 'only', from: 'main', to: ['dev'], versions: [ver(1, 'create', 'main', '2026-12-22T04:00:00.000Z')] }),
    ]));
    expect(single.ticks).toHaveLength(1);
    expect(single.ticks[0].x).toBeCloseTo((TL_LEFT + TL_RIGHT) / 2, 0);
    expect(single.events[0].x).toBeCloseTo((TL_LEFT + TL_RIGHT) / 2, 0);
  });

  it('timelineLinkPath bows same-lane links and follows the vertical direction otherwise', () => {
    const up = timelineLinkPath(300, 300, 310, 120);
    expect(up).toContain('C 300 219');
    expect(up).toContain('310 201');
    const flat = timelineLinkPath(200, 300, 320, 301);
    expect(flat).toContain(' C ');
    expect(flat).not.toBe(up);
    expect(formatClock(Date.parse('2026-12-22T04:05:00.000Z'))).toMatch(/^\d{2}:\d{2}$/);
    expect(formatClock(Date.parse('2026-12-22T04:05:00.000Z'), true)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatClock(NaN)).toBe('');
  });

  it('fixture: 4 lanes, 23 events, 8 stacked rows on the workbuddy burst, 7 reply links', () => {
    const d = buildTimelineData(MOCK_SNAPSHOT);
    expect(d.lanes.map((l) => l.id)).toEqual(['main', 'studio-dev', 'studio-review', 'workbuddy']);
    expect(d.events).toHaveLength(23);
    expect(d.lanes.find((l) => l.id === 'workbuddy')!.depth).toBe(8);
    expect(d.links).toHaveLength(7);
    expect(d.ticks).toHaveLength(6);
    const p = d.events.find((e) => e.id.endsWith('734e:3'))!;
    expect(p.type).toBe('revise');
    expect(p.laneId).toBe('main');
    expect(p.label).toBe('734e v3');
    expect(d.events.find((e) => e.id.endsWith('4069:1'))!.label).toBe('4069 perm');
    for (const ev of d.events) {
      expect(ev.x).toBeGreaterThanOrEqual(TL_LEFT);
      expect(ev.x).toBeLessThanOrEqual(TL_RIGHT);
      expect(ev.y).toBeGreaterThanOrEqual(TL_TOP);
      expect(ev.y).toBeLessThanOrEqual(TL_BOTTOM);
    }
  });
});

describe('zoomViewBox', () => {
  it('returns the full viewBox at zoom 1 and a clamped crop when zoomed', () => {
    expect(zoomViewBox(1, 100, 100)).toBe('0 0 760 520');
    expect(zoomViewBox(0.5, 100, 100)).toBe('0 0 760 520');
    expect(zoomViewBox(2, 380, 260)).toBe('190 130 380 260');
    // clamped to the canvas edges
    expect(zoomViewBox(2, 0, 0)).toBe('0 0 380 260');
    expect(zoomViewBox(2, 760, 520)).toBe('380 260 380 260');
    expect(zoomViewBox(Number.NaN, 380, 260)).toBe('0 0 760 520');
  });
});

/* ------------------------------------------------------------------ */
/* Mail: window state                                                  */
/* ------------------------------------------------------------------ */

describe('mail window helpers', () => {
  it('fromWindow normalizes defaults', () => {
    const s = fromWindow(win({ total: 10, end: 10, text: 'hello', remaining: 0 }));
    expect(s).toEqual({
      conv: 'c-1', ver: 1, latestVer: 1, versions: 1, subject: 'subj', type: 'create', text: 'hello',
      start: 0, end: 10, total: 10, remaining: 0, next: null, deleted: false, perm: false,
    });
    const odd = fromWindow({ ...win(), start: -3, end: -1, total: -5, next: { from: NaN, to: NaN } });
    expect([odd.start, odd.end, odd.total, odd.remaining, odd.next]).toEqual([0, 0, 0, 0, null]);
  });

  it('rangeForInitial / rangeForNext / windowHasMore', () => {
    expect(rangeForInitial()).toBe(`0-${MAIL_PAGE_SIZE}`);
    expect(rangeForInitial(100)).toBe('0-300');
    expect(rangeForInitial(600)).toBe('0-600');

    const w = fromWindow(win({ total: 1000, end: 300, remaining: 700, next: { from: 300, to: 600 } }));
    expect(windowHasMore(w)).toBe(true);
    expect(rangeForNext(w)).toBe('300-600');

    const noNext = fromWindow(win({ total: 420, end: 300, remaining: 120, next: null }));
    expect(rangeForNext(noNext)).toBe('300-420'); // clamped to total

    const done = fromWindow(win({ total: 300, end: 300, remaining: 0, next: null }));
    expect(windowHasMore(done)).toBe(false);
    expect(rangeForNext(done)).toBeNull();
  });

  it('mergeWindow appends only the unseen tail of an overlapping window', () => {
    const first = fromWindow(win({ total: 10, start: 0, end: 4, text: 'abcd', remaining: 6, next: { from: 4, to: 7 } }));
    const resp = win({ total: 10, start: 2, end: 7, text: 'cdefg', overlap: 2, remaining: 3, next: { from: 7, to: 10 } });
    const merged = mergeWindow(first, resp);
    expect(merged.text).toBe('abcdefg');
    expect(merged.start).toBe(0);
    expect(merged.end).toBe(7);
    expect(merged.total).toBe(10);
    expect(merged.remaining).toBe(3);
    expect(merged.next).toEqual({ from: 7, to: 10 });
  });

  it('mergeWindow is code-point aware (emoji survive the overlap)', () => {
    // "a😀b😀c😀d" → 7 code points, 10 UTF-16 units
    const first = fromWindow(win({ total: 7, start: 0, end: 4, text: 'a😀b😀' }));
    const resp = win({ total: 7, start: 2, end: 7, text: 'b😀c😀d', overlap: 2, remaining: 0, next: null });
    const merged = mergeWindow(first, resp);
    expect(merged.text).toBe('a😀b😀c😀d');
    expect(Array.from(merged.text)).toHaveLength(7);
    expect(merged.end).toBe(7);
  });

  it('mergeWindow replaces on restart / other version / other conv and keeps text for nested windows', () => {
    const first = fromWindow(win({ total: 10, start: 0, end: 4, text: 'abcd', next: { from: 4, to: 10 } }));
    const restarted = mergeWindow(first, win({ total: 10, start: 0, end: 10, text: '0123456789', remaining: 0 }));
    expect(restarted.text).toBe('0123456789');
    expect(restarted.end).toBe(10);

    const otherVer = mergeWindow(first, win({ ver: 2, latestVer: 2, total: 3, start: 0, end: 3, text: 'xyz' }));
    expect(otherVer.text).toBe('xyz');
    expect(otherVer.ver).toBe(2);
    expect(otherVer.start).toBe(0);

    const otherConv = mergeWindow(first, win({ conv: 'c-2', total: 2, start: 0, end: 2, text: 'zz' }));
    expect(otherConv.conv).toBe('c-2');
    expect(otherConv.text).toBe('zz');

    const nested = mergeWindow(first, win({ total: 10, start: 1, end: 3, text: 'bc', overlap: 1, next: { from: 4, to: 10 }, remaining: 6 }));
    expect(nested.text).toBe('abcd'); // nothing new appended
    expect(nested.end).toBe(4);

    expect(mergeWindow(null, win({ total: 2, start: 0, end: 2, text: 'hi' })).text).toBe('hi');
  });
});

/* ------------------------------------------------------------------ */
/* Mail: body + diff formatting                                        */
/* ------------------------------------------------------------------ */

describe('parseBody + tokenizeInline', () => {
  it('splits lead, paragraphs and numbered items, dropping blank lines', () => {
    const body = '结论：通过。\r\n\r\n细节：\n1) 第一条\n2. 第二条\n\n最后一段  \n';
    const p = parseBody(body);
    expect(p.lead).toBe('结论：通过。');
    expect(p.lines).toEqual([
      { type: 'p', text: '细节：' },
      { type: 'item', num: '1)', text: '第一条' },
      { type: 'item', num: '2.', text: '第二条' },
      { type: 'p', text: '最后一段' },
    ]);
  });

  it('handles empty bodies and single-line bodies', () => {
    expect(parseBody('')).toEqual({ lead: null, lines: [] });
    expect(parseBody('   \n\n  ')).toEqual({ lead: null, lines: [] });
    expect(parseBody('only line')).toEqual({ lead: 'only line', lines: [] });
  });

  it('tokenizes inline `code` spans and tolerates stray backticks', () => {
    expect(tokenizeInline('run `bridge show --full` now')).toEqual([
      { type: 'text', value: 'run ' },
      { type: 'code', value: 'bridge show --full' },
      { type: 'text', value: ' now' },
    ]);
    expect(tokenizeInline('`a` and `b`')).toEqual([
      { type: 'code', value: 'a' },
      { type: 'text', value: ' and ' },
      { type: 'code', value: 'b' },
    ]);
    expect(tokenizeInline('plain text')).toEqual([{ type: 'text', value: 'plain text' }]);
    expect(tokenizeInline('stray ` tick')).toEqual([{ type: 'text', value: 'stray ` tick' }]);
    expect(tokenizeInline('empty `` code')).toEqual([
      { type: 'text', value: 'empty `` code' },
    ]);
    expect(tokenizeInline('')).toEqual([]);
  });
});

describe('diff formatting', () => {
  const result: DiffResult = {
    conv: 'c-1',
    a: 1,
    b: 2,
    changes: [
      { field: 'subject', from: 'old', to: 'new' },
      { field: 'to', from: ['dev'], to: ['dev', 'rev'] },
      { field: 'priority', from: 'normal', to: null },
    ],
    bodyChanged: true,
    bodyDiff: [
      { op: ' ', line: 'same' },
      { op: '-', line: 'old line' },
      { op: '+', line: 'new line' },
    ],
  };

  it('flattens field changes and body diff lines into classes', () => {
    const view = buildDiffView(result);
    expect(view.identical).toBe(false);
    expect(view.bodyChanged).toBe(true);
    expect(view.changesCount).toBe(3);
    expect(view.lines.map((l) => `${l.cls}|${l.text}`)).toEqual([
      'dh|subject',
      'del|- subject: old',
      'add|+ subject: new',
      'dh|to',
      'del|- to: dev',
      'add|+ to: dev, rev',
      'dh|priority',
      'del|- priority: normal',
      'add|+ priority: (none)',
      'dh|body',
      'ctx|  same',
      'del|- old line',
      'add|+ new line',
    ]);
  });

  it('reports identical results and body-changed-only results', () => {
    const same = buildDiffView({ ...result, changes: [], bodyChanged: false, bodyDiff: [] });
    expect(same.identical).toBe(true);
    expect(same.lines).toEqual([]);

    const bodyOnly = buildDiffView({ ...result, changes: [], bodyChanged: true, bodyDiff: [] });
    expect(bodyOnly.identical).toBe(false);
    expect(bodyOnly.lines).toEqual([{ cls: 'dh', text: 'body' }]);
  });

  it('formatDiffValue handles null, arrays, empty strings and numbers', () => {
    expect(formatDiffValue(null)).toBe('(none)');
    expect(formatDiffValue(undefined)).toBe('(none)');
    expect(formatDiffValue([])).toBe('(none)');
    expect(formatDiffValue(['a', 'b'])).toBe('a, b');
    expect(formatDiffValue('')).toBe('""');
    expect(formatDiffValue('x')).toBe('x');
    expect(formatDiffValue(3)).toBe('3');
    expect(formatDiffValue(false)).toBe('false');
    expect(formatDiffValue({ k: 1 })).toBe('{"k":1}');
  });
});

/* ------------------------------------------------------------------ */
/* WindowTextState smoke check (shape used by MailView)                */
/* ------------------------------------------------------------------ */

describe('WindowTextState contract', () => {
  it('keeps metadata from the previous state when merging', () => {
    const prev: WindowTextState = fromWindow(win({ ver: 2, latestVer: 3, versions: 3, total: 100, end: 50, text: 'x'.repeat(50), next: { from: 50, to: 100 }, subject: 'S' }));
    const merged = mergeWindow(prev, win({ ver: 2, latestVer: 4, versions: 4, total: 101, start: 30, end: 101, text: 'x'.repeat(71), overlap: 20, remaining: 0, next: null, subject: 'S' }));
    expect(merged.text).toHaveLength(101);
    expect(merged.latestVer).toBe(4);
    expect(merged.end).toBe(101);
    expect(windowHasMore(merged)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Scope filtering (time range + project + agent) + view keys          */
/* ------------------------------------------------------------------ */

describe('canvas scope helpers', () => {
  const nowMs = Date.parse('2026-12-22T12:00:00.000Z');
  const convs = [
    conv({ conv: 'old-studio', project: 'studio', from: 'main', to: ['dev'], createdAt: '2026-12-20T12:00:00.000Z', updatedAt: '2026-12-20T12:00:00.000Z', versions: [ver(1, 'create', 'main', '2026-12-20T12:00:00.000Z')] }),
    conv({ conv: 'new-studio', project: 'studio', branch: 'b1', from: 'main', to: ['dev'], updatedAt: '2026-12-22T11:00:00.000Z' }),
    conv({ conv: 'new-bridge', project: 'agent-bridge', from: 'dev', to: [HUMAN], updatedAt: '2026-12-22T11:30:00.000Z' }),
  ];

  it('filters by rolling time range, project and agent independently and combined', () => {
    const day = filterConversationsByScope(convs, { range: '24h', project: '' }, nowMs);
    expect(day.map((c) => c.conv)).toEqual(['new-studio', 'new-bridge']);

    const proj = filterConversationsByScope(convs, { range: 'all', project: 'studio' }, nowMs);
    expect(proj).toHaveLength(2);

    const combo = filterConversationsByScope(convs, { range: '24h', project: 'studio' }, nowMs);
    expect(combo.map((c) => c.conv)).toEqual(['new-studio']);

    const agent = filterConversationsByScope(convs, { range: 'all', project: '', agent: 'main' }, nowMs);
    expect(agent.map((c) => c.conv)).toEqual(['old-studio', 'new-studio']);

    const human = filterConversationsByScope(convs, { range: 'all', project: '', agent: HUMAN }, nowMs);
    expect(human.map((c) => c.conv)).toEqual(['new-bridge']);

    expect(scopeSnapshot(null, { range: 'all', project: '' })).toBeNull();
    const snapObj = snap([], convs);
    expect(scopeSnapshot(snapObj, { range: 'all', project: '' }, nowMs)).toBe(snapObj);
    expect(scopeSnapshot(snapObj, { range: '24h', project: '' }, nowMs)!.conversations).toHaveLength(2);
    expect(listProjectNames(convs)).toEqual(['agent-bridge', 'studio']);
  });

  it('round-trips scope view keys (`graph:<query>`, `timeline:<query>`)', () => {
    const scope = { range: '7d' as const, project: 'agent-bridge', agent: 'studio-dev' };
    const key = canvasViewKey('graph', scope);
    expect(key).toBe('graph:range=7d&project=agent-bridge&agent=studio-dev');
    expect(scopeFromCanvasViewKey(key, 'graph')).toEqual(scope);
    expect(canvasViewKey('timeline', { range: 'all', project: '' })).toBe('timeline');
    expect(scopeFromCanvasViewKey('timeline', 'timeline')).toEqual({ range: 'all', project: '' });
    expect(parseCanvasScopeQuery('?range=bogus&project=x').range).toBe('all');
    expect(parseCanvasScopeQuery('range=3d').range).toBe('3d');
  });
});

/* ------------------------------------------------------------------ */
/* Ego graph + curved edges                                            */
/* ------------------------------------------------------------------ */

describe('egoGraphData and curved geometry', () => {
  const g = buildGraphData(MOCK_SNAPSHOT);

  it('keeps the center agent and its 1-hop neighbours plus inner edges', () => {
    const ego = egoGraphData(g, 'workbuddy');
    const ids = new Set(ego.nodes.map((n) => n.id));
    expect(ids.has('workbuddy')).toBe(true);
    expect(ids.size).toBeLessThan(g.nodes.length);
    expect(ego.edges.every((e) => ids.has(e.from) && ids.has(e.to))).toBe(true);
    expect(ego.edges.some((e) => e.from === 'workbuddy' || e.to === 'workbuddy')).toBe(true);
    expect(egoGraphData(g, '')).toBe(g);
    expect(egoGraphData(g, 'no-such-agent').edges).toEqual([]);
  });

  it('curves A→B and B→A to opposite sides of the chord and trims endpoints', () => {
    const a = { x: 100, y: 100, radius: 25 };
    const b = { x: 300, y: 160, radius: 30 };
    const f = buildCurvedEdgePath(a, b, { bend: 40 });
    const r = buildCurvedEdgePath(b, a, { bend: 40 });
    // cross product sign of chord vs (control - mid) flips between forward and reverse
    // side relative to the fixed chord AB must flip between the two directions
    const crossF = (b.x - a.x) * (f.qy - 130) - (b.y - a.y) * (f.qx - 200);
    const crossR = (b.x - a.x) * (r.qy - 130) - (b.y - a.y) * (r.qx - 200);
    expect(crossF * crossR).toBeLessThan(0);
    expect(Math.hypot(f.x1 - a.x, f.y1 - a.y)).toBeGreaterThanOrEqual(a.radius);
    expect(Math.hypot(f.x2 - b.x, f.y2 - b.y)).toBeGreaterThanOrEqual(b.radius);
    expect(f.d.startsWith('M ')).toBe(true);
    expect(f.d).toContain(' Q ');

    const edges = recomputeGraphEdges(
      layoutGraph(g, { mode: 'circle' }).nodes,
      g.edges,
    );
    expect(edges).toHaveLength(g.edges.length);
    expect(edges.every((e) => e.d.includes('Q'))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Timeline `even` spacing                                             */
/* ------------------------------------------------------------------ */

describe('buildTimelineData even spacing', () => {
  it('spreads a dense burst evenly by chronological order instead of piling into rows', () => {
    const agents = [agent('main', 'lead'), agent('dev', 'builder')];
    const convs: Conversation[] = [];
    // real-world shape: a 16-message burst inside 20s plus 4 follow-ups over the next hour
    for (let i = 0; i < 20; i += 1) {
      const offsetMs = i < 16 ? i * 1200 : 3600_000 + (i - 16) * 600_000;
      const ts = new Date(Date.parse('2026-12-22T04:00:00.000Z') + offsetMs).toISOString();
      convs.push(conv({ conv: `c-17970000000${String(i).padStart(2, '0')}-e${i}`, from: 'main', to: ['dev'], createdAt: ts, updatedAt: ts, versions: [ver(1, 'create', 'main', ts)] }));
    }
    const timeMode = buildTimelineData(snap(agents, convs), { spacing: 'time' });
    const evenMode = buildTimelineData(snap(agents, convs), { spacing: 'even' });
    const mainTime = timeMode.lanes.find((l) => l.id === 'main')!;
    const mainEven = evenMode.lanes.find((l) => l.id === 'main')!;
    expect(timeMode.spacing).toBe('time');
    expect(evenMode.spacing).toBe('even');
    expect(mainEven.depth).toBeLessThan(mainTime.depth);
    expect(mainEven.depth).toBe(1);

    // evenly spaced by sequence across the visible plot width (first at left+pad, last at right-pad)
    const ordered = evenMode.events.slice().sort((a, b) => a.tsMs - b.tsMs);
    expect(ordered[0].x).toBeCloseTo(TL_LEFT + 8, 1);
    expect(ordered[ordered.length - 1].x).toBeCloseTo(TL_RIGHT - 8, 1);
    const step0 = ordered[1].x - ordered[0].x;
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i].x - ordered[i - 1].x).toBeCloseTo(step0, 0);
    }
    expect(evenMode.ticks).toHaveLength(6);
    for (const tk of evenMode.ticks) expect(tk.label).toMatch(/^\d{2}:\d{2}$/);
    expect(evenMode.contentRight).toBe(TL_RIGHT);
  });
});
