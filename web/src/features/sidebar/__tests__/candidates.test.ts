import { afterEach, describe, expect, it } from 'vitest';
import type { BriefItem, CandidateComponents, CandidateItem, CandidateResponse } from '../../../api/types';
import {
  DEFAULT_PROFILE,
  DEFAULT_PROFILE_EXPR,
  DEFAULT_WEIGHTS,
  previewSamples,
  type CandidateProfile,
} from '../../../core/candidates';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from '../../../settings/settingsStore';
import { setLocale, t, type TranslateFn } from '../../../i18n/i18n';
import {
  candidateCardMeta,
  candidateCardStatusLabel,
  candidateMeta,
  candidateSnippet,
  candidateStatusLabel,
  candidateWeights,
  formatCandidateFormula,
} from '../candidateFormat';
import {
  clearCandidatesCache,
  listedConvSet,
  rankCandidateResponse,
  rankForSettings,
} from '../candidatesStore';

const TS = '2026-12-22T08:00:00.000Z';
const tr = t as TranslateFn;

function item(conv: string, scores: CandidateComponents, over: Partial<BriefItem> = {}): CandidateItem {
  const brief: BriefItem = {
    conv,
    ts: TS,
    updatedAt: TS,
    project: 'studio',
    branch: 'gui/user-view',
    task: 'v0',
    from: 'main',
    to: [],
    toDesc: '负责画用户界面的那位',
    kind: 'task',
    priority: 'normal',
    subject: '候选区实测：给做界面的人',
    version: 1,
    latestVer: 1,
    deleted: false,
    addressed: false,
    unread: false,
    status: 'open',
    owner: 'main',
    ...over,
  };
  return { conv, brief, scores, score: 0, ageHours: 1 };
}

const HIGH: CandidateComponents = { context: 1, mention: 0, recency: 0.99 }; // 0.7485
const MID: CandidateComponents = { context: 0.67, mention: 0, recency: 0.5 }; // 0.477
const LOW: CandidateComponents = { context: 0, mention: 0, recency: 0.99 }; // 0.1485

function resp(items: CandidateItem[], contextUsed: CandidateResponse['contextUsed'] = { project: 'studio', branch: 'gui/user-view', task: 'v0' }): CandidateResponse {
  return { perspective: 'HUMAN', contextUsed, items };
}

function settingsWith(over: { defaults?: Partial<CandidateProfile>; profiles?: Record<string, Partial<CandidateProfile>>; activePerspective?: string }): Settings {
  return sanitizeSettings({
    ...DEFAULT_SETTINGS,
    candidates: {
      defaults: { ...DEFAULT_PROFILE, ...(over.defaults ?? {}) },
      profiles: over.profiles ?? {},
      activePerspective: over.activePerspective ?? 'HUMAN',
    },
  });
}

afterEach(() => {
  clearCandidatesCache();
  setLocale('en');
});

/* ------------------------------------------------------------------ */

