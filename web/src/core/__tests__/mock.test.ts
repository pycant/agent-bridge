import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, BridgeApiError, isMockMode, setMockMode } from '../../api/client';
import { getMockSnapshot, resetMockState, resolveConvRef } from '../../api/mock';
import { DEFAULT_PROFILE, formatScore, rankCandidates, round3 } from '../candidates';
import { validateConversationDraft } from '../fieldSchema';
import type { Conversation, CreateInput } from '../../api/types';

const C = {
  cand: 'c-1797914406176-0a2f',
  cc81: 'c-1797914405922-cc81',
  report734: 'c-1797914414554-734e',
  perm: 'c-1797914414976-4069',
  g2: 'c-1797928523581-bc13',
};

async function failure(p: Promise<unknown>): Promise<BridgeApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BridgeApiError);
    return e as BridgeApiError;
  }
  throw new Error('expected the call to reject');
}

const NEW_MSG: CreateInput = {
  project: 'studio',
  branch: 'gui/user-view',
  task: 'v0',
  to: ['studio-dev'],
  kind: 'task',
  subject: 'API mock 新建测试',
  body: '结论：验证 create。\n细节：第二行。',
};

beforeEach(() => {
  localStorage.clear();
  resetMockState();
  setMockMode(true);
});

describe('mock basics', () => {
  it('runs in mock mode and reports health', async () => {
    expect(isMockMode()).toBe(true);
    const h = await api.health();
    expect(h.ok).toBe(true);
    expect(h.version).toBe('0.3.0');
    expect(h.dataDir).toMatch(/mock/);
    expect(typeof h.generatedAt).toBe('string');
  });

  it('snapshot is seeded from real bridge data', async () => {
    const s = await api.snapshot();
    expect(s.schemaVersion).toBe(1);
    expect(s.conversations).toHaveLength(21);
    expect(s.agents.map((a) => a.code)).toEqual(expect.arrayContaining(['main', 'studio-dev', 'studio-review', 'workbuddy', 'gui-back', 'gui-shell', 'gui-list', 'gui-canvas', 'gui-edit', 'probe-x']));
    expect(s.agents.find((a) => a.code === 'probe-x')!.status).toBe('retired');
    expect(s.agents.some((a) => a.code === 'HUMAN')).toBe(false); // HUMAN is added by the GUI itself
    expect(s.reads.some((r) => r.agent === 'studio-dev')).toBe(true);
    expect(s.reads.some((r) => r.conv === C.perm && r.agent === 'HUMAN')).toBe(false); // mock: perm request starts unread for HUMAN
    expect(s.perms).toHaveLength(1);
    const cand: Conversation = s.conversations.find((c) => c.conv === C.cand)!;
    expect(cand.toDesc).toBe('负责画用户界面的那位');
    expect(cand.to).toEqual([]);
    const perm = s.conversations.find((c) => c.conv === C.perm)!;
    expect(perm.perm).toEqual({ conv: C.report734, scope: 'revise' });
    // generatedAt advances between calls (used by polling)
    const s2 = await api.snapshot();
    expect(Date.parse(s2.generatedAt)).toBeGreaterThanOrEqual(Date.parse(s.generatedAt));
    // external mutation does not leak into the store
    s.conversations.length = 0;
    expect((await api.snapshot()).conversations).toHaveLength(21);
  });

  it('resolveConvRef resolves full ids and unique suffixes', () => {
    const snap = getMockSnapshot();
    expect(resolveConvRef(snap, C.cand)).toBe(C.cand);
    expect(resolveConvRef(snap, '0a2f')).toBe(C.cand);
    expect(resolveConvRef(snap, 'c-1797914406176-0a2f')).toBe(C.cand);
    expect(resolveConvRef(snap, 'nope')).toBeNull();
    expect(resolveConvRef(snap, 'c-')).toBeNull();
  });
});

