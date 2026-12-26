import { describe, expect, it } from 'vitest';
import type { Conversation, Snapshot, VersionInfo } from '../../../api/types';
import { buildThreadChain, threadCardTitle } from '../threadChain';
import { describeTab } from '../../../core/appStore';
import { pickTriggerItemForConv, shouldShowTriggerBadge } from '../../trigger/triggerStore';
import {
  chipCounts,
  isSentByPerspective,
  isToPerspective,
  matchesChip,
  unreadForPerspective,
} from '../../sidebar/inboxModel';

function ver(n: number, ts: string): VersionInfo {
  return { ver: n, ts, type: 'create', actor: { name: 'a', kind: 'agent' }, chars: 5, subject: '', deleted: false };
}

function conv(over: Partial<Conversation> & { conv: string }): Conversation {
  const ts = '2026-12-26T10:00:00.000Z';
  return {
    owner: 'main', project: 'p', branch: 'b', task: 't', subject: `主题-${over.conv}`,
    from: 'main', to: ['workbuddy'], toDesc: null, replyTo: null, kind: 'task',
    priority: 'normal', status: 'open', latestVer: 1, createdAt: ts, updatedAt: ts,
    readBy: [], acl: { owner: 'main', manager: null, revise: ['HUMAN'], delete: ['HUMAN'] },
    versions: [ver(1, ts)], ...over,
  };
}

describe('buildThreadChain & threadCardTitle', () => {
  it('walks replyTo to root and gathers the whole back-and-forth chain chronologically', () => {
    const list = [
      conv({ conv: 'root', from: 'HUMAN', to: ['workbuddy'], subject: '帮我报个菜名', createdAt: '2026-12-26T10:00:00Z' }),
      conv({ conv: 'r1', replyTo: 'root', from: 'workbuddy', to: ['HUMAN'], subject: '回信：白菜萝卜', createdAt: '2026-12-26T10:05:00Z' }),
      conv({ conv: 'r2', replyTo: 'r1', from: 'HUMAN', to: ['workbuddy'], subject: '再来一个' , createdAt: '2026-12-26T10:10:00Z' }),
      conv({ conv: 'other', subject: '无关邮件' }),
    ];
    // jump from deepest r2 finds root + r1 + r2 (not unrelated 'other')
    const chain = buildThreadChain(list, 'r2');
    expect(chain.convs.map((c) => c.conv)).toEqual(['root', 'r1', 'r2']);
    expect(chain.total).toBe(3);
    expect(threadCardTitle(chain.convs[0])).toBe('帮我报个菜名');
  });
});

describe('describeTab subject titles', () => {
  it('uses short subject for mail tabs when snapshot provides it and falls back to short code', () => {
    const longSub = '这是一封标题特别特别特别长的邮件标签测试';
    const c = conv({ conv: 'c-1797000000000-abcd', subject: longSub });
    const snap: Snapshot = { schemaVersion: 1, generatedAt: '', agents: [], conversations: [c], reads: [], perms: [] };
    const d = describeTab(`mail:${c.conv}`, snap);
    expect(d.title).toBe(`${longSub.slice(0, 13)}…`);
    expect(d.icon).toBe('mail');
    expect(describeTab('mail:c-nonexistent-zzzz', snap).title).toContain('zzzz');
  });
});

describe('inbox perspective sender/recipient/unread separation', () => {
  const convs = [
    conv({ conv: 'to-wb', from: 'main', to: ['workbuddy'], latestVer: 2 }),
    conv({ conv: 'to-human', from: 'workbuddy', to: ['HUMAN'], latestVer: 1 }),
    conv({ conv: 'from-wb', from: 'workbuddy', to: ['main'] }),
  ];
  const reads = [{ conv: 'to-wb', agent: 'workbuddy', ver: 1, ts: '' }, { conv: 'to-human', agent: 'HUMAN', ver: 0, ts: '' }] as never;

  it('follows ctx.perspective for unread / recipient (to) / sender (from)', () => {
    const ctxWb = { perspective: 'workbuddy', reads };
    expect(unreadForPerspective(convs[0], ctxWb)).toBe(true); // workbuddy read v1, latest v2
    expect(isToPerspective(convs[0], ctxWb)).toBe(true);
    expect(isSentByPerspective(convs[0], ctxWb)).toBe(false);
    expect(isToPerspective(convs[1], ctxWb)).toBe(false); // addressed to HUMAN, not workbuddy
    expect(unreadForPerspective(convs[1], { perspective: 'HUMAN', reads })).toBe(true);

    const c = { perspective: 'workbuddy', reads };
    expect(chipCounts({ conversations: convs }, c).toMe).toBe(1);
    expect(chipCounts({ conversations: convs }, c).sent).toBe(2);
    expect(matchesChip(convs[0], 'unread', c)).toBe(true);
  });
});

describe('pickTriggerItemForConv', () => {
  it('prefers current ver and non-superseded records over stale failures', () => {
    const items = [
      { conv: 'c1', ver: 1, status: 'failed', updatedAt: 10 },
      { conv: 'c1', ver: 2, status: 'done', updatedAt: 20 },
      { conv: 'c1', ver: 1, status: 'superseded', updatedAt: 30 },
    ] as never;
    expect(pickTriggerItemForConv(items, 'c1', 2)?.status).toBe('done');
    expect(pickTriggerItemForConv(items, 'c1', 1)?.status).toBe('failed');
    expect(pickTriggerItemForConv(items, 'missing')).toBeNull();
  });
});

describe('shouldShowTriggerBadge (no false warnings for already-read mail)', () => {
  it('suppresses skipped/cancelled/failed badges once target agent has read the mail', () => {
    const skipped = { conv: 'c', agent: 'workbuddy', ver: 1, status: 'skipped' } as never;
    const failed = { conv: 'c', agent: 'workbuddy', ver: 1, status: 'failed' } as never;
    const done = { conv: 'c', agent: 'workbuddy', ver: 1, status: 'done' } as never;
    expect(shouldShowTriggerBadge(skipped, 1, ['workbuddy'])).toBe(false);
    expect(shouldShowTriggerBadge(skipped, 1, [])).toBe(true);
    expect(shouldShowTriggerBadge(failed, 1, ['workbuddy'])).toBe(false);
    expect(shouldShowTriggerBadge(failed, 2, [])).toBe(false); // older version
    expect(shouldShowTriggerBadge(done, 1, ['workbuddy'])).toBe(true);
  });
});
