/**
 * Settings → Candidate ranking (docs/gui/spec.md §8.3, mockup `[data-panel="candidates"]`).
 *
 * - `Editing for` target: Global defaults or a specific perspective (HUMAN + every
 *   registered agent). Per-perspective overrides are layered over the defaults.
 * - Expression input with live validation (`validateExpression`; invalid → red inline
 *   error + fallback note; the preview table falls back to default weights).
 * - Three weight sliders (context / mention / recency, 0–1 step 0.01) rewrite the
 *   expression through `formatWeightExpression` and keep the preview live.
 * - Floor / Top N / Half-life (6–168h step 6) + live preview table from
 *   `previewSamples(profile)` (listed / cut by top N / below floor, dim rows).
 * - `Save ranking` → `setCandidateProfile(profile, target)` + toast;
 *   `Reset defaults` → `resetCandidateProfile(target)`; `Clear override` → remove override.
 * Note: scores are viewer-relative and the CLI/core scoring stays untouched.
 */

import { useEffect, useMemo, useState } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import { Select } from '../../ui/Select';
import {
  DEFAULT_PROFILE,
  DEFAULT_WEIGHTS,
  PROFILE_LIMITS,
  extractWeights,
  formatScore,
  formatWeightExpression,
  getProfileSettings,
  normalizeWeights,
  previewSamples,
  validateExpression,
  type CandidateProfile,
} from '../../core/candidates';
import { useLocale, type TranslateParams } from '../../i18n/i18n';
import {
  clearCandidateProfile,
  resetCandidateProfile,
  setCandidateProfile,
  useSettings,
} from '../settingsStore';

type Translator = (key: string, params?: TranslateParams) => string;