describe('conversations + show', () => {
  it('lists conversations newest first with HUMAN flags', async () => {
    const items = await api.conversations();
    expect(items).toHaveLength(21);
    const ts = items.map((i) => Date.parse(i.updatedAt ?? i.ts));
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
    const perm = items.find((i) => i.conv === C.perm)!;
    expect(perm.addressed).toBe(true);
    expect(perm.unread).toBe(true);
    expect(perm.version).toBe(1);
    expect(perm.perm).toEqual({ conv: C.report734, scope: 'revise' });
    const cand = items.find((i) => i.conv === C.cand)!;
    expect(cand.addressed).toBe(false);
    expect(cand.unread).toBe(false); // candidates never count as unread
    expect(cand.toDesc).toBe('负责画用户界面的那位');
  });

  it('filters by project / q / kind / status', async () => {
    expect((await api.conversations({ project: 'studio' })).every((i) => i.project === 'studio')).toBe(true);
    expect((await api.conversations({ project: 'studio' })).length).toBe(4);
    const hit = await api.conversations({ q: '候选区' });
    expect(hit.map((i) => i.conv)).toEqual([C.cand]);
    expect((await api.conversations({ kind: 'task' })).every((i) => i.kind === 'task')).toBe(true);
    expect((await api.conversations({ status: 'deleted' })).length).toBe(0);
  });

  it('show returns the window shape with progressive disclosure', async () => {
    const w = await api.show(C.cand);
    expect(w.conv).toBe(C.cand);
    expect(w.ver).toBe(1);
    expect(w.latestVer).toBe(1);
    expect(w.type).toBe('create');
    expect(w.deleted).toBe(false);
    expect(w.total).toBe(w.text.length); // 53 chars fit in the first 300-char window
    expect(w.remaining).toBe(0);
    expect(w.next).toBeNull();
    expect(w.prevVer).toBeNull();
    expect(w.start).toBe(0);
    expect(w.end).toBe(w.total);
    expect(w.text).toContain('不知道是谁在做界面');
    const first = await api.show(C.g2);
    expect(first.total).toBeGreaterThan(1000);
    expect(first.end - first.start).toBe(300);
    expect(first.remaining).toBe(first.total - 300);
    expect(first.next).toEqual({ from: 300, to: 600 });
    const second = await api.show(C.g2, { range: '300-600' });
    expect(second.start).toBe(280); // 20 chars overlap
    expect(second.overlap).toBe(20);
    expect(second.end).toBe(600);
    expect(second.text.length).toBe(320);
    const full = await api.show(C.g2, { range: 'full' });
    expect(full.text.length).toBe(full.total);
    expect(full.remaining).toBe(0);
    expect(full.next).toBeNull();
    const tiny = await api.show(C.g2, { range: '0-10' });
    expect(tiny.text.length).toBe(10);
    expect(tiny.prevVer).toBeNull();
  });

  it('show supports old versions and rejects unknown conv / version / range', async () => {
    const v1 = await api.show(C.report734, { ver: 1 });
    const v3 = await api.show(C.report734);
    expect(v1.ver).toBe(1);
    expect(v3.ver).toBe(3);
    expect(v3.latestVer).toBe(3);
    expect(v3.versions).toBe(3);
    expect(v3.prevVer).toBe(2);
    expect(v1.text).not.toBe(v3.text);
    expect((await failure(api.show('c-missing-0000'))).code).toBe('E_NOT_FOUND');
    expect((await failure(api.show(C.report734, { ver: 9 }))).code).toBe('E_NOT_FOUND');
    expect((await failure(api.show(C.report734, { range: 'bogus' }))).code).toBe('E_USAGE');
    expect((await failure(api.show(C.report734, { range: '10-5' }))).code).toBe('E_USAGE');
  });

  it('diff reports body and subject changes', async () => {
    const d = await api.diff(C.report734, 1, 3);
    expect(d.a).toBe(1);
    expect(d.b).toBe(3);
    expect(d.bodyChanged).toBe(true);
    expect(d.bodyDiff.length).toBeGreaterThan(0);
    expect(d.bodyDiff.some((l) => l.op === '+' || l.op === '-')).toBe(true);
    const same = await api.diff(C.report734, 3, 3);
    expect(same.bodyChanged).toBe(false);
    expect(same.bodyDiff).toEqual([]);
    expect((await failure(api.diff(C.report734, 1, 99))).code).toBe('E_NOT_FOUND');
    expect((await failure(api.diff(C.report734, 'x' as unknown as number, 2))).code).toBe('E_USAGE');
  });
});

