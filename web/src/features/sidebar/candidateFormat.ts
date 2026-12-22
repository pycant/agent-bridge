/**
 * Candidate display helpers shared by the Candidates sidebar panel and the
 * expanded Candidates view: meta/snippet lines, status labels, linear weights
 * and the substituted formula row.
 */

import type { BriefItem, CandidateComponents } from '../../api/types';
import {
  DEFAULT_WEIGHTS,
  extractWeights,
  formatScore,
  type CandidateProfile,
  type CandidateStatus,
} from '../../core/candidates';
import { formatTime, type Locale, type TranslateFn } from '../../i18n/i18n';

export type CandidateWeights = { context: number; mention: number; recency: number };

/**
 * Linear weights for the `× w` column labels:
 *  - invalid expression (ranked with the default fallback) → DEFAULT_WEIGHTS
 *  - valid linear expression → extracted coefficients
 *  - valid non-linear expression (`min(...)`, `pow(...)`, …) → null (`× expr`)
 */
export function candidateWeights(profile: CandidateProfile, fallback = false): CandidateWeights | null {
  if (fallback) return { context: DEFAULT_WEIGHTS.context, mention: DEFAULT_WEIGHTS.mention, recency: DEFAULT_WEIGHTS.recency };
  const w = extractWeights(profile.expr);
  if (!w) return null;
  return { context: w.context, mention: w.mention, recency: w.recency };
}

export interface FormulaInput {
  profile: CandidateProfile;
  components: CandidateComponents;
  score: number;
  status: CandidateStatus;
  rank: number | null;
  topN: number;
  fallback?: boolean;
  perspective: string;
}

/**
 * Substituted formula line, e.g.
 * `0.60 × 1.00 + 0.25 × 0.00 + 0.15 × 0.99 = 0.75 ≥ floor 0.30 → listed (#1, top 3)`
 * `0.60 × 0.00 + 0.25 × 0.00 + 0.15 × 0.99 = 0.15 < floor 0.30 → below floor · hidden for workbuddy`
 */
export function formatCandidateFormula(inp: FormulaInput): string {
  const { profile, components, score, status, rank, topN, fallback, perspective } = inp;
  const w = candidateWeights(profile, Boolean(fallback));
  const lhs = w
    ? `${w.context.toFixed(2)} × ${formatScore(components.context)} + ${w.mention.toFixed(2)} × ${formatScore(components.mention)} + ${w.recency.toFixed(2)} × ${formatScore(components.recency)}`
    : `${profile.expr.trim()} (context ${formatScore(components.context)}, mention ${formatScore(components.mention)}, recency ${formatScore(components.recency)})`;
  const sc = formatScore(score);
  const floor = formatScore(profile.floor);
  if (status === 'listed') return `${lhs} = ${sc} ≥ floor ${floor} → listed (#${rank ?? 1}, top ${topN})`;
  if (status === 'below floor') return `${lhs} = ${sc} < floor ${floor} → below floor · hidden for ${perspective}`;
  return `${lhs} = ${sc} ≥ floor ${floor} → cut by top N (top ${topN})`;
}

/** Localized status label for badges (`listed` / `below floor` / `cut by top N`). */
export function candidateStatusLabel(status: CandidateStatus, t: TranslateFn): string {
  if (status === 'listed') return t('candidates.listed');
  if (status === 'below floor') return t('candidates.belowFloor');
  return t('candidates.cutByTopN');
}

/** Status label for the dimmed side card: below floor reads `below floor · not listed`. */
export function candidateCardStatusLabel(status: CandidateStatus, t: TranslateFn): string {
  if (status === 'listed') return t('candidates.listed');
  if (status === 'below floor') return t('candidates.belowFloorNotListed');
  return t('candidates.cutByTopN');
}

function briefVersion(b: BriefItem): number {
  const v = b.latestVer ?? b.version ?? 1;
  return Number.isFinite(Number(v)) ? Number(v) : 1;
}

function briefTime(b: BriefItem, locale: Locale): string {
  return formatTime(b.updatedAt || b.ts || '', locale);
}

/** `from → (toDesc)` (or recipients) + project / branch / task + version + time. */
export function candidateMeta(b: BriefItem, locale: Locale): string {
  const to = Array.isArray(b.to) && b.to.length ? b.to.join(', ') : (b.toDesc ? `(${b.toDesc})` : '—');
  const path = [b.project || '-', b.branch || '-', b.task || '-'].join(' / ');
  const time = briefTime(b, locale);
  return `${b.from || '—'} → ${to} · ${path} · v${briefVersion(b)}${time ? ` · ${time}` : ''}`;
}

/** `from → toDesc · project/branch` (compact side card line). */
export function candidateCardMeta(b: BriefItem): string {
  const to = Array.isArray(b.to) && b.to.length ? b.to.join(', ') : (b.toDesc ? `(${b.toDesc})` : '—');
  return `${b.from || '—'} → ${to} · ${b.project || '-'}/${b.branch || '-'}`;
}

/** Brief snippet when present, else a deterministic hint line (kind · owner · time). */
export function candidateSnippet(b: BriefItem, locale: Locale, t: TranslateFn): string {
  const snip = typeof b.snippet === 'string' ? b.snippet.trim() : '';
  if (snip) return snip;
  const time = briefTime(b, locale);
  return `${b.kind || '—'} · ${t('inbox.owner', { owner: b.owner || '—' })}${time ? ` · ${time}` : ''}`;
}
