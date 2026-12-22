import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROFILE,
  DEFAULT_PROFILE_EXPR,
  PREVIEW_SAMPLES,
  bigramDice,
  compileExpression,
  contextScore,
  evaluateScore,
  evaluateScoreSafe,
  extractWeights,
  formatScore,
  formatWeightExpression,
  getProfileSettings,
  mentionScore,
  normalizeWeights,
  previewSamples,
  rankCandidates,
  sanitizeProfile,
  validateExpression,
  computeMockCandidates,
  mockContextUsed,
  type CandidateProfile,
} from '../candidates';
import { MOCK_SNAPSHOT } from '../../api/mockFixture';
import type { Snapshot } from '../../api/types';

describe('compileExpression / evaluateScore', () => {
  it('evaluates the default linear expression', () => {
    expect(evaluateScore(DEFAULT_PROFILE_EXPR, { context: 1, mention: 0, recency: 1 })).toBeCloseTo(0.75, 10);
    expect(evaluateScore(DEFAULT_PROFILE_EXPR, { context: 0, mention: 0, recency: 0 })).toBe(0);
    expect(evaluateScore(DEFAULT_PROFILE_EXPR, { context: 0.5, mention: 0.4, recency: 0.8 })).toBeCloseTo(0.6 * 0.5 + 0.25 * 0.4 + 0.15 * 0.8, 10);
  });

  it('supports operators, parentheses, unary minus, precedence and constants', () => {
    expect(evaluateScore('2 + 3 * 4', { context: 0, mention: 0, recency: 0 })).toBe(14);
    expect(evaluateScore('(2 + 3) * 4', { context: 0, mention: 0, recency: 0 })).toBe(20);
    expect(evaluateScore('-context + 1', { context: 0.25, mention: 0, recency: 0 })).toBe(0.75);
    expect(evaluateScore('context / 2 + mention - recency', { context: 1, mention: 0.5, recency: 0.1 })).toBeCloseTo(0.9, 10);
    expect(evaluateScore('0.5 * (context + mention) + 0.5', { context: 1, mention: 0, recency: 0 })).toBe(1);
    expect(evaluateScore('.5 + 0.25', { context: 0, mention: 0, recency: 0 })).toBe(0.75);
  });

  it('supports the whitelisted functions min max abs pow exp log', () => {
    const z = { context: 0, mention: 0, recency: 0 };
    expect(evaluateScore('min(context, mention, recency)', { context: 0.9, mention: 0.4, recency: 0.7 })).toBe(0.4);
    expect(evaluateScore('max(context, mention)', { context: 0.2, mention: 0.8, recency: 0 })).toBe(0.8);
    expect(evaluateScore('abs(mention - 1)', { context: 0, mention: 0.3, recency: 0 })).toBeCloseTo(0.7, 10);
    expect(evaluateScore('pow(context, 2)', { context: 0.5, mention: 0, recency: 0 })).toBe(0.25);
    expect(evaluateScore('exp(0) + log(1)', z)).toBe(1);
    expect(evaluateScore('log(exp(mention))', { context: 0, mention: 0.42, recency: 0 })).toBeCloseTo(0.42, 10);
  });

  it('rejects empty / over-long / non-whitelisted input', () => {
    expect(() => compileExpression('')).toThrow(/empty/i);
    expect(() => compileExpression('   ')).toThrow(/empty/i);
    expect(() => compileExpression('context + '.repeat(30))).toThrow(/too long/i);
    expect(() => compileExpression('context + 1; alert(1)')).toThrow(/Unsupported characters/i);
    expect(() => compileExpression('context[0]')).toThrow(/Unsupported characters/i);
    expect(() => compileExpression('context ** 2')).toThrow(); // no power operator
    expect(() => compileExpression('"context"')).toThrow(/Unsupported characters/i);
    expect(() => compileExpression('context ^ 2')).toThrow(/Unsupported characters/i);
  });

  it('rejects arbitrary identifiers / globals (no global access)', () => {
    expect(() => compileExpression('window')).toThrow(/Unknown identifier: window/);
    expect(() => compileExpression('globalThis')).toThrow(/Unknown identifier/);
    expect(() => compileExpression('process.exit(1)')).toThrow();
    expect(() => compileExpression('process')).toThrow(/Unknown identifier/);
    expect(() => compileExpression('eval(1)')).toThrow(/Unknown identifier/);
    expect(() => compileExpression('Function("return 1")()')).toThrow();
    expect(() => compileExpression('context.foo')).toThrow(/Invalid number|Unknown identifier/);
    expect(() => compileExpression('constructor')).toThrow(/Unknown identifier/);
    expect(() => compileExpression('alert(1)')).toThrow(/Unknown identifier/);
  });

  it('rejects malformed syntax and wrong arity', () => {
    expect(() => compileExpression('1 +')).toThrow();
    expect(() => compileExpression('(context + 1')).toThrow(/closing parenthesis/i);
    expect(() => compileExpression('context + 1)')).toThrow();
    expect(() => compileExpression('min()')).toThrow(/argument/i);
    expect(() => compileExpression('abs(context, mention)')).toThrow(/argument/i);
    expect(() => compileExpression('pow(context)')).toThrow(/argument/i);
    expect(() => compileExpression('context(1)')).toThrow(/not a function/);
    expect(() => compileExpression('min(context,)')).toThrow();
    expect(() => compileExpression('1..2')).toThrow();
  });

  it('rejects expressions whose result is not finite', () => {
    expect(() => compileExpression('1 / 0')).toThrow(/finite/i);
    expect(() => compileExpression('log(0)')).toThrow(/finite/i);
    expect(() => compileExpression('exp(1000)')).toThrow(/finite/i);
    expect(() => compileExpression('pow(10, 400)')).toThrow(/finite/i);
    // a valid expression can still divide by zero at inputs outside the probe points
    const c = compileExpression('1 / (context - 0.3)');
    expect(evaluateScore(c, { context: 0.5, mention: 0, recency: 0 })).toBe(5);
    expect(() => evaluateScore(c, { context: 0.3, mention: 0, recency: 0 })).toThrow(/finite/i);
    expect(evaluateScoreSafe('1 / (context - 0.3)', { context: 0.3, mention: 0, recency: 0 }).fallback).toBe(true);
  });

  it('exposes used variables', () => {
    expect(compileExpression('recency * context + context').uses).toEqual(['recency', 'context']);
    expect(compileExpression('min(mention, 1)').uses).toEqual(['mention']);
  });

  it('validateExpression returns {ok,error} without throwing', () => {
    expect(validateExpression(DEFAULT_PROFILE_EXPR)).toEqual({ ok: true });
    const bad = validateExpression('context + window');
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/Unknown identifier/);
    expect(validateExpression('').ok).toBe(false);
  });

  it('evaluateScoreSafe falls back to default weights on invalid lines', () => {
    const comps = { context: 1, mention: 0, recency: 0.5 };
    const ok = evaluateScoreSafe(DEFAULT_PROFILE_EXPR, comps);
    expect(ok.fallback).toBe(false);
    expect(ok.score).toBeCloseTo(0.675, 10);
    const fb = evaluateScoreSafe('1 / 0', comps);
    expect(fb.fallback).toBe(true);
    expect(fb.error).toBeTruthy();
    expect(fb.score).toBeCloseTo(0.675, 10);
    const fb2 = evaluateScoreSafe('nonsense(context)', comps);
    expect(fb2.fallback).toBe(true);
    expect(fb2.score).toBeCloseTo(0.675, 10);
  });
});