describe('rankCandidateResponse', () => {
  it('lists passing rows in rank order and keeps contextUsed', () => {
    const r = rankCandidateResponse(resp([item('low', LOW), item('high', HIGH), item('mid', MID)]), DEFAULT_PROFILE);
    expect(r.perspective).toBe('HUMAN');
    expect(r.rows.map((x) => x.conv)).toEqual(['high', 'mid', 'low']);
    expect(r.listed.map((x) => x.conv)).toEqual(['high', 'mid']);
    expect(r.listed.map((x) => x.rank)).toEqual([1, 2]);
    expect(r.best).toBeNull();
    expect(r.contextUsed).toEqual({ project: 'studio', branch: 'gui/user-view', task: 'v0' });
    expect(r.loaded).toBe(true);
    expect(r.error).toBeNull();
    expect(r.profile).toEqual(DEFAULT_PROFILE);
  });

  it('nothing listed → best is the top below-floor / cut row', () => {
    const r = rankCandidateResponse(resp([item('low', LOW), item('low2', { context: 0.1, mention: 0, recency: 0.2 })]), DEFAULT_PROFILE);
    expect(r.listed).toEqual([]);
    expect(r.best?.conv).toBe('low');
    expect(r.best?.status).toBe('below floor');
  });

  it('floor / topN from the profile are respected', () => {
    const items = [item('a', HIGH), item('b', MID), item('c', LOW)];
    const top1 = rankCandidateResponse(resp(items), { ...DEFAULT_PROFILE, topN: 1 });
    expect(top1.listed.map((x) => x.conv)).toEqual(['a']);
    expect(top1.rows.find((x) => x.conv === 'b')?.status).toBe('cut');
    const noFloor = rankCandidateResponse(resp(items), { ...DEFAULT_PROFILE, floor: 0.1, topN: 5 });
    expect(noFloor.listed.map((x) => x.conv)).toEqual(['a', 'b', 'c']);
    const topZero = rankCandidateResponse(resp(items), { ...DEFAULT_PROFILE, topN: 0 });
    expect(topZero.listed).toEqual([]);
    expect(topZero.best?.status).toBe('cut');
  });

  it('null response → empty, not loaded', () => {
    const r = rankCandidateResponse(null, DEFAULT_PROFILE);
    expect(r.rows).toEqual([]);
    expect(r.listed).toEqual([]);
    expect(r.best).toBeNull();
    expect(r.contextUsed).toBeNull();
    expect(r.loaded).toBe(false);
  });

  it('invalid expression falls back to default weights and is flagged', () => {
    const r = rankCandidateResponse(resp([item('a', HIGH)]), { ...DEFAULT_PROFILE, expr: 'context +' });
    expect(r.rows[0].fallback).toBe(true);
    expect(r.rows[0].score).toBeCloseTo(DEFAULT_WEIGHTS.context * HIGH.context + DEFAULT_WEIGHTS.recency * HIGH.recency, 6);
  });

  it('listedConvSet returns the listed ids', () => {
    const r = rankCandidateResponse(resp([item('a', HIGH), item('b', MID), item('c', LOW)]), DEFAULT_PROFILE);
    expect([...listedConvSet(r)].sort()).toEqual(['a', 'b']);
    expect(listedConvSet(rankCandidateResponse(null, DEFAULT_PROFILE)).size).toBe(0);
  });
});

describe('rankForSettings (perspective-relative profiles)', () => {
  const items = [item('a', HIGH), item('b', MID), item('c', LOW)];

  it('uses global defaults when no override exists', () => {
    const s = settingsWith({});
    const r = rankForSettings(items, s, 'HUMAN');
    expect(r.listed.map((x) => x.conv)).toEqual(['a', 'b']);
  });

  it('per-perspective override changes floor / topN / expression', () => {
    const s = settingsWith({ profiles: { workbuddy: { floor: 0.1, topN: 1 } } });
    expect(rankForSettings(items, s, 'HUMAN').listed.map((x) => x.conv)).toEqual(['a', 'b']);
    const wb = rankForSettings(items, s, 'workbuddy');
    expect(wb.listed.map((x) => x.conv)).toEqual(['a']);
    expect(wb.profile.floor).toBe(0.1);
    expect(wb.profile.topN).toBe(1);
    expect(wb.rows.find((x) => x.conv === 'b')?.status).toBe('cut');
  });

  it('custom linear expression shifts scores for a perspective', () => {
    const s = settingsWith({ profiles: { 'studio-dev': { expr: '1 * mention + 0 * context + 0 * recency' } } });
    const items2 = [
      item('ctx-only', { context: 1, mention: 0, recency: 0.2 }),
      item('mentioned', { context: 0, mention: 1, recency: 0.2 }),
    ];
    const r = rankForSettings(items2, s, 'studio-dev');
    expect(r.rows.map((x) => x.conv)).toEqual(['mentioned', 'ctx-only']);
    expect(r.listed.map((x) => x.conv)).toEqual(['mentioned']);
  });

  it('same items rank differently per perspective (viewer-relative components)', () => {
    const human = [item('x', { context: 1, mention: 0, recency: 0.99 }, { toDesc: '负责画用户界面的那位' })];
    const workbuddy = [item('x', { context: 0, mention: 0, recency: 0.99 }, { toDesc: '负责画用户界面的那位' })];
    const s = settingsWith({});
    expect(rankForSettings(human, s, 'HUMAN').listed).toHaveLength(1);
    const wb = rankForSettings(workbuddy, s, 'workbuddy');
    expect(wb.listed).toHaveLength(0);
    expect(wb.best?.status).toBe('below floor');
  });
});