describe('candidates (viewer-relative)', () => {
  // Recency depends on Date.now(): freeze 'now' to the fixture generation time so this
  // test does not rot as the real clock advances.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T08:49:17.058Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('HUMAN perspective lists 0a2f with context 1 / mention 0', async () => {
    const res = await api.candidates({ as: 'HUMAN' });
    expect(res.perspective).toBe('HUMAN');
    expect(res.contextUsed).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
    expect(res.items).toHaveLength(1);
    const it0 = res.items[0];
    expect(it0.conv).toBe(C.cand);
    expect(it0.scores).toEqual({ context: 1, mention: 0, recency: it0.scores.recency });
    expect(it0.scores.recency).toBeGreaterThan(0.9);
    expect(it0.score).toBeCloseTo(0.6 + 0.25 * 0 + 0.15 * it0.scores.recency, 2);
    expect(it0.brief.candidate).toBe(true);
    const rows = rankCandidates(res.items, DEFAULT_PROFILE);
    expect(rows[0].status).toBe('listed');
    expect(formatScore(rows[0].score)).toMatch(/^0\.7[45]$/);
  });

  it('studio-dev gets the mention hint (0.3) → ~0.82; workbuddy is below floor (~0.15)', async () => {
    const dev = await api.candidates({ as: 'studio-dev' });
    expect(dev.items).toHaveLength(1);
    expect(dev.items[0].scores.mention).toBe(0.3);
    expect(dev.items[0].score).toBeCloseTo(round3(0.675 + 0.15 * dev.items[0].scores.recency), 3);
    expect(rankCandidates(dev.items, DEFAULT_PROFILE)[0].status).toBe('listed');

    const wb = await api.candidates({ as: 'workbuddy' });
    expect(wb.contextUsed).toEqual({ project: 'agent-bridge', branch: 'main', task: 'audit-doc' });
    expect(wb.items).toHaveLength(1);
    expect(wb.items[0].scores.context).toBe(0);
    expect(wb.items[0].scores.mention).toBe(0);
    expect(wb.items[0].score).toBeCloseTo(round3(0.15 * wb.items[0].scores.recency), 3);
    expect(wb.items[0].score).toBeLessThan(0.3);
    expect(rankCandidates(wb.items, DEFAULT_PROFILE)[0].status).toBe('below floor');
  });

  it('explicit project/branch/task override the perspective context', async () => {
    const wb = await api.candidates({ as: 'workbuddy', project: 'studio', branch: 'gui/user-view', task: 'v0' });
    expect(wb.contextUsed).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
    expect(wb.items[0].scores.context).toBe(1);
    expect(rankCandidates(wb.items, DEFAULT_PROFILE)[0].status).toBe('listed');
    const studio = await api.candidates({ as: 'workbuddy', project: 'studio' });
    expect(studio.items[0].scores.context).toBe(1);
  });

  it('defaults to HUMAN when `as` is omitted', async () => {
    const res = await api.candidates();
    expect(res.perspective).toBe('HUMAN');
    expect(res.items).toHaveLength(1);
  });

  it('acking a candidate hides it for that perspective only', async () => {
    await api.ack(C.cand);
    expect((await api.candidates({ as: 'HUMAN' })).items).toEqual([]);
    expect((await api.candidates({ as: 'studio-dev' })).items).toHaveLength(1);
  });
});

