import { describe, expect, it } from 'vitest';
import type { Agent, Conversation, Read, Snapshot } from '../../../api/types';
import {
  HUMAN_CODE,
  agentAvatarClass,
  agentCounts,
  agentInitials,
  agentPlatforms,
  agentRoles,
  buildAgentRows,
  groupAgentRowsByPlatform,
  normalizePlatform,
  conversationsOfAgent,
  humanRow,
  isRetiredStatus,
  latestConvOfAgent,
  peerBarPct,
  topPeers,
} from '../agentsModel';

const TS = '2026-12-22T08:00:00.000Z';

function agent(over: Partial<Agent> & { code: string }): Agent {
  return {
    name: over.code,
    runtime: 'codex',
    model: '',
    role: 'builder',
    scopes: [],
    manager: null,
    status: 'active',
    registeredAt: TS,
    lastSeenAt: TS,
    ...over,
  };
}

function conv(over: Partial<Conversation> & { conv: string }): Conversation {
  return {
    owner: 'main',
    project: 'studio',
    branch: 'gui',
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
    versions: [],
    ...over,
  };
}

function read(convId: string, ver: number, who: string): Read {
  return { conv: convId, ver, agent: who, ts: TS };
}

/* ------------------------------------------------------------------ */

describe('agentInitials', () => {
  it('HUMAN is always HU', () => {
    expect(agentInitials('HUMAN', 'HUMAN')).toBe('HU');
    expect(agentInitials('human', 'HUMAN')).toBe('HU');
  });

  it('multi-word / hyphen / camelCase names → first letters', () => {
    expect(agentInitials('Studio Dev', 'studio-dev')).toBe('SD');
    expect(agentInitials('Studio Review')).toBe('SR');
    expect(agentInitials('WorkBuddy')).toBe('WB');
    expect(agentInitials('probe-x')).toBe('PX');
    expect(agentInitials('gui-back')).toBe('GB');
    expect(agentInitials('Main Agent')).toBe('MA');
    expect(agentInitials('studio_dev')).toBe('SD');
  });

  it('single word → first two characters, uppercase', () => {
    expect(agentInitials('main')).toBe('MA');
    expect(agentInitials('')).toBe('?');
    expect(agentInitials(null, 'workbuddy')).toBe('WO');
    expect(agentInitials('x')).toBe('X');
  });
});

describe('status helpers', () => {
  it('isRetiredStatus covers retired + done', () => {
    expect(isRetiredStatus('retired')).toBe(true);
    expect(isRetiredStatus('done')).toBe(true);
    expect(isRetiredStatus('active')).toBe(false);
    expect(isRetiredStatus('')).toBe(false);
  });

  it('agentAvatarClass maps statuses to dot modifier classes', () => {
    expect(agentAvatarClass('active')).toBe('');
    expect(agentAvatarClass('idle')).toBe('idle');
    expect(agentAvatarClass('blocked')).toBe('blocked');
    expect(agentAvatarClass('retired')).toBe('retired');
    expect(agentAvatarClass('done')).toBe('retired');
  });
});

