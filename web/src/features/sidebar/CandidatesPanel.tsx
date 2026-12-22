/**
 * CandidatesPanel — candidate mailbox for the sidebar (§7.1a).
 *
 * - "Viewing as" select (HUMAN + every registered agent); changing it calls
 *   `actions.setPerspective` so the sidebar, expanded view, Settings preview
 *   and Inbox chip count all share `bridge.perspective.v1`.
 * - Candidates come from `GET /api/candidates?as=<perspective>` and are re-ranked
 *   locally with the effective profile (per-perspective overrides allowed).
 * - Listed rows render as cards (score chip, meta, snippet, component badges,
 *   listed badge, Open mail / Ack). When nothing is listed the best below-floor
 *   / cut row is shown dimmed; when there are no items an empty card explains.
 * - Footer notes the expression / floor / topN / half-life and links to
 *   Settings → Candidate ranking (`bridge:open-settings`).
 */

import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { CandidateItem } from '../../api/types';
import { actions, mailKey, useAppStore } from '../../core/appStore';
import { formatScore, type RankedCandidate } from '../../core/candidates';
import { useSettings } from '../../settings/settingsStore';
import { useLocale, type Locale, type TranslateFn } from '../../i18n/i18n';
import { useCandidateRanking } from './candidatesStore';
import {
  candidateCardMeta,
  candidateCardStatusLabel,
  candidateSnippet,
} from './candidateFormat';
import { openSettingsSection } from './events';
import { kindDotClass } from './inboxModel';
import { ExpandIcon, GearIcon } from './icons';

export interface CandidateCardProps {
  row: RankedCandidate<CandidateItem>;
  dim: boolean;
  locale: Locale;
  t: TranslateFn;
  pending: boolean;
  onOpen: () => void;
  onAck: () => void;
  testId?: string;
}

/** Side-panel candidate card (mockup `.cand-card`). */
export function CandidateCard({ row, dim, locale, t, pending, onOpen, onAck, testId }: CandidateCardProps) {
  const b = row.item.brief;
  const s = row.components;
  const cls = `cand-card${dim ? ' dim' : ''}`;
  return (
    <div className={cls} data-testid={testId ?? `cand-card-${row.conv}`} data-conv={row.conv} data-status={row.status}>
      <div className="top">
        <div className="subj">{b.subject || t('edit.untitled')}</div>
        <span className="score">{formatScore(row.score)}</span>
      </div>
      <div className="cand-meta">{candidateCardMeta(b)}</div>
      <div className="cand-snip">{candidateSnippet(b, locale, t)}</div>
      <div className="cand-parts">
        <span className="badge"><i className={`kdot ${kindDotClass(b.kind)}`} />{b.kind || '—'}</span>
        <span className="badge">context {formatScore(s.context)}</span>
        <span className="badge">mention {formatScore(s.mention)}</span>
        <span className="badge">recency {formatScore(s.recency)}</span>
        <span className="badge cand">{candidateCardStatusLabel(row.status, t)}</span>
      </div>
      <div className="cand-actions">
        <button type="button" className="ghost" onClick={onOpen}>{t('candidates.openMail')}</button>
        <button type="button" className="ghost" disabled={pending} onClick={onAck}>{t('candidates.ack')}</button>
      </div>
    </div>
  );
}

