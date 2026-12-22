/**
 * CandidatesView — expanded Candidates tab view (§7.1d).
 *
 * - `Viewing as` pill bar (HUMAN + every registered agent); switching calls
 *   `actions.setPerspective` (shared `bridge.perspective.v1`).
 * - Left: best ranked candidate for the current perspective — rank, status
 *   badge, big score, subject / meta / snippet, three component bars with
 *   values + `× weight`, substituted formula line, Open mail / Ack. Below floor
 *   → dashed card, struck-through score, `... < floor ... → below floor · hidden
 *   for <persp>`.
 * - Right: "How the rule ranks" synthetic sample table (previewSamples(profile),
 *   live with Settings) + "Why candidates are separate".
 * - Header tools: Edit ranking → `bridge:open-settings` {section:'candidates'},
 *   Ack all → acks every listed candidate then refreshes the snapshot.
 */

import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { formatScore, previewSamples, type CandidateProfile } from '../../core/candidates';
import type { CandidateComponents } from '../../api/types';
import { useSettings } from '../../settings/settingsStore';
import { useLocale, type I18nKey, type TranslateFn } from '../../i18n/i18n';
import { useCandidateRanking } from '../sidebar/candidatesStore';
import {
  candidateMeta,
  candidateSnippet,
  candidateStatusLabel,
  candidateWeights,
  formatCandidateFormula,
} from '../sidebar/candidateFormat';
import { openSettingsSection } from '../sidebar/events';
import { kindDotClass } from '../sidebar/inboxModel';
import { openMailInView } from './nav';

const COMP_KEYS: { key: keyof CandidateComponents; label: I18nKey }[] = [
  { key: 'context', label: 'candidates.context' },
  { key: 'mention', label: 'candidates.mention' },
  { key: 'recency', label: 'candidates.recency' },
];

export function componentWeightLabel(k: keyof CandidateComponents, profile: CandidateProfile, fallback: boolean, t: TranslateFn): string {
  const w = candidateWeights(profile, fallback);
  if (!w) return t('candidates.weightedExpr');
  return t('candidates.weighted', { w: w[k].toFixed(2) });
}