describe('create / revise / conflict / delete / restore', () => {
  it('create validates like FIELD_SCHEMA (E_VALIDATION.details[].field)', async () => {
    const err = await failure(api.create({ ...NEW_MSG, subject: '' }));
    expect(err.code).toBe('E_VALIDATION');
    expect(err.httpStatus).toBe(400);
    expect(err.validationDetails.map((d) => d.field)).toContain('subject');

    const longSub = await failure(api.create({ ...NEW_MSG, subject: 'x'.repeat(31) }));
    expect(longSub.validationDetails.find((d) => d.field === 'subject')!.code).toBe('too_long');

    const longBody = await failure(api.create({ ...NEW_MSG, body: 'y'.repeat(8001) }));
    expect(longBody.validationDetails.find((d) => d.field === 'body')!.code).toBe('too_long');

    const noRecipient = await failure(api.create({ ...NEW_MSG, to: [], toDesc: '' }));
    expect(noRecipient.validationDetails.map((d) => d.field)).toContain('to');

    const badKind = await failure(api.create({ ...NEW_MSG, kind: 'bogus' as never }));
    expect(badKind.validationDetails.map((d) => d.field)).toContain('kind');

    const unknownTo = await failure(api.create({ ...NEW_MSG, to: ['ghost-agent'] }));
    expect(unknownTo.validationDetails.find((d) => d.field === 'to')!.code).toBe('unknown_recipient');

    const badReply = await failure(api.create({ ...NEW_MSG, replyTo: 'c-nope-0000' }));
    expect(badReply.validationDetails.find((d) => d.field === 'replyTo')!.code).toBe('not_found');
    // the client always writes as HUMAN; a forged `from` is normalized away client-side
    const forged = await api.create({ ...NEW_MSG, from: 'studio-dev', subject: 'from 强制 HUMAN' });
    expect((await api.snapshot()).conversations.find((c) => c.conv === forged.conv)!.from).toBe('HUMAN');
  });

  it('create appends a HUMAN-owned conversation visible in snapshot/show', async () => {
    const ev = await api.create(NEW_MSG);
    expect(ev.conv).toMatch(/^c-/);
    expect(ev.ver).toBe(1);
    expect(ev.type).toBe('create');
    const s = await api.snapshot();
    expect(s.conversations).toHaveLength(22);
    const c = s.conversations.find((x) => x.conv === ev.conv)!;
    expect(c.owner).toBe('HUMAN');
    expect(c.from).toBe('HUMAN');
    expect(c.to).toEqual(['studio-dev']);
    expect(c.status).toBe('open');
    expect(c.latestVer).toBe(1);
    expect(c.versions[0].actor).toEqual({ name: 'HUMAN', kind: 'human' });
    expect(c.versions[0].chars).toBe(Array.from(NEW_MSG.body).length);
    expect(c.acl.revise).toContain('HUMAN');
    const w = await api.show(ev.conv);
    expect(w.text).toBe(NEW_MSG.body);
    expect(w.subject).toBe(NEW_MSG.subject);
  });

  it('create supports replies (replyTo) and toDesc-only', async () => {
    const reply = await api.create({ ...NEW_MSG, to: ['workbuddy'], replyTo: C.cand, project: 'studio', branch: 'gui/user-view', task: 'v0' });
    const s = await api.snapshot();
    expect(s.conversations.find((c) => c.conv === reply.conv)!.replyTo).toBe(C.cand);
    const cand = await api.create({ project: 'studio', branch: 'gui/user-view', task: 'v0', to: [], toDesc: '负责画用户界面的那位', kind: 'task', subject: '新的候选', body: '结论：候选 +1' });
    const res = await api.candidates({ as: 'HUMAN' });
    expect(res.items.map((i) => i.conv)).toContain(cand.conv);
    expect(res.items.map((i) => i.conv)).toContain(C.cand);
  });

  it('revise appends a version and detects stale baseVer with E_CONFLICT details', async () => {
    const ev = await api.create(NEW_MSG);
    const conv = ev.conv;
    const r = await api.revise(conv, { baseVer: 1, subject: '修订后的标题', body: '结论：已修订。\n细节：新正文。' });
    expect(r.ver).toBe(2);
    const s = await api.snapshot();
    const c = s.conversations.find((x) => x.conv === conv)!;
    expect(c.latestVer).toBe(2);
    expect(c.subject).toBe('修订后的标题');
    expect(c.versions).toHaveLength(2);
    expect(c.versions[1].type).toBe('revise');
    expect(c.versions[1].actor!.name).toBe('HUMAN');
    expect((await api.show(conv)).text).toBe('结论：已修订。\n细节：新正文。');
    expect((await api.show(conv, { ver: 1 })).text).toBe(NEW_MSG.body);
    expect((await api.show(conv, { ver: 1 })).subject).toBe(NEW_MSG.subject);
    const d = await api.diff(conv, 1, 2);
    expect(d.bodyChanged).toBe(true);
    expect(d.changes.find((x) => x.field === 'subject')).toEqual({ field: 'subject', from: NEW_MSG.subject, to: '修订后的标题' });

    // stale baseVer → E_CONFLICT (409) with currentVer / currentActor / currentTs
    const err = await failure(api.revise(conv, { baseVer: 1, subject: '过期写入' }));
    expect(err.code).toBe('E_CONFLICT');
    expect(err.httpStatus).toBe(409);
    expect(err.isConflict).toBe(true);
    expect(err.conflictDetails).toMatchObject({ conv, currentVer: 2, currentActor: 'HUMAN' });
    expect(typeof err.conflictDetails!.currentTs).toBe('string');
    expect(err.hint).toContain('2');

    // nested patch form works too
    const r3 = await api.revise(conv, { baseVer: 2, patch: { priority: 'high' } });
    expect(r3.ver).toBe(3);
    expect((await api.snapshot()).conversations.find((x) => x.conv === conv)!.priority).toBe('high');

    // validation + usage errors
    const bad = await failure(api.revise(conv, { baseVer: 3, subject: 'x'.repeat(40) }));
    expect(bad.code).toBe('E_VALIDATION');
    expect(bad.validationDetails.map((x) => x.field)).toContain('subject');
    const noBase = await failure(api.revise(conv, { baseVer: undefined as unknown as number, subject: 'no base' }));
    expect(noBase.code).toBe('E_USAGE');
  });

  it('delete is a tombstone; restore brings the previous version back', async () => {
    const ev = await api.create(NEW_MSG);
    const conv = ev.conv;
    await api.revise(conv, { baseVer: 1, body: '结论：v2 正文' });
    const del = await api.remove(conv, 2, '清理测试');
    expect(del.ver).toBe(3);
    let c = (await api.snapshot()).conversations.find((x) => x.conv === conv)!;
    expect(c.status).toBe('deleted');
    expect(c.latestVer).toBe(3);
    expect(c.versions[2]).toMatchObject({ ver: 3, type: 'delete', deleted: true });
    const tomb = await api.show(conv);
    expect(tomb.deleted).toBe(true);
    expect(tomb.text).toBe('(deleted: 清理测试)');
    expect((await api.show(conv, { ver: 1 })).text).toBe(NEW_MSG.body); // old versions stay readable
    expect((await api.conversations({ status: 'deleted' })).map((i) => i.conv)).toEqual([conv]);

    // deleting twice / revising or acking a tombstone → E_VALIDATION
    expect((await failure(api.remove(conv, 3))).code).toBe('E_VALIDATION');
    expect((await failure(api.revise(conv, { baseVer: 3, subject: 'nope' }))).code).toBe('E_VALIDATION');
    const ackErr = await failure(api.ack(conv));
    expect(ackErr.code).toBe('E_VALIDATION');
    expect(ackErr.validationDetails[0].field).toBe('conv');

    // stale baseVer on delete → E_CONFLICT
    const ev2 = await api.create(NEW_MSG);
    await api.revise(ev2.conv, { baseVer: 1, subject: 'v2' });
    expect((await failure(api.remove(ev2.conv, 1))).code).toBe('E_CONFLICT');

    // restore
    const restored = await api.restore(conv, 3);
    expect(restored.ver).toBe(4);
    c = (await api.snapshot()).conversations.find((x) => x.conv === conv)!;
    expect(c.status).toBe('open');
    expect(c.latestVer).toBe(4);
    expect(c.subject).toBe(NEW_MSG.subject);
    const w = await api.show(conv);
    expect(w.deleted).toBe(false);
    expect(w.text).toBe('结论：v2 正文');
    expect((await failure(api.restore(conv, 4))).code).toBe('E_VALIDATION');
    expect((await failure(api.restore(ev2.conv, 2))).code).toBe('E_VALIDATION');
    // restore with a stale base → E_CONFLICT
    const ev3 = await api.create(NEW_MSG);
    await api.remove(ev3.conv, 1);
    expect((await failure(api.restore(ev3.conv, 1))).code).toBe('E_CONFLICT');
  });
});