describe('counts / peers / latest conversation', () => {
  const convs: Conversation[] = [
    conv({ conv: 'c1', from: 'studio-dev', to: ['workbuddy'], updatedAt: '2026-12-22T09:00:00.000Z' }),
    conv({ conv: 'c2', from: 'workbuddy', to: ['studio-dev'], latestVer: 2, updatedAt: '2026-12-22T10:00:00.000Z' }),
    conv({ conv: 'c3', from: 'main', to: ['HUMAN', 'studio-dev'], updatedAt: '2026-12-22T11:00:00.000Z' }),
    conv({ conv: 'c4', from: 'HUMAN', to: ['ALL'], updatedAt: '2026-12-22T06:00:00.000Z' }),
    conv({ conv: 'c5', from: 'main', to: ['HUMAN'], status: 'deleted', updatedAt: '2026-12-22T12:00:00.000Z' }),
    conv({ conv: 'c6', from: 'studio-dev', to: ['main'], updatedAt: '2026-12-22T05:00:00.000Z' }),
  ];
  const reads: Read[] = [
    read('c2', 2, 'studio-dev'), // studio-dev read c2 at latest
    read('c4', 1, 'HUMAN'), // HUMAN read the ALL broadcast
  ];
  const snap: Pick<Snapshot, 'conversations' | 'reads'> = { conversations: convs, reads };

  it('agentCounts: unread / sent / received', () => {
    // studio-dev: sent c1, c6; received c2 (latest 2, read v2 → 0 unread), c3 (unread)
    expect(agentCounts(snap, 'studio-dev')).toEqual({ sent: 2, received: 2, unread: 1 });
    // workbuddy: sent c2; received c1 (unread)
    expect(agentCounts(snap, 'workbuddy')).toEqual({ sent: 1, received: 1, unread: 1 });
    // HUMAN: sent c4; received c3 (unread), c4 (ALL, read → not unread), c5 (deleted → not unread)
    expect(agentCounts(snap, 'HUMAN')).toEqual({ sent: 1, received: 3, unread: 1 });
    // unknown agent → zeros
    expect(agentCounts(snap, 'nobody')).toEqual({ sent: 0, received: 0, unread: 0 });
  });

  it('latestConvOfAgent ignores deleted conversations', () => {
    // c5 (deleted, 12:00) is newest for HUMAN but skipped → c3
    expect(latestConvOfAgent(snap, 'HUMAN')).toBe('c3');
    expect(latestConvOfAgent(snap, 'studio-dev')).toBe('c3');
    expect(latestConvOfAgent(snap, 'workbuddy')).toBe('c2');
    expect(latestConvOfAgent(snap, 'nobody')).toBeNull();
    expect(latestConvOfAgent(null, 'main')).toBeNull();
  });

  it('conversationsOfAgent: sender or recipient (HUMAN also ALL / owned)', () => {
    expect(conversationsOfAgent(snap, 'studio-dev').map((c) => c.conv)).toEqual(['c1', 'c2', 'c3', 'c6']);
    expect(conversationsOfAgent(snap, 'HUMAN').map((c) => c.conv)).toEqual(['c3', 'c4', 'c5']);
  });

  it('topPeers counts each other participant once per conversation, sorted desc then name', () => {
    // studio-dev talks to: c1 → workbuddy; c2 → workbuddy; c3 → main; c6 → main
    expect(topPeers(snap, 'studio-dev')).toEqual([
      { peer: 'main', count: 2 },
      { peer: 'workbuddy', count: 2 },
    ]);
    // HUMAN: c3 → main; c4 from HUMAN to ALL → ignored; c5 (deleted) → main; c2 is not addressed to HUMAN
    expect(topPeers(snap, 'HUMAN')).toEqual([{ peer: 'main', count: 2 }]);
    expect(topPeers(snap, 'studio-dev', 1)).toEqual([{ peer: 'main', count: 2 }]);
    expect(topPeers(snap, 'nobody')).toEqual([]);
    expect(topPeers(null, 'main')).toEqual([]);
  });

  it('topPeers ignores ALL broadcasts as peers', () => {
    const s = { conversations: [conv({ conv: 'x', from: 'main', to: ['ALL', 'studio-dev'] })] };
    expect(topPeers(s, 'main')).toEqual([{ peer: 'studio-dev', count: 1 }]);
    expect(topPeers(s, 'studio-dev')).toEqual([{ peer: 'main', count: 1 }]);
  });

  it('peerBarPct normalizes to the max and clamps', () => {
    expect(peerBarPct(10, 10)).toBe(100);
    expect(peerBarPct(5, 10)).toBe(50);
    expect(peerBarPct(3, 10)).toBe(30);
    expect(peerBarPct(0, 10)).toBe(0);
    expect(peerBarPct(5, 0)).toBe(0);
    expect(peerBarPct(15, 10)).toBe(100);
    expect(peerBarPct(-1, 10)).toBe(0);
    expect(peerBarPct(Number.NaN, 10)).toBe(0);
  });
});