export function CandidatesView({ viewKey }: ViewProps) {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const settings = useSettings();
  const perspective = settings.candidates.activePerspective || 'HUMAN';
  const ranking = useCandidateRanking(perspective, snapshot?.generatedAt);
  const [pending, setPending] = useState<string | null>(null);

  const profile = ranking.profile;
  const samples = previewSamples(profile);

  // perspective pills: HUMAN + every snapshot agent (+ current if unlisted)
  const pillCodes: string[] = ['HUMAN'];
  for (const a of snapshot?.agents ?? []) {
    if (a.code && !pillCodes.includes(a.code)) pillCodes.push(a.code);
  }
  if (!pillCodes.includes(perspective)) pillCodes.push(perspective);

  const ctx = ranking.contextUsed;
  const ctxHint = t('candidates.viewerContext', {
    project: ctx?.project ?? '—',
    branch: ctx?.branch ?? '—',
    task: ctx?.task ?? '—',
  });
  const noListed = ranking.loaded && ranking.listed.length === 0;
  const top = ranking.listed[0] ?? ranking.rows[0] ?? null;
  const topListed = Boolean(top && top.status === 'listed');

  const ackOne = async (conv: string) => {
    setPending(`ack:${conv}`);
    try {
      await api.ack(conv);
      actions.setToast(t('candidates.ackDone'), 'ok');
      await actions.refreshSnapshot();
    } catch (e) {
      actions.setToast(t('candidates.ackFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(null);
    }
  };

  const ackAll = async () => {
    const targets = ranking.listed.map((r) => r.conv);
    if (!targets.length) {
      actions.setToast(t('candidates.ackNone'), 'info');
      return;
    }
    setPending('all');
    let done = 0;
    try {
      for (const conv of targets) {
        await api.ack(conv);
        done += 1;
      }
      actions.setToast(t('inbox.bulk.acked', { n: done }), 'ok');
    } catch (e) {
      actions.setToast(t('candidates.ackFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(null);
      await actions.refreshSnapshot();
    }
  };

  return (
    <div className="sidebar-view" data-testid="candidates-view">
      <div className="xv-head">
        <div className="xv-head-text">
          <div className="kicker">{t('views.kicker')}</div>
          <h2>{t('candidates.sideTitle')}</h2>
          <p>{t('candidates.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button type="button" className="ghost" data-testid="cand-view-edit" onClick={() => openSettingsSection('candidates')}>
            {t('candidates.editRanking')}
          </button>
          <button type="button" className="ghost" data-testid="cand-view-ack-all" disabled={pending !== null} onClick={() => void ackAll()}>
            {t('candidates.ackAll')}
          </button>
        </div>
      </div>

      <div className="persp-bar">
        <span className="tiny">{t('candidates.viewingAs')}</span>
        <div className="persp-pills" role="tablist" aria-label={t('candidates.viewingAs')}>
          {pillCodes.map((code) => (
            <button
              key={code}
              type="button"
              role="tab"
              aria-selected={perspective === code}
              className={`persp-pill${perspective === code ? ' on' : ''}`}
              data-persp={code}
              data-testid={`persp-pill-${code}`}
              onClick={() => actions.setPerspective(code)}
            >
              {code}
            </button>
          ))}
        </div>
        <span className="tiny" data-testid="cand-view-ctx">
          {ctxHint}{noListed ? ` · ${t('candidates.scoreBelowFloor')}` : ''}
        </span>
      </div>

      <div className="xv-body">
        <div className="xv-col xv-col-main">
          {!snapshot ? (
            <div className="xcard"><div className="tiny">{t('common.loading')}</div></div>
          ) : !top && ranking.pending && !ranking.loaded ? (
            <div className="xcard" data-testid="cand-view-loading"><div className="tiny">{t('common.loading')}</div></div>
          ) : !top ? (
            <div className="xcard" data-testid="cand-view-empty">
              <div className="cand-major-top">
                <span className="rank">{t('candidates.rankNone')}</span>
              </div>
              <div className="cand-major-title">{t('candidates.noCandidatesFor', { perspective })}</div>
              <div className="cand-major-snip">{t('candidates.empty.body')}</div>
              <div className="tiny">{t('candidates.switchHint')}</div>
            </div>
          ) : (
            <div className={`xcard${topListed ? '' : ' notlisted'}`} data-testid="cand-major" data-status={top.status} data-conv={top.conv}>
              <div className="cand-major-top">
                <span className="rank" data-testid="cand-rank">{top.rank ? t('candidates.rank', { n: top.rank }) : t('candidates.rankNone')}</span>
                <span className="badge cand" data-testid="cand-status">{candidateStatusLabel(top.status, t)}</span>
                <span className="score-big" data-testid="cand-score">{formatScore(top.score)}</span>
              </div>
              <div className="cand-major-title">{top.item.brief.subject || t('edit.untitled')}</div>
              <div className="cand-major-meta">
                {candidateMeta(top.item.brief, locale)} · <span className="badge"><i className={`kdot ${kindDotClass(top.item.brief.kind)}`} />{top.item.brief.kind || '—'}</span>
              </div>
              <div className="cand-major-snip">{candidateSnippet(top.item.brief, locale, t)}</div>

              {COMP_KEYS.map(({ key, label }) => {
                const val = top.components[key];
                const pct = Math.round(Math.max(0, Math.min(1, val)) * 100);
                return (
                  <div className="comp-row" key={key} data-testid={`comp-${key}`}>
                    <span className="cn">{t(label)}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ width: `${pct}%` }} /></span>
                    <span className="cv" data-testid={`comp-${key}-val`}>{formatScore(val)}</span>
                    <span className="cs">{componentWeightLabel(key, profile, top.fallback, t)}</span>
                  </div>
                );
              })}

              <div className="formula" data-testid="cand-formula">
                {formatCandidateFormula({
                  profile,
                  components: top.components,
                  score: top.score,
                  status: top.status,
                  rank: top.rank,
                  topN: profile.topN,
                  fallback: top.fallback,
                  perspective,
                })}
              </div>

              <div className="cand-major-actions">
                <button type="button" className="ghost" data-testid="cand-open-mail" onClick={() => openMailInView(top.conv, viewKey)}>
                  {t('candidates.openMail')}
                </button>
                <button type="button" className="ghost" data-testid="cand-ack" disabled={pending !== null} onClick={() => void ackOne(top.conv)}>
                  {t('candidates.ack')}
                </button>
              </div>
            </div>
          )}

          <div className="xnote" data-testid="cand-view-note">
            <b>{t('candidates.viewerRelative')}</b>{' '}
            {t('candidates.notePrefix')} <code>{profile.expr}</code> · {t('candidates.noteParams', { floor: formatScore(profile.floor), topN: profile.topN, halfLife: profile.halfLifeH })}
          </div>
        </div>

        <div className="xv-col xv-col-side">
          <div className="xcard">
            <div className="xcard-h">
              <b>{t('candidates.howTitle')}</b>
              <span className="tiny">{t('candidates.syntheticSamples')}</span>
            </div>
            <div className="sim-table" id="cand-samples" data-testid="cand-samples">
              <div className="sim-row h">
                <span>{t('candidates.sample.sample')}</span>
                <span className="rnum">{t('candidates.sample.score')}</span>
                <span className="rsc">{t('candidates.sample.result')}</span>
              </div>
              {samples.rows.map((r) => (
                <div key={r.name} className={`sim-row${r.listed ? '' : ' dim'}`} data-status={r.status} data-testid={`sample-${r.short}`}>
                  <span className="rname" title={r.name}>{r.name}</span>
                  <span className="rnum">{formatScore(r.score)}</span>
                  <span className="rsc" style={{ color: r.listed ? 'var(--accent)' : 'var(--faint)' }}>{candidateStatusLabel(r.status, t)}</span>
                </div>
              ))}
            </div>
            <div className="tiny sim-foot">{t('candidates.samplesLive')}</div>
          </div>
          <div className="xcard">
            <div className="xcard-h"><b>{t('candidates.whySeparate')}</b></div>
            <div className="tiny why-body">{t('candidates.whySeparateBody')}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