describe('grant / revoke / ack / decisions', () => {
  it('grant adds and revoke removes acl rights (and expiresAt from `for`)', async () => {
    const before = (await api.snapshot()).conversations.find((c) => c.conv === C.report734)!;
    expect(before.acl.revise).not.toContain('workbuddy');
    const g = await api.grant(C.report734, { to: 'workbuddy', scope: 'revise', note: '校对' });
    expect(g.type).toBe('grant');
    expect(g.grantee).toBe('workbuddy');
    expect(g.scopes).toEqual(['revise']);
    expect(g.expiresAt).toBeNull();
    expect(g.acl!.revise).toContain('workbuddy');
    let c = (await api.snapshot()).conversations.find((x) => x.conv === C.report734)!;
    expect(c.acl.revise).toContain('workbuddy');
    expect(c.acl.delete).not.toContain('workbuddy');

    const g2 = await api.grant(C.report734, { to: 'gui-back', scope: 'delete', for: '2h' });
    expect(g2.expiresAt).toBeTruthy();
    expect(Date.parse(g2.expiresAt!)).toBeGreaterThan(Date.now());
    expect(g2.acl!.delete).toContain('gui-back');

    const r = await api.revoke(C.report734, { to: 'workbuddy' });
    expect(r.type).toBe('revoke');
    c = (await api.snapshot()).conversations.find((x) => x.conv === C.report734)!;
    expect(c.acl.revise).not.toContain('workbuddy');
    // structural rights are never revoked
    expect(c.acl.revise).toEqual(expect.arrayContaining(['HUMAN', 'studio-dev', 'main']));
    expect(c.acl.delete).toEqual(expect.arrayContaining(['HUMAN', 'studio-dev']));

    // scoped revoke only removes that scope
    await api.grant(C.report734, { to: 'gui-canvas', scope: 'revise' });
    await api.grant(C.report734, { to: 'gui-canvas', scope: 'delete' });
    const r2 = await api.revoke(C.report734, { to: 'gui-canvas', scope: 'revise' });
    expect(r2.acl!.revise).not.toContain('gui-canvas');
    expect(r2.acl!.delete).toContain('gui-canvas');

    expect((await failure(api.grant(C.report734, { to: 'ghost', scope: 'revise' }))).code).toBe('E_VALIDATION');
    expect((await failure(api.grant(C.report734, { to: 'workbuddy', scope: 'admin' }))).code).toBe('E_USAGE');
    expect((await failure(api.grant(C.report734, { to: 'workbuddy', scope: 'revise', for: 'soon' }))).code).toBe('E_USAGE');
    expect((await failure(api.revoke(C.report734, { to: '' }))).code).toBe('E_VALIDATION');
  });

  it('ack records a HUMAN read receipt and clears unread', async () => {
    const before = (await api.conversations()).find((i) => i.conv === C.perm)!;
    expect(before.unread).toBe(true);
    const res = await api.ack(C.perm);
    expect(res.agent).toBe('HUMAN');
    expect(res.acked).toEqual([{ conv: C.perm, ver: 1 }]);
    const after = (await api.conversations()).find((i) => i.conv === C.perm)!;
    expect(after.unread).toBe(false);
    expect(after.readBy).toContain('HUMAN');
    const s = await api.snapshot();
    expect(s.reads.some((r) => r.conv === C.perm && r.agent === 'HUMAN' && r.ver === 1)).toBe(true);
    // the client always acks as HUMAN; an unknown version is E_NOT_FOUND
    expect((await failure(api.ack(C.perm, { ver: 9 }))).code).toBe('E_NOT_FOUND');
    expect((await failure(api.ack(null))).code).toBe('E_USAGE');
  });

  it('ackAll acks every unread conversation addressed to HUMAN', async () => {
    const res = await api.ackAll();
    expect(res.acked).toEqual([{ conv: C.perm, ver: 1 }]);
    expect((await api.conversations()).filter((i) => i.unread)).toEqual([]);
    expect((await api.ackAll()).acked).toEqual([]);
  });

  it('decisions: unread decision request appears, then moves to acked', async () => {
    // create as HUMAN → addressed to HUMAN; it counts as an open decision until acked
    const ev = await api.create({ project: 'studio', branch: 'gui/user-view', task: 'v0', to: ['HUMAN'], kind: 'decision_request', subject: '是否采用 4K 母版', body: '结论：请 HUMAN 决定。' });
    let rows = await api.decisions();
    expect(rows.map((r) => r.conv)).toEqual([ev.conv]);
    expect(rows[0].acked).toBe(false);
    await api.ack(ev.conv);
    expect(await api.decisions()).toEqual([]);
    rows = await api.decisions(true);
    expect(rows).toHaveLength(1);
    expect(rows[0].acked).toBe(true);
  });

  it('requestPerm as HUMAN is rejected (HUMAN already has full access)', async () => {
    const err = await failure(api.requestPerm(C.report734, { scope: 'revise' }));
    expect(err.code).toBe('E_VALIDATION');
    expect(err.validationDetails[0].field).toBe('actor');
  });
});