function numOr(raw: string, fallback: number): number {
  if (raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function CandidatesSection() {
  const { t: rawT } = useLocale();
  const t = rawT as unknown as Translator;
  const settings = useSettings();
  const state = useAppStore();
  const candidateSettings = settings.candidates;
  const agents = state.snapshot?.agents ?? [];

  const perspectiveOptions = useMemo(() => {
    const codes: string[] = ['HUMAN'];
    for (const a of agents) {
      if (a && typeof a.code === 'string' && a.code && !codes.includes(a.code)) codes.push(a.code);
    }
    const active = candidateSettings.activePerspective;
    if (active && active !== 'defaults' && !codes.includes(active)) codes.push(active);
    for (const k of Object.keys(candidateSettings.profiles ?? {})) {
      if (k && !codes.includes(k)) codes.push(k);
    }
    return codes;
  }, [agents, candidateSettings.activePerspective, candidateSettings.profiles]);

  const [target, setTarget] = useState<string>(() => {
    const active = candidateSettings.activePerspective;
    return active && active !== 'defaults' ? active : 'HUMAN';
  });
  const effectiveTarget = target === 'defaults' || perspectiveOptions.includes(target) ? target : 'defaults';

  const saved = useMemo(
    () => getProfileSettings(candidateSettings, effectiveTarget === 'defaults' ? null : effectiveTarget),
    [candidateSettings, effectiveTarget],
  );
  const savedKey = `${effectiveTarget}|${saved.expr}|${saved.floor}|${saved.topN}|${saved.halfLifeH}`;

  const [draft, setDraft] = useState<CandidateProfile>({ ...saved });
  const [weights, setWeights] = useState(() => normalizeWeights(extractWeights(saved.expr) ?? DEFAULT_WEIGHTS));

  /* reload the editor draft when the target or the persisted profile changes */
  useEffect(() => {
    setDraft({ expr: saved.expr, floor: saved.floor, topN: saved.topN, halfLifeH: saved.halfLifeH });
    setWeights(normalizeWeights(extractWeights(saved.expr) ?? DEFAULT_WEIGHTS));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const validation = useMemo(() => validateExpression(draft.expr), [draft.expr]);
  const preview = useMemo(() => previewSamples(draft), [draft]);

  const hasOverride = effectiveTarget !== 'defaults'
    && Object.prototype.hasOwnProperty.call(candidateSettings.profiles ?? {}, effectiveTarget);

  const onExpr = (value: string) => {
    const expr = value.slice(0, 200);
    setDraft((d) => ({ ...d, expr }));
    const w = extractWeights(expr);
    if (w) setWeights(normalizeWeights(w));
  };

  const setWeight = (key: 'context' | 'mention' | 'recency', value: number) => {
    const next = normalizeWeights({ ...weights, [key]: value });
    setWeights(next);
    setDraft((d) => ({ ...d, expr: formatWeightExpression(next) }));
  };

  const saveRanking = () => {
    const profile: CandidateProfile = {
      expr: draft.expr.trim() || DEFAULT_PROFILE.expr,
      floor: clamp(Number.isFinite(draft.floor) ? draft.floor : DEFAULT_PROFILE.floor, PROFILE_LIMITS.floor.min, PROFILE_LIMITS.floor.max),
      topN: clamp(Math.round(Number.isFinite(draft.topN) ? draft.topN : DEFAULT_PROFILE.topN), PROFILE_LIMITS.topN.min, PROFILE_LIMITS.topN.max),
      halfLifeH: clamp(Number.isFinite(draft.halfLifeH) ? draft.halfLifeH : DEFAULT_PROFILE.halfLifeH, PROFILE_LIMITS.halfLifeH.min, PROFILE_LIMITS.halfLifeH.max),
    };
    if (effectiveTarget === 'defaults') {
      setCandidateProfile(profile);
      actions.setToast(t('candidatesSettings.saved'), 'ok');
    } else {
      setCandidateProfile(profile, effectiveTarget);
      actions.setToast(t('candidatesSettings.overrideSaved', { perspective: effectiveTarget }), 'ok');
    }
  };

  const resetRanking = () => {
    if (effectiveTarget === 'defaults') {
      resetCandidateProfile();
      actions.setToast(t('candidatesSettings.resetDefaults'), 'info');
    } else {
      resetCandidateProfile(effectiveTarget);
      actions.setToast(t('candidatesSettings.overrideCleared', { perspective: effectiveTarget }), 'info');
    }
  };

  const clearOverride = () => {
    clearCandidateProfile(effectiveTarget);
    actions.setToast(t('candidatesSettings.overrideCleared', { perspective: effectiveTarget }), 'info');
  };

  const weightLabels: Record<'context' | 'mention' | 'recency', string> = {
    context: t('candidatesSettings.wContext'),
    mention: t('candidatesSettings.wMention'),
    recency: t('candidatesSettings.wRecency'),
  };

  return (
    <section data-panel-inner="candidates">
      <h3 className="set-h">{t('candidatesSettings.title')}</h3>
      <p className="set-sub">
        {t('candidatesSettings.sub')} {t('candidates.viewerRelativeShort')}
      </p>

      <div className="cand-editor-head">
        <span className="tiny">{t('candidatesSettings.editingFor')}</span>
        <Select
          dataAttrs={{ 'data-cand-target': '1' }}
          ariaLabel={t('candidatesSettings.editingFor')}
          value={effectiveTarget}
          onChange={(v) => setTarget(v)}
          options={[
            { value: 'defaults', label: t('candidatesSettings.editingForDefaults') },
            ...perspectiveOptions.map((code) => ({ value: code, label: code })),
          ]}
        />
        <span className="tiny">{t('candidatesSettings.editingForHint')}</span>
      </div>

      <label className="tiny" style={{ display: 'block', marginBottom: 4 }} htmlFor="cand-expr">{t('candidatesSettings.exprLabel')}</label>
      <input
        id="cand-expr"
        className="expr"
        data-cand-expr="1"
        spellCheck={false}
        maxLength={200}
        value={draft.expr}
        aria-invalid={!validation.ok}
        onChange={(e) => onExpr(e.target.value)}
      />
      <div className="expr-help">{t('candidatesSettings.exprHelp')}</div>
      <div className={`expr-err${validation.ok ? ' valid' : ''}`} data-cand-err="1" role={validation.ok ? undefined : 'alert'}>
        {validation.ok
          ? t('candidatesSettings.exprValid')
          : t('candidatesSettings.exprInvalid', { error: validation.error ?? 'invalid' })}
      </div>

      <div className="weights">
        {(['context', 'mention', 'recency'] as const).map((key) => (
          <div className="wbox" key={key}>
            <div className="wl">
              <span>{weightLabels[key]}</span>
              <b>{weights[key].toFixed(2)}</b>
            </div>
            <input
              type="range"
              data-cand-weight={key}
              aria-label={weightLabels[key]}
              min={0}
              max={1}
              step={0.01}
              value={weights[key]}
              onChange={(e) => setWeight(key, Number(e.target.value))}
            />
          </div>
        ))}
      </div>

      <div className="cand-params">
        <label>
          {t('candidatesSettings.floor')}
          <input
            type="number"
            className="inline-num"
            data-cand-floor="1"
            min={PROFILE_LIMITS.floor.min}
            max={PROFILE_LIMITS.floor.max}
            step={PROFILE_LIMITS.floor.step}
            value={Number.isFinite(draft.floor) ? draft.floor : 0}
            onChange={(e) => setDraft((d) => ({ ...d, floor: clamp(numOr(e.target.value, d.floor), PROFILE_LIMITS.floor.min, PROFILE_LIMITS.floor.max) }))}
          />
        </label>
        <label>
          {t('candidatesSettings.topN')}
          <input
            type="number"
            className="inline-num"
            data-cand-topn="1"
            min={PROFILE_LIMITS.topN.min}
            max={PROFILE_LIMITS.topN.max}
            step={PROFILE_LIMITS.topN.step}
            value={Number.isFinite(draft.topN) ? draft.topN : 0}
            onChange={(e) => setDraft((d) => ({ ...d, topN: clamp(Math.round(numOr(e.target.value, d.topN)), PROFILE_LIMITS.topN.min, PROFILE_LIMITS.topN.max) }))}
          />
        </label>
        <label className="cand-half">
          <span>{t('candidatesSettings.halfLife')} <b>{draft.halfLifeH}h</b></span>
          <input
            type="range"
            data-cand-halflife="1"
            aria-label={t('candidatesSettings.halfLife')}
            min={PROFILE_LIMITS.halfLifeH.min}
            max={PROFILE_LIMITS.halfLifeH.max}
            step={PROFILE_LIMITS.halfLifeH.step}
            value={draft.halfLifeH}
            onChange={(e) => setDraft((d) => ({ ...d, halfLifeH: Number(e.target.value) }))}
          />
        </label>
      </div>

      <div className="cand-preview" data-cand-preview="1">
        <div className="cp-row">
          <span>{t('candidates.sample.sample')}</span>
          <span className="num">{t('candidates.sample.context')}</span>
          <span className="num">{t('candidates.sample.mention')}</span>
          <span className="num">{t('candidates.sample.recency')}</span>
          <span className="num">{t('candidates.sample.score')}</span>
          <span className="st">{t('candidates.sample.result')}</span>
        </div>
        {preview.rows.map((row) => {
          const statusText = row.status === 'listed'
            ? t('candidates.listed')
            : row.status === 'cut'
              ? t('candidates.cutByTopN')
              : t('candidates.belowFloor');
          const cls = row.status === 'listed' ? 'ok' : row.status === 'cut' ? 'cut' : 'low';
          return (
            <div key={`${row.short}-${row.name}`} className={`cp-row${row.dim ? ' dim' : ''}`} data-status={row.status}>
              <b>{row.name}</b>
              <span className="num">{formatScore(row.context)}</span>
              <span className="num">{formatScore(row.mention)}</span>
              <span className="num">{formatScore(row.recency)}</span>
              <span className="num sc">{formatScore(row.score)}</span>
              <span className={`st ${cls}`}>{statusText}</span>
            </div>
          );
        })}
      </div>
      <div className="tiny" data-cand-summary="1" style={{ marginTop: 6 }}>
        {t('candidates.summary', {
          listed: preview.listedCount,
          total: preview.total,
          floor: preview.profile.floor.toFixed(2),
          topN: preview.profile.topN,
        })}
      </div>
      {preview.fallback ? (
        <div className="tiny" style={{ marginTop: 4, color: 'var(--warn)' }}>{t('candidatesSettings.exprInvalid', { error: validation.error ?? 'invalid' })}</div>
      ) : null}

      <div className="cand-actions">
        <button type="button" className="ghost" data-cand-reset="1" onClick={resetRanking}>{t('candidatesSettings.resetDefaults')}</button>
        {hasOverride ? (
          <button type="button" className="ghost" data-cand-clear="1" onClick={clearOverride}>{t('candidatesSettings.clearOverride')}</button>
        ) : null}
        <span className="spacer" />
        <button type="button" className="primary" data-cand-save="1" onClick={saveRanking}>{t('candidatesSettings.saveRanking')}</button>
      </div>
    </section>
  );
}