describe('buildAgentRows', () => {
  const agents: Agent[] = [
    agent({ code: 'main', name: 'Main Agent', role: 'lead', status: 'active' }),
    agent({ code: 'studio-dev', name: 'Studio Dev', role: 'builder', manager: 'main', scopes: ['studio'], runtime: 'codex' }),
    agent({ code: 'workbuddy', name: 'WorkBuddy', role: 'reviewer', status: 'idle' }),
    agent({ code: 'probe-x', name: 'probe-x', role: '', status: 'retired' }),
  ];
  const convs: Conversation[] = [
    conv({ conv: 'c1', from: 'main', to: ['studio-dev'], updatedAt: '2026-12-22T09:00:00.000Z' }),
    conv({ conv: 'c2', from: 'studio-dev', to: ['HUMAN'], updatedAt: '2026-12-22T10:00:00.000Z' }),
    conv({ conv: 'c3', from: 'workbuddy', to: ['main'], updatedAt: '2026-12-22T08:00:00.000Z' }),
    conv({ conv: 'c4', from: 'HUMAN', to: ['studio-dev'], updatedAt: '2026-12-22T11:00:00.000Z' }),
  ];
  const snap = { conversations: convs, reads: [] as Read[], agents };

  it('orders active agents in snapshot order, then HUMAN, then retired', () => {
    const rows = buildAgentRows(snap);
    expect(rows.map((r) => r.code)).toEqual(['main', 'studio-dev', 'workbuddy', HUMAN_CODE, 'probe-x']);
    expect(rows.filter((r) => r.retired).map((r) => r.code)).toEqual(['probe-x']);
    expect(rows.find((r) => r.human)?.name).toBe('HUMAN');
    expect(rows.find((r) => r.human)?.role).toBe('human');
    expect(rows.find((r) => r.human)?.initials).toBe('HU');
  });

  it('fills counts, latest conv, peers and initials per row', () => {
    const rows = buildAgentRows(snap);
    const dev = rows.find((r) => r.code === 'studio-dev')!;
    expect(dev.initials).toBe('SD');
    expect(dev.manager).toBe('main');
    expect(dev.scopes).toEqual(['studio']);
    expect(dev.sent).toBe(1); // c2
    expect(dev.received).toBe(2); // c1, c4
    expect(dev.unread).toBe(2); // c1, c4 (no reads)
    expect(dev.latestConv).toBe('c4'); // 11:00
    // studio-dev: c1 ← main, c2 → HUMAN, c4 ← HUMAN
    expect(dev.peers).toEqual([{ peer: 'HUMAN', count: 2 }, { peer: 'main', count: 1 }]);

    const human = rows.find((r) => r.human)!;
    expect(human.unread).toBe(1); // c2
    expect(human.sent).toBe(1); // c4
    expect(human.received).toBe(1); // c2
    expect(human.latestConv).toBe('c4');
    // c2: studio-dev → HUMAN; c4: HUMAN → studio-dev
    expect(human.peers).toEqual([{ peer: 'studio-dev', count: 2 }]);

    const retired = rows.find((r) => r.code === 'probe-x')!;
    expect(retired.retired).toBe(true);
    expect(retired.initials).toBe('PX');
    expect(retired.peers).toEqual([]);
    expect(retired.unread).toBe(0);
  });

  it('handles empty snapshot and a legacy snapshot HUMAN entry', () => {
    expect(buildAgentRows(null).map((r) => r.code)).toEqual(['HUMAN']);
    const rows = buildAgentRows({ conversations: [], reads: [], agents: [agent({ code: 'HUMAN', name: 'Human' }), agent({ code: 'a' })] });
    expect(rows.map((r) => r.code)).toEqual(['a', 'HUMAN']);
    expect(rows.find((r) => r.code === 'HUMAN')?.human).toBe(true);
  });

  it('humanRow alone has zero counts without conversations', () => {
    const h = humanRow(null);
    expect(h.code).toBe('HUMAN');
    expect(h.human).toBe(true);
    expect(h.retired).toBe(false);
    expect(h.unread + h.sent + h.received).toBe(0);
    expect(h.latestConv).toBeNull();
  });

  it('agentRoles maps codes → roles (+ HUMAN), skipping empty roles', () => {
    expect(agentRoles(snap)).toEqual({ main: 'lead', 'studio-dev': 'builder', workbuddy: 'reviewer', HUMAN: 'human' });
    expect(agentRoles(null)).toEqual({ HUMAN: 'human' });
  });
});

describe('platform classification', () => {
  it('normalizePlatform / agentPlatforms / groupAgentRowsByPlatform', () => {
    expect(normalizePlatform(' Codex ')).toBe('codex');
    expect(normalizePlatform('bad platform!')).toBe('');
    expect(normalizePlatform('')).toBe('');
    const agents: Agent[] = [
      agent({ code: 'a1', platform: 'codex' }),
      agent({ code: 'a2', platform: 'claude-code', runtime: '' }),
      agent({ code: 'a3', platform: '', runtime: 'workbuddy' }),
      agent({ code: 'a4', platform: '', runtime: '' }),
      agent({ code: 'a5', platform: 'codex' }),
    ];
    const s = { conversations: [], reads: [] as Read[], agents };
    expect(agentPlatforms(s)).toEqual({ a1: 'codex', a2: 'claude-code', a3: 'workbuddy', a5: 'codex' });
    const rows = buildAgentRows(s);
    const groups = groupAgentRowsByPlatform(rows);
    expect(groups.map((g) => [g.platform, g.rows.length])).toEqual([
      ['codex', 2],
      ['claude-code', 1],
      ['workbuddy', 1],
      ['', 2],
    ]);
    expect(groups[0].rows.map((r) => r.code)).toEqual(['a1', 'a5']);
    expect(groups[3].rows.some((r) => r.code === 'HUMAN')).toBe(true);
    expect(groups[3].rows.some((r) => r.code === 'a4')).toBe(true);
  });
});