describe('search / spec / plugins', () => {
  it('search matches subject/body with snippets and validates criteria', async () => {
    const res = await api.search('候选区');
    expect(res.actor).toBe('HUMAN');
    expect(res.items[0].conv).toBe(C.cand);
    expect(res.items[0].score).toBeGreaterThan(0);
    expect(res.items[0].snippet).toContain('【候选区】');
    expect(res.total).toBeGreaterThanOrEqual(1);
    const bodyOnly = await api.search('不知道是谁在做界面');
    expect(bodyOnly.items.map((i) => i.conv)).toContain(C.cand);
    const none = await api.search('zzzz-not-found-zzzz');
    expect(none.items).toEqual([]);
    expect((await failure(api.search(''))).code).toBe('E_USAGE');
    const byProj = await api.search({ project: 'studio', limit: 2 });
    expect(byProj.items.length).toBeLessThanOrEqual(2);
    expect(byProj.items.every((i) => i.project === 'studio')).toBe(true);
    expect(byProj.limit).toBe(2);
  });

  it('spec returns short/full text and the fallback schema', async () => {
    const short = await api.spec();
    expect(short.level).toBe('short');
    expect(short.text.length).toBeGreaterThan(40);
    expect(short.schema).toHaveLength(11);
    const full = await api.spec(true);
    expect(full.level).toBe('full');
    expect(full.text.length).toBeGreaterThan(short.text.length);
    expect(full.text).toContain('FIELD_SCHEMA');
  });

  it('plugins list / actions / state', async () => {
    const list = await api.plugins();
    expect(list.map((p) => p.id)).toEqual(['decision-queue', 'agent-heatmap']);
    const dq = list[0];
    expect(dq.enabled).toBe(true);
    expect(dq.status).toBe('ok');
    expect(dq.views![0].id).toBe('plugin:decision-queue:decisions');
    expect(dq.permissions).toEqual(['open-mail', 'ack']);

    const off = await api.pluginAction('decision-queue', 'disable');
    expect(off.ok).toBe(true);
    expect((await api.plugins())[0].enabled).toBe(false);
    await api.pluginAction('decision-queue', 'enable');
    expect((await api.plugins())[0].enabled).toBe(true);
    expect((await api.pluginAction('agent-heatmap', 'reload')).ok).toBe(true);
    expect((await failure(api.pluginAction('ghost', 'reload'))).code).toBe('E_NOT_FOUND');
    expect((await failure(api.pluginAction('decision-queue', 'explode' as never))).code).toBe('E_USAGE');

    expect(await api.pluginState('decision-queue')).toEqual({});
    const saved = await api.savePluginState('decision-queue', { hideAcked: false });
    expect(saved.state).toEqual({ hideAcked: false });
    expect(await api.pluginState('decision-queue')).toEqual({ hideAcked: false });
    expect((await failure(api.pluginState('ghost'))).code).toBe('E_VALIDATION');
    expect((await failure(api.savePluginState('decision-queue', { blob: 'x'.repeat(70000) }))).code).toBe('E_TOO_LARGE');
  });
});

