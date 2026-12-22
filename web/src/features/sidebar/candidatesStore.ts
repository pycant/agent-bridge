/**
 * Candidate cache + viewer-relative ranking (shared by the Inbox "Candidates"
 * chip count, the Candidates sidebar panel and the expanded Candidates view).
 *
 * Flow (CONTRACTS.md):
 *   1. `GET /api/candidates?as=<perspective>` → items with component scores
 *      (server/mock computes viewer-relative context + mention + recency);
 *   2. locally re-rank with `getProfileSettings(settings, perspective)` +
 *      `rankCandidates(items, profile)` so custom expressions / floor / topN
 *      apply instantly without a refetch.
 *
 * The cache is keyed by perspective and invalidated when `snapshot.generatedAt`
 * changes (new snapshot → candidates are recomputed, e.g. after ack).
 */

import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../api/client';
import { errorMessage } from '../../api/errors';
import type { CandidateItem, CandidateResponse } from '../../api/types';
import {
  getProfileSettings,
  rankCandidates,
  type CandidateProfile,
  type RankedCandidate,
} from '../../core/candidates';
import { useSettings, type Settings } from '../../settings/settingsStore';

export const DEFAULT_PERSPECTIVE = 'HUMAN';

export interface CandidateRanking {
  perspective: string;
  profile: CandidateProfile;
  /** all returned candidates, ranked by the effective profile (listed first) */
  rows: RankedCandidate<CandidateItem>[];
  /** rows with status === 'listed' (rank 1..topN) */
  listed: RankedCandidate<CandidateItem>[];
  /** best below-floor / cut row when nothing is listed (null when listed exist or no items) */
  best: RankedCandidate<CandidateItem> | null;
  contextUsed: CandidateResponse['contextUsed'];
  pending: boolean;
  loaded: boolean;
  error: string | null;
}

interface CacheEntry {
  key: string;
  pending: boolean;
  resp: CandidateResponse | null;
  error: string | null;
}

const cache = new Map<string, CacheEntry>();
const listeners = new Set<() => void>();
let version = 0;

function bump(): void {
  version += 1;
  for (const fn of Array.from(listeners)) {
    try { fn(); } catch { /* ignore */ }
  }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function getVersion(): number {
  return version;
}

function snapKey(generatedAt: string | null | undefined): string {
  return generatedAt ?? 'none';
}

function normalizePerspective(p: string | null | undefined): string {
  return String(p ?? '').trim() || DEFAULT_PERSPECTIVE;
}

/**
 * Ensure candidates for `perspective` at snapshot `generatedAt` are loaded
 * (or loading). No-op when fresh or already in flight; `force` refetches.
 */
export function ensureCandidates(perspective: string, generatedAt: string | null | undefined, force = false): void {
  const p = normalizePerspective(perspective);
  const key = snapKey(generatedAt);
  const cur = cache.get(p);
  if (!force && cur && cur.key === key && (cur.pending || cur.resp)) return;
  const keep = cur && cur.key === key ? cur.resp : null;
  cache.set(p, { key, pending: true, resp: keep, error: null });
  bump();
  api.candidates({ as: p }).then(
    (resp) => {
      cache.set(p, { key, pending: false, resp: resp ?? null, error: null });
      bump();
    },
    (e) => {
      cache.set(p, { key, pending: false, resp: null, error: errorMessage(e) });
      bump();
    },
  );
}

/** Drop every cached candidate response (tests / perspective reset). */
export function clearCandidatesCache(): void {
  cache.clear();
  bump();
}

/** Inspect the cache without React (tests). */
export function peekCandidates(perspective: string, generatedAt: string | null | undefined): CacheEntry | null {
  const key = snapKey(generatedAt);
  const entry = cache.get(normalizePerspective(perspective));
  return entry && entry.key === key ? entry : null;
}

/** Pure: rank a candidate response with a profile (no React, no cache). */
export function rankCandidateResponse(
  resp: CandidateResponse | null | undefined,
  profile: CandidateProfile,
  perspective: string = DEFAULT_PERSPECTIVE,
): CandidateRanking {
  const p = normalizePerspective(perspective);
  const items = resp?.items ?? [];
  const rows = rankCandidates(items, profile);
  const listed = rows.filter((r) => r.status === 'listed');
  return {
    perspective: p,
    profile,
    rows,
    listed,
    best: listed.length === 0 && rows.length > 0 ? rows[0] : null,
    contextUsed: resp?.contextUsed ?? null,
    pending: false,
    loaded: Boolean(resp),
    error: null,
  };
}

/** Pure: rank items with the settings' effective profile for `perspective`. */
export function rankForSettings(items: CandidateItem[], settings: Settings, perspective: string): CandidateRanking {
  const p = normalizePerspective(perspective);
  const profile = getProfileSettings(settings, p);
  return rankCandidateResponse(
    { perspective: p, contextUsed: null, items },
    profile,
    p,
  );
}

/**
 * Reactive candidate ranking for a perspective. Triggers a fetch when the
 * cache has no fresh response for `generatedAt`; re-ranks locally whenever
 * settings (expression / floor / topN) change.
 */
export function useCandidateRanking(perspective: string, generatedAt: string | null | undefined): CandidateRanking {
  const settings = useSettings();
  useSyncExternalStore(subscribe, getVersion, getVersion);
  const p = normalizePerspective(perspective);
  const gk = snapKey(generatedAt);
  useEffect(() => {
    ensureCandidates(p, generatedAt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, gk]);
  const entry = cache.get(p);
  const fresh = entry && entry.key === gk ? entry : null;
  const profile = getProfileSettings(settings, p);
  const ranked = rankCandidateResponse(fresh?.resp ?? null, profile, p);
  return {
    ...ranked,
    pending: fresh ? fresh.pending : true,
    loaded: Boolean(fresh?.resp),
    error: fresh?.error ?? null,
  };
}

/** Set of conv ids listed for the perspective (Inbox chip filter + count). */
export function listedConvSet(ranking: CandidateRanking): Set<string> {
  const out = new Set<string>();
  for (const r of ranking.listed) out.add(r.conv);
  return out;
}