describe('weight sliders <-> expression', () => {
  it('extracts linear weights from the default expression', () => {
    const w = extractWeights(DEFAULT_PROFILE_EXPR);
    expect(w).not.toBeNull();
    expect(w!.context).toBeCloseTo(0.6, 10);
    expect(w!.mention).toBeCloseTo(0.25, 10);
    expect(w!.recency).toBeCloseTo(0.15, 10);
    expect(w!.constant).toBeCloseTo(0, 10);
  });

  it('extracts weights from hand-written linear variants', () => {
    const w = extractWeights('(context * 0.5 + mention * 0.3) + 0.1');
    expect(w).not.toBeNull();
    expect(w!.context).toBeCloseTo(0.5, 10);
    expect(w!.mention).toBeCloseTo(0.3, 10);
    expect(w!.recency).toBeCloseTo(0, 10);
    expect(w!.constant).toBeCloseTo(0.1, 10);
  });

  it('returns null for non-linear expressions and invalid ones', () => {
    expect(extractWeights('min(context, mention)')).toBeNull();
    expect(extractWeights('context * mention')).toBeNull();
    expect(extractWeights('context + window')).toBeNull();
  });

  it('formats weights back into the canonical expression', () => {
    expect(formatWeightExpression({ context: 0.6, mention: 0.25, recency: 0.15 })).toBe(DEFAULT_PROFILE_EXPR);
    expect(formatWeightExpression({ context: 2, mention: -1, recency: 0.335 })).toBe('1.00 * context + 0.00 * mention + 0.34 * recency');
    const round = extractWeights(formatWeightExpression({ context: 0.42, mention: 0.33, recency: 0.25 }));
    expect(round!.context).toBeCloseTo(0.42, 10);
    expect(round!.mention).toBeCloseTo(0.33, 10);
    expect(round!.recency).toBeCloseTo(0.25, 10);
  });

  it('normalizeWeights clamps to 0..1 and rounds to 2 decimals', () => {
    expect(normalizeWeights({ context: 2, mention: -0.5, recency: 0.126 })).toEqual({ context: 1, mention: 0, recency: 0.13 });
    expect(normalizeWeights({})).toEqual({ context: 0, mention: 0, recency: 0 });
  });
});