describe('local validation helper (fieldSchema)', () => {
  it('returns E_VALIDATION-shaped details and accepts a valid draft', () => {
    expect(validateConversationDraft({ ...NEW_MSG, to: NEW_MSG.to })).toEqual([]);
    expect(validateConversationDraft({ ...NEW_MSG, to: [], toDesc: 'the ui builder' })).toEqual([]);
    const bad = validateConversationDraft({ project: '', branch: '', task: '', kind: 'nope', subject: '', body: '', to: [], toDesc: '', priority: 'urgent' });
    const fields = bad.map((d) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['project', 'branch', 'task', 'subject', 'body', 'to', 'kind', 'priority']));
    for (const d of bad) {
      expect(typeof d.code).toBe('string');
      expect(typeof d.message).toBe('string');
    }
    // partial (revise patch) mode: only provided keys are validated
    expect(validateConversationDraft({ subject: 'ok' }, { partial: true })).toEqual([]);
    expect(validateConversationDraft({ subject: 'x'.repeat(31) }, { partial: true })).toHaveLength(1);
    expect(validateConversationDraft({ to: 'studio-dev, HUMAN' }, { partial: true })).toEqual([]);
    expect(validateConversationDraft({ to: 'not a name' }, { partial: true })[0].field).toBe('to');
  });
});