describe('candidateWeights', () => {
  it('extracts linear weights from the default expression', () => {
    expect(candidateWeights(DEFAULT_PROFILE)).toEqual({ context: 0.6, mention: 0.25, recency: 0.15 });
  });

  it('falls back to DEFAULT_WEIGHTS when the row used the fallback', () => {
    expect(candidateWeights({ ...DEFAULT_PROFILE, expr: 'nonsense(' }, true)).toEqual({
      context: DEFAULT_WEIGHTS.context,
      mention: DEFAULT_WEIGHTS.mention,
      recency: DEFAULT_WEIGHTS.recency,
    });
  });

  it('non-linear or invalid expressions → null (rendered as × expr)', () => {
    expect(candidateWeights({ ...DEFAULT_PROFILE, expr: 'max(context, mention)' })).toBeNull();
    expect(candidateWeights({ ...DEFAULT_PROFILE, expr: 'not valid' })).toBeNull();
  });

  it('custom linear coefficients are preserved', () => {
    expect(candidateWeights({ ...DEFAULT_PROFILE, expr: '0.5 * context + 0.3 * mention + 0.2 * recency' })).toEqual({ context: 0.5, mention: 0.3, recency: 0.2 });
  });
});

describe('formatCandidateFormula', () => {
  it('listed row matches the mockup formula', () => {
    const line = formatCandidateFormula({
      profile: DEFAULT_PROFILE,
      components: HIGH,
      score: 0.7485,
      status: 'listed',
      rank: 1,
      topN: 3,
      perspective: 'HUMAN',
    });
    expect(line).toBe('0.60 × 1.00 + 0.25 × 0.00 + 0.15 × 0.99 = 0.75 ≥ floor 0.30 → listed (#1, top 3)');
  });

  it('below-floor row (workbuddy 0.15) shows < floor and hidden for perspective', () => {
    const line = formatCandidateFormula({
      profile: DEFAULT_PROFILE,
      components: LOW,
      score: 0.1485,
      status: 'below floor',
      rank: null,
      topN: 3,
      perspective: 'workbuddy',
    });
    expect(line).toBe('0.60 × 0.00 + 0.25 × 0.00 + 0.15 × 0.99 = 0.15 < floor 0.30 → below floor · hidden for workbuddy');
  });

  it('cut by top N row', () => {
    const line = formatCandidateFormula({
      profile: { ...DEFAULT_PROFILE, topN: 1 },
      components: MID,
      score: 0.477,
      status: 'cut',
      rank: null,
      topN: 1,
      perspective: 'HUMAN',
    });
    expect(line).toBe('0.60 × 0.67 + 0.25 × 0.00 + 0.15 × 0.50 = 0.48 ≥ floor 0.30 → cut by top N (top 1)');
  });

  it('uses the profile floor / topN and the fallback weights when flagged', () => {
    const line = formatCandidateFormula({
      profile: { ...DEFAULT_PROFILE, floor: 0.5, expr: 'broken +' },
      components: HIGH,
      score: 0.75,
      status: 'listed',
      rank: 2,
      topN: 5,
      fallback: true,
      perspective: 'main',
    });
    expect(line).toBe('0.60 × 1.00 + 0.25 × 0.00 + 0.15 × 0.99 = 0.75 ≥ floor 0.50 → listed (#2, top 5)');
  });

  it('non-linear expression shows the expression instead of linear weights', () => {
    const line = formatCandidateFormula({
      profile: { ...DEFAULT_PROFILE, expr: 'max(context, mention)' },
      components: HIGH,
      score: 1,
      status: 'listed',
      rank: 1,
      topN: 3,
      perspective: 'HUMAN',
    });
    expect(line).toBe('max(context, mention) (context 1.00, mention 0.00, recency 0.99) = 1.00 ≥ floor 0.30 → listed (#1, top 3)');
  });
});