describe('profiles', () => {
  it('DEFAULT_PROFILE matches the spec defaults', () => {
    expect(DEFAULT_PROFILE).toEqual({ expr: '0.60 * context + 0.25 * mention + 0.15 * recency', floor: 0.3, topN: 3, halfLifeH: 72 });
  });

  it('getProfileSettings resolves defaults + per-perspective override', () => {
    const slice = { defaults: { floor: 0.4 }, profiles: { 'studio-dev': { floor: 0.5, topN: 1 } } };
    const base = getProfileSettings(slice, 'HUMAN');
    expect(base.expr).toBe(DEFAULT_PROFILE_EXPR);
    expect(base.floor).toBe(0.4);
    expect(base.topN).toBe(3);
    const dev = getProfileSettings(slice, 'studio-dev');
    expect(dev.floor).toBe(0.5);
    expect(dev.topN).toBe(1);
    expect(dev.halfLifeH).toBe(72);
    expect(dev.expr).toBe(DEFAULT_PROFILE_EXPR);
  });

  it('accepts the whole Settings object as well as the candidate slice', () => {
    const settings = { candidates: { defaults: { floor: 0.2 }, profiles: { workbuddy: { expr: 'recency', topN: 0 } }, activePerspective: 'workbuddy' } };
    const wb = getProfileSettings(settings, 'workbuddy');
    expect(wb.expr).toBe('recency');
    expect(wb.topN).toBe(0);
    expect(wb.floor).toBe(0.2);
    expect(getProfileSettings(null, 'x')).toEqual(DEFAULT_PROFILE);
    expect(getProfileSettings(undefined)).toEqual(DEFAULT_PROFILE);
  });

  it('sanitizeProfile clamps and defaults bad values', () => {
    expect(sanitizeProfile({ floor: 5, topN: -3, halfLifeH: 1000, expr: '  ' })).toEqual({ expr: DEFAULT_PROFILE_EXPR, floor: 1, topN: 0, halfLifeH: 168 });
    expect(sanitizeProfile({ floor: -1, topN: 2.6, halfLifeH: 1 })).toEqual({ expr: DEFAULT_PROFILE_EXPR, floor: 0, topN: 3, halfLifeH: 6 });
    expect(sanitizeProfile({ expr: 'bad +' }).expr).toBe('bad +');
    expect(sanitizeProfile({ floor: 0.55, topN: 5, halfLifeH: 72 })).toEqual({ expr: DEFAULT_PROFILE_EXPR, floor: 0.55, topN: 5, halfLifeH: 72 });
  });
});