export function CandidatesPanel() {
  const { t, locale } = useLocale();
  const { snapshot } = useAppStore();
  const settings = useSettings();
  const perspective = settings.candidates.activePerspective || 'HUMAN';
  const ranking = useCandidateRanking(perspective, snapshot?.generatedAt);
  const [pendingConv, setPendingConv] = useState<string | null>(null);

  const options: { code: string; label: string }[] = [{ code: 'HUMAN', label: t('candidates.perspHuman') }];
  for (const a of snapshot?.agents ?? []) {
    if (!a.code || a.code === 'HUMAN' || options.some((o) => o.code === a.code)) continue;
    options.push({ code: a.code, label: `${a.code} · ${a.role || t('agents.roleNone')}` });
  }
  if (!options.some((o) => o.code === perspective)) options.push({ code: perspective, label: perspective });

  const ackOne = async (conv: string) => {
    setPendingConv(conv);
    try {
      await api.ack(conv);
      actions.setToast(t('candidates.ackDone'), 'ok');
      await actions.refreshSnapshot();
    } catch (e) {
      actions.setToast(t('candidates.ackFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPendingConv(null);
    }
  };

  const shown: RankedCandidate<CandidateItem>[] = ranking.listed.length > 0 ? ranking.listed : (ranking.best ? [ranking.best] : []);
  const dimAll = ranking.listed.length === 0;
  const profile = ranking.profile;

  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('sidebar.candidates')}</span>
        <span className="pill-count" data-testid="candidates-count">{ranking.listed.length}</span>
        <div className="spacer" />
        <button
          type="button"
          className="icon-btn expand-btn"
          title={t('sidebar.expandCandidates')}
          aria-label={t('sidebar.expandCandidates')}
          data-testid="candidates-expand"
          onClick={() => actions.openView('candidates')}
        >
          <ExpandIcon />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('sidebar.candidatesSettings')}
          aria-label={t('sidebar.candidatesSettings')}
          data-testid="candidates-settings"
          onClick={() => openSettingsSection('candidates')}
        >
          <GearIcon />
        </button>
      </div>
      <p className="sv-sub">{t('candidates.subtitle')}</p>
      <div className="persp-row">
        <span>{t('candidates.viewingAs')}</span>
        <select
          className="persp-select"
          title={t('candidates.viewingAsTitle')}
          aria-label={t('candidates.viewingAs')}
          data-testid="cand-persp-select"
          value={perspective}
          onChange={(e) => actions.setPerspective(e.target.value)}
        >
          {options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
        </select>
      </div>
      <div className="sv-scroll" data-testid="cand-scroll">
        {!snapshot ? (
          <div className="side-empty"><div className="se-title">{t('common.loading')}</div></div>
        ) : ranking.error && !ranking.loaded ? (
          <div className="cand-note text-danger" role="alert">{ranking.error}</div>
        ) : ranking.pending && !ranking.loaded ? (
          <div className="side-empty"><div className="se-sub">{t('common.loading')}</div></div>
        ) : shown.length > 0 ? (
          <>
            {dimAll ? (
              <div className="cand-note" data-testid="cand-none-listed">
                {ranking.rows.length > 0
                  ? t('candidates.empty.short')
                  : t('candidates.noCandidatesFor', { perspective })}
              </div>
            ) : null}
            {shown.map((r) => (
              <CandidateCard
                key={r.conv}
                row={r}
                dim={r.status !== 'listed'}
                locale={locale}
                t={t}
                pending={pendingConv === r.conv}
                onOpen={() => actions.openView(mailKey(r.conv))}
                onAck={() => void ackOne(r.conv)}
              />
            ))}
            {dimAll ? <div className="cand-note">{t('candidates.switchHint')}</div> : null}
          </>
        ) : (
          <div className="cand-empty" data-testid="cand-empty">
            <div className="cand-empty-title">{t('candidates.noCandidatesFor', { perspective })}</div>
            <div className="cand-empty-sub">{t('candidates.empty.body')}</div>
          </div>
        )}
        <div className="cand-note" data-testid="cand-note">
          <div>{t('candidates.notePrefix')} <code>{profile.expr}</code></div>
          <div>{t('candidates.noteParams', { floor: formatScore(profile.floor), topN: profile.topN, halfLife: profile.halfLifeH })}</div>
          <div>{t('candidates.viewerRelativeShort')}</div>
          <button type="button" className="link" data-testid="cand-edit-ranking" onClick={() => openSettingsSection('candidates')}>
            {t('candidates.editRanking')}
          </button>
        </div>
      </div>
    </>
  );
}