describe('labels + meta helpers', () => {
  it('status labels', () => {
    expect(candidateStatusLabel('listed', tr)).toBe('listed');
    expect(candidateStatusLabel('below floor', tr)).toBe('below floor');
    expect(candidateStatusLabel('cut', tr)).toBe('cut by top N');
    expect(candidateCardStatusLabel('listed', tr)).toBe('listed');
    expect(candidateCardStatusLabel('below floor', tr)).toBe('below floor · not listed');
    expect(candidateCardStatusLabel('cut', tr)).toBe('cut by top N');
  });

  it('candidateMeta: from → to/toDesc · project / branch / task · vN · time', () => {
    const b = item('x', HIGH).brief;
    const meta = candidateMeta(b, 'en');
    expect(meta).toContain('main → (负责画用户界面的那位)');
    expect(meta).toContain('studio / gui/user-view / v0');
    expect(meta).toContain('v1');
    expect(candidateCardMeta({ ...b, to: ['studio-dev', 'HUMAN'], toDesc: null })).toBe('main → studio-dev, HUMAN · studio/gui/user-view');
  });

  it('candidateSnippet uses brief.snippet when present, else a hint line', () => {
    const b = item('x', HIGH).brief;
    const hint = candidateSnippet(b, 'en', tr);
    expect(hint).toContain('task');
    expect(hint).toContain('owner main');
    expect(candidateSnippet({ ...b, snippet: 'real snippet' }, 'en', tr)).toBe('real snippet');
  });

  it('zh-CN labels are localized', () => {
    setLocale('zh-CN');
    const zt: TranslateFn = (k, p) => t(k, p);
    expect(candidateStatusLabel('listed', zt)).toBe('listed');
    expect(candidateStatusLabel('below floor', zt)).toBe('低于门槛');
    expect(candidateCardStatusLabel('below floor', zt)).toBe('低于门槛 · 不列出');
    expect(candidateSnippet(item('x', HIGH).brief, 'zh-CN', zt)).toContain('所有者 main');
    const line = formatCandidateFormula({
      profile: DEFAULT_PROFILE,
      components: LOW,
      score: 0.1485,
      status: 'below floor',
      rank: null,
      topN: 3,
      perspective: 'workbuddy',
    });
    // formula is technical / locale-neutral
    expect(line).toContain('below floor');
    setLocale('en');
  });
});

describe('previewSamples (expanded view right column + settings linkage)', () => {
  it('default profile lists all three synthetic samples', () => {
    const p = previewSamples(DEFAULT_PROFILE);
    expect(p.rows).toHaveLength(3);
    expect(p.listedCount).toBe(3);
    expect(p.rows.every((r) => r.listed)).toBe(true);
    // sorted by score desc: A (0.75) > B (0.52) > C (0.45)
    expect(p.rows.map((r) => r.short)).toEqual(['0a2f', 'c40e', 'b8d1']);
    expect(p.rows[0].score).toBeCloseTo(0.6 * 1 + 0.15 * Math.pow(0.5, 1 / 72), 6);
  });

  it('topN cuts lower rows and dims them', () => {
    const p = previewSamples({ ...DEFAULT_PROFILE, topN: 1 });
    expect(p.listedCount).toBe(1);
    expect(p.rows.map((r) => r.status)).toEqual(['listed', 'cut', 'cut']);
    expect(p.rows[1].dim).toBe(true);
  });

  it('floor hides rows below it', () => {
    const p = previewSamples({ ...DEFAULT_PROFILE, floor: 0.6 });
    expect(p.rows.map((r) => r.status)).toEqual(['listed', 'below floor', 'below floor']);
    expect(p.listedCount).toBe(1);
  });

  it('half-life changes recency and follows the expression', () => {
    const slow = previewSamples({ ...DEFAULT_PROFILE, halfLifeH: 168 });
    const fast = previewSamples({ ...DEFAULT_PROFILE, halfLifeH: 6 });
    expect(slow.rows[0].score).toBeGreaterThan(fast.rows[0].score);
    // sample B (age 26h) drops fast with a 6h half-life
    const b = fast.rows.find((r) => r.short === 'c40e')!;
    expect(b.recency).toBeCloseTo(Math.pow(0.5, 26 / 6), 6);
  });

  it('non-linear expression is reflected in sample scores', () => {
    const p = previewSamples({ ...DEFAULT_PROFILE, expr: 'max(context, mention)', floor: 0.5 });
    // sample A: max(1, 0) = 1 → listed; sample C: max(0.33, 0.6) = 0.6 → listed; sample B: max(0.67, 0) = 0.67 → listed
    expect(p.listedCount).toBe(3);
    expect(p.rows.map((r) => r.short)).toEqual(['0a2f', 'c40e', 'b8d1']);
  });

  it('DEFAULT_PROFILE_EXPR is the spec expression', () => {
    expect(DEFAULT_PROFILE_EXPR).toBe('0.60 * context + 0.25 * mention + 0.15 * recency');
  });
});