describe('previewSamples', () => {
  it('has the three fixed samples', () => {
    expect(PREVIEW_SAMPLES.map((s) => [s.context, s.mention, s.ageH])).toEqual([[1, 0, 1], [0.67, 0, 26], [0.33, 0.6, 40]]);
  });

  it('computes recency, score and status with the default profile', () => {
    const res = previewSamples(DEFAULT_PROFILE);
    expect(res.rows.map((r) => r.name)).toEqual(PREVIEW_SAMPLES.map((s) => s.name));
    expect(res.listedCount).toBe(3);
    expect(res.fallback).toBe(false);
    const [a, b, c] = res.rows;
    const recA = Math.pow(0.5, 1 / 72);
    const recB = Math.pow(0.5, 26 / 72);
    const recC = Math.pow(0.5, 40 / 72);
    expect(a.recency).toBeCloseTo(recA, 10);
    expect(a.score).toBeCloseTo(0.6 * 1 + 0.25 * 0 + 0.15 * recA, 10);
    expect(b.score).toBeCloseTo(0.6 * 0.67 + 0.15 * recB, 10);
    expect(c.score).toBeCloseTo(0.6 * 0.33 + 0.25 * 0.6 + 0.15 * recC, 10);
    expect(res.rows.map((r) => r.status)).toEqual(['listed', 'listed', 'listed']);
    expect(res.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(res.rows.every((r) => r.listed && !r.dim)).toBe(true);
    expect(formatScore(a.score)).toBe('0.75');
  });

  it('applies floor, topN and half-life', () => {
    const prof: CandidateProfile = { expr: DEFAULT_PROFILE_EXPR, floor: 0.55, topN: 2, halfLifeH: 72 };
    const res = previewSamples(prof);
    expect(res.rows.map((r) => r.status)).toEqual(['listed', 'below floor', 'below floor']);
    expect(res.listedCount).toBe(1);
    expect(res.rows[1].dim).toBe(true);
    expect(res.rows[1].rank).toBeNull();
  });

  it('marks rows beyond topN as cut', () => {
    const res = previewSamples({ expr: DEFAULT_PROFILE_EXPR, floor: 0.3, topN: 1, halfLifeH: 72 });
    expect(res.rows.map((r) => r.status)).toEqual(['listed', 'cut', 'cut']);
    expect(res.listedCount).toBe(1);
    expect(res.rows[2].dim).toBe(true);
  });

  it('topN = 0 disables listing', () => {
    const res = previewSamples({ expr: DEFAULT_PROFILE_EXPR, floor: 0.3, topN: 0, halfLifeH: 72 });
    expect(res.listedCount).toBe(0);
    expect(res.rows.every((r) => r.status === 'cut')).toBe(true);
  });

  it('shorter half-life makes old samples decay faster', () => {
    const long = previewSamples({ ...DEFAULT_PROFILE, halfLifeH: 168 });
    const short = previewSamples({ ...DEFAULT_PROFILE, halfLifeH: 12 });
    const bLong = long.rows.find((r) => r.ageH === 26)!;
    const bShort = short.rows.find((r) => r.ageH === 26)!;
    expect(bShort.recency).toBeLessThan(bLong.recency);
    expect(bShort.score).toBeLessThan(bLong.score);
  });

  it('falls back to default weights on an invalid expression but keeps floor/topN', () => {
    const res = previewSamples({ expr: '1 / 0', floor: 0.3, topN: 3, halfLifeH: 72 });
    expect(res.fallback).toBe(true);
    expect(res.listedCount).toBe(3);
    const def = previewSamples(DEFAULT_PROFILE);
    expect(res.rows.map((r) => r.score)).toEqual(def.rows.map((r) => r.score));
  });
});

describe('rankCandidates', () => {
  const mk = (conv: string, context: number, mention: number, recency: number) => ({ conv, scores: { context, mention, recency } });
  const items = [
    mk('c-low', 0, 0, 0),
    mk('c-a', 1, 0, 1),
    mk('c-c', 0.3, 0, 1),
    mk('c-b', 0.5, 0.5, 0.5),
  ];

  it('sorts desc and assigns listed / cut / below floor with ranks', () => {
    const rows = rankCandidates(items, { expr: DEFAULT_PROFILE_EXPR, floor: 0.3, topN: 2, halfLifeH: 72 });
    expect(rows.map((r) => r.conv)).toEqual(['c-a', 'c-b', 'c-c', 'c-low']);
    expect(rows.map((r) => r.status)).toEqual(['listed', 'listed', 'cut', 'below floor']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, null, null]);
    expect(rows[0].score).toBeCloseTo(0.75, 10);
    expect(rows[1].score).toBeCloseTo(0.3 + 0.125 + 0.075, 10);
    expect(rows[0].item).toBe(items[1]);
    expect(rows.every((r) => r.fallback === false)).toBe(true);
  });

  it('ties keep the input order', () => {
    const tied = [mk('c-1', 0.5, 0.5, 0.5), mk('c-2', 0.5, 0.5, 0.5), mk('c-3', 0.5, 0.5, 0.5)];
    const rows = rankCandidates(tied, DEFAULT_PROFILE);
    expect(rows.map((r) => r.conv)).toEqual(['c-1', 'c-2', 'c-3']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('empty input → empty output', () => {
    expect(rankCandidates([], DEFAULT_PROFILE)).toEqual([]);
  });

  it('custom expression changes ordering', () => {
    const byMention = rankCandidates(items, { expr: 'mention', floor: 0.1, topN: 3, halfLifeH: 72 });
    expect(byMention[0].conv).toBe('c-b');
    expect(byMention.slice(1).every((r) => r.status === 'below floor')).toBe(true);
  });

  it('topN = 0 lists nothing but still reports below floor rows', () => {
    const rows = rankCandidates(items, { expr: DEFAULT_PROFILE_EXPR, floor: 0.3, topN: 0, halfLifeH: 72 });
    expect(rows.filter((r) => r.status === 'cut').map((r) => r.conv)).toEqual(['c-a', 'c-b', 'c-c']);
    expect(rows.find((r) => r.conv === 'c-low')!.status).toBe('below floor');
    expect(rows.every((r) => r.rank === null)).toBe(true);
  });

  it('invalid expression falls back to default weights', () => {
    const rows = rankCandidates(items, { expr: 'garbage(', floor: 0.3, topN: 2, halfLifeH: 72 });
    expect(rows.map((r) => r.conv)).toEqual(['c-a', 'c-b', 'c-c', 'c-low']);
    expect(rows.every((r) => r.fallback)).toBe(true);
  });

  it('clamps out-of-range components to 0..1', () => {
    const rows = rankCandidates([mk('c-x', 5, -2, 2)], { expr: 'context + mention + recency', floor: 0.3, topN: 3, halfLifeH: 72 });
    expect(rows[0].components).toEqual({ context: 1, mention: 0, recency: 1 });
    expect(rows[0].score).toBe(2);
  });
});

describe('mock candidate rules (spec §8.3)', () => {
  const snap: Snapshot = MOCK_SNAPSHOT;
  const candidate = snap.conversations.find((c) => c.conv === 'c-1797914406176-0a2f')!;
  const nowMs = Date.parse('2026-12-22T05:40:06.176Z'); // 1h after 0a2f was last updated (04:40:06.176Z)

  it('fixture contains the toDesc candidate and the human-addressed perm question', () => {
    expect(candidate.to).toEqual([]);
    expect(candidate.toDesc).toBe('负责画用户界面的那位');
    expect(candidate.project).toBe('studio');
    expect(candidate.branch).toBe('gui/user-view');
    expect(candidate.task).toBe('v0');
    const perm = snap.conversations.find((c) => c.conv === 'c-1797914414976-4069')!;
    expect(perm.kind).toBe('question');
    expect(perm.to).toContain('HUMAN');
    expect(perm.perm).toEqual({ conv: 'c-1797914414554-734e', scope: 'revise' });
  });

  it('HUMAN perspective: 0a2f scores 0.75 (context 1, mention 0, recency ~0.99)', () => {
    const items = computeMockCandidates(snap, 'HUMAN', undefined, { nowMs });
    expect(items.map((i) => i.conv)).toEqual(['c-1797914406176-0a2f']);
    const it0 = items[0];
    expect(it0.scores.context).toBe(1);
    expect(it0.scores.mention).toBe(0);
    expect(it0.scores.recency).toBeCloseTo(0.99, 2);
    expect(it0.score).toBeCloseTo(0.749, 3);
    expect(formatScore(it0.score)).toBe('0.75');
    expect(it0.ageHours).toBeCloseTo(1, 1);
    expect(it0.brief.candidate).toBe(true);
    expect(it0.brief.subject).toBe('候选区实测：给做界面的人');
    const rows = rankCandidates(items, DEFAULT_PROFILE);
    expect(rows[0].status).toBe('listed');
  });

  it('studio-dev perspective: mention hint 0.30 → 0.82', () => {
    const items = computeMockCandidates(snap, 'studio-dev', undefined, { nowMs });
    expect(items).toHaveLength(1);
    expect(items[0].scores).toEqual({ context: 1, mention: 0.3, recency: items[0].scores.recency });
    expect(items[0].score).toBeCloseTo(0.6 + 0.075 + 0.15 * items[0].scores.recency, 2);
    expect(formatScore(items[0].score)).toBe('0.82');
  });

  it('studio-review and main perspectives score 0.75 as well', () => {
    for (const p of ['main', 'studio-review']) {
      const items = computeMockCandidates(snap, p, undefined, { nowMs });
      expect(items).toHaveLength(1);
      expect(formatScore(items[0].score)).toBe('0.75');
    }
  });

  it('workbuddy perspective: context 0 → 0.15 below floor', () => {
    const items = computeMockCandidates(snap, 'workbuddy', undefined, { nowMs });
    expect(items).toHaveLength(1);
    expect(items[0].scores.context).toBe(0);
    expect(formatScore(items[0].score)).toBe('0.15');
    const rows = rankCandidates(items, DEFAULT_PROFILE);
    expect(rows[0].status).toBe('below floor');
    expect(rows[0].rank).toBeNull();
  });

  it('context override wins over the perspective default', () => {
    const items = computeMockCandidates(snap, 'workbuddy', { project: 'studio', branch: 'gui/user-view', task: 'v0' }, { nowMs });
    expect(items[0].scores.context).toBe(1);
    expect(formatScore(items[0].score)).toBe('0.75');
    // partial override: only the provided fields are required to match
    const partial = computeMockCandidates(snap, 'workbuddy', { project: 'agent-bridge' }, { nowMs });
    expect(partial[0].scores.context).toBe(0);
    expect(mockContextUsed(snap, 'workbuddy')).toEqual({ project: 'agent-bridge', branch: 'main', task: 'audit-doc' });
    expect(mockContextUsed(snap, 'studio-dev')).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
  });

  it('other agents fall back to the context of their latest conversation', () => {
    const items = computeMockCandidates(snap, 'gui-back', undefined, { nowMs });
    expect(items).toHaveLength(1);
    expect(items[0].scores.context).toBe(0); // gui-back's latest conv is agent-bridge/gui/v1/G0 (the broadcast)
    expect(mockContextUsed(snap, 'gui-back')).toEqual({ project: 'agent-bridge', branch: 'gui/v1', task: 'G0' });
  });

  it('excludes candidates acked by the viewing perspective', () => {
    const acked: Snapshot = {
      ...snap,
      reads: [...snap.reads, { conv: candidate.conv, ver: candidate.latestVer, agent: 'HUMAN', ts: '2026-12-22T05:00:00.000Z' }],
    };
    expect(computeMockCandidates(acked, 'HUMAN', undefined, { nowMs })).toEqual([]);
    expect(computeMockCandidates(acked, 'studio-dev', undefined, { nowMs })).toHaveLength(1);
  });

  it('excludes deleted and addressed conversations', () => {
    const modified: Snapshot = {
      ...snap,
      conversations: snap.conversations.map((c) => {
        if (c.conv === candidate.conv) return { ...c, status: 'deleted' };
        if (c.conv === 'c-1797914405922-cc81') return { ...c, to: [], toDesc: 'the ui builder', latestVer: 99 };
        return c;
      }),
    };
    const items = computeMockCandidates(modified, 'HUMAN', undefined, { nowMs });
    expect(items.map((i) => i.conv)).toEqual(['c-1797914405922-cc81']);
  });
});

describe('component helpers', () => {
  it('mentionScore: exact 1, token 0.6, bigram fallback, zero for unrelated', () => {
    expect(mentionScore('please ask studio-dev to check', { code: 'studio-dev', name: 'Studio Dev', role: 'builder' })).toBe(1);
    expect(mentionScore('负责画用户界面的那位', { code: 'studio-dev', name: 'Studio Dev', role: 'builder' })).toBe(0);
    expect(mentionScore('hand this to the builder please', { code: 'studio-dev', name: 'Studio Dev', role: 'builder' })).toBe(1);
    expect(mentionScore('ask alpha about the layout', { code: 'alpha-one', name: '', role: '' })).toBe(0.6);
    expect(mentionScore('studiodev', { code: 'studio-dev', name: '', role: '' })).toBeCloseTo(0.659, 3);
    expect(mentionScore('', { code: 'x', name: 'X', role: 'y' })).toBe(0);
  });

  it('bigramDice basics', () => {
    expect(bigramDice('abc', 'abc')).toBe(1);
    expect(bigramDice('abc', 'xyz')).toBe(0);
    expect(bigramDice('', 'abc')).toBe(0);
  });

  it('contextScore weights task 3 > branch 2 > project 1', () => {
    const full = { project: 'p', branch: 'b', task: 't' };
    expect(contextScore(full, full).score).toBe(1);
    expect(contextScore(full, { ...full, task: 'x' }).score).toBeCloseTo(3 / 6, 10);
    expect(contextScore({ branch: 'b' }, { branch: 'b' }).score).toBe(1);
    expect(contextScore({}, full).score).toBe(0);
    expect(contextScore(null, full).score).toBe(0);
    const r = contextScore(full, { project: 'p', branch: 'x', task: 't' });
    expect(r.match).toEqual({ project: true, branch: false, task: true });
  });
});
