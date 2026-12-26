/**
 * MailView — the mail reader tab (`mail:<conv>`).
 *
 * Layout follows docs/gui/mockup.html: kicker → subject → meta badges → version
 * bar (v1..vN + Ack / Diff / Reply) → optional inline diff → body (lead line,
 * paragraphs, numbered items, inline code) → footer with progressive disclosure
 * (`Load next` / `Load all`; default window 0–300 chars).
 *
 * Data comes from the app store (`snapshot`) + `api.show` / `api.diff` / `api.ack`.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { actions, convFromKey, editKey, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { api, errorMessage } from '../../api/client';
import type { DiffResult } from '../../api/types';
import { formatDateTime, useLocale } from '../../i18n/i18n';
import { centerText } from './text';
import { buildThreadChain, threadCardTitle } from './threadChain';
import { TriggerBadge } from '../trigger/TriggerBadge';
import {
  MAIL_PAGE_SIZE,
  buildDiffView,
  fromWindow,
  kindClass,
  mergeWindow,
  parseBody,
  rangeForInitial,
  rangeForNext,
  tokenizeInline,
  windowHasMore,
  type WindowTextState,
} from './helpers';

interface DiffState {
  loading: boolean;
  error: string | null;
  data: DiffResult | null;
  a: number;
  b: number;
}

const EMPTY_DIFF: DiffState = { loading: false, error: null, data: null, a: 0, b: 0 };

/** Render inline `` `code` `` spans inside a line of body text. */
function renderInline(text: string): ReactNode {
  const tokens = tokenizeInline(text);
  if (tokens.length === 1 && tokens[0].type === 'text') return tokens[0].value;
  return tokens.map((tk, i) => (tk.type === 'code' ? <code key={i}>{tk.value}</code> : tk.value));
}

function MailSkeleton({ label }: { label: string }) {
  return (
    <div className="center-inner" data-testid="mail-loading" aria-busy="true" aria-label={label}>
      <div className="sk sk-kicker" />
      <div className="sk sk-title" />
      <div className="sk sk-meta" />
      <div className="sk sk-bar" />
      <div className="sk sk-line" />
      <div className="sk sk-line mid" />
      <div className="sk sk-line" />
      <div className="sk sk-line short" />
      <div className="sk sk-line mid" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function MailView({ viewKey }: ViewProps) {
  const state = useAppStore();
  const snapshot = state.snapshot;
  const { t, locale } = useLocale();
  const convId = convFromKey(viewKey) ?? '';
  const conv = useMemo(
    () => (convId && snapshot ? snapshot.conversations.find((c) => c.conv === convId) ?? null : null),
    [snapshot, convId],
  );
  const hasConv = !!conv;
  const latestVer = conv?.latestVer ?? 1;

  const [selectedVer, setSelectedVer] = useState<number | null>(null);
  const ver = selectedVer === null ? latestVer : Math.min(Math.max(1, selectedVer), latestVer);

  const [win, setWin] = useState<WindowTextState | null>(null);
  const [winErr, setWinErr] = useState<string | null>(null);
  const [winLoading, setWinLoading] = useState(false);
  const [moreLoading, setMoreLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffState, setDiffState] = useState<DiffState>(EMPTY_DIFF);
  const [diffTick, setDiffTick] = useState(0);
  const [ackPending, setAckPending] = useState(false);

  const seqRef = useRef(0);
  const winRef = useRef<WindowTextState | null>(null);
  winRef.current = win;

  // switching conversation → drop per-conversation UI state
  useEffect(() => {
    setSelectedVer(null);
    setDiffOpen(false);
    setWin(null);
    setWinErr(null);
    winRef.current = null;
  }, [convId]);

  // fetch the visible window; on snapshot refresh keep the already-expanded text extent
  const generatedAt = snapshot?.generatedAt ?? '';
  useEffect(() => {
    if (!hasConv) return;
    const prev = winRef.current;
    const same = !!prev && prev.conv === convId && prev.ver === ver;
    const range = rangeForInitial(same && prev ? prev.end : 0);
    const seq = ++seqRef.current;
    let alive = true;
    setMoreLoading(false);
    if (!same) {
      winRef.current = null;
      setWin(null);
      setWinErr(null);
      setWinLoading(true);
    }
    api
      .show(convId, { ver, range })
      .then((resp) => {
        if (!alive || seq !== seqRef.current) return;
        const next = fromWindow(resp);
        winRef.current = next;
        setWin(next);
        setWinErr(null);
        setWinLoading(false);
      })
      .catch((e: unknown) => {
        if (!alive || seq !== seqRef.current) return;
        setWinErr(errorMessage(e));
        setWinLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [convId, ver, latestVer, generatedAt, hasConv, reloadTick]);

  // diff of the selected version against its predecessor
  useEffect(() => {
    if (!diffOpen || !hasConv || ver <= 1) return;
    let cancelled = false;
    const a = ver - 1;
    const b = ver;
    setDiffState({ loading: true, error: null, data: null, a, b });
    api
      .diff(convId, a, b)
      .then((data) => {
        if (!cancelled) setDiffState({ loading: false, error: null, data, a, b });
      })
      .catch((e: unknown) => {
        if (!cancelled) setDiffState({ loading: false, error: errorMessage(e), data: null, a, b });
      });
    return () => {
      cancelled = true;
    };
  }, [diffOpen, convId, ver, hasConv, diffTick]);

  const loadMore = useCallback(
    async (mode: 'next' | 'all') => {
      const cur = winRef.current;
      if (!cur || cur.conv !== convId) return;
      const range = mode === 'all' ? 'full' : rangeForNext(cur);
      if (!range) return;
      const seq = ++seqRef.current;
      setMoreLoading(true);
      try {
        const resp = await api.show(cur.conv, { ver: cur.ver, range });
        if (seq !== seqRef.current) return;
        const base = winRef.current && winRef.current.conv === cur.conv && winRef.current.ver === cur.ver ? winRef.current : cur;
        const merged = mergeWindow(base, resp);
        winRef.current = merged;
        setWin(merged);
        setWinErr(null);
      } catch (e) {
        if (seq !== seqRef.current) return;
        setWinErr(errorMessage(e));
      } finally {
        if (seq === seqRef.current) setMoreLoading(false);
      }
    },
    [convId],
  );

  const onAck = useCallback(async () => {
    if (!conv) return;
    if ((conv.readBy ?? []).includes('HUMAN') || ackPending) return;
    setAckPending(true);
    try {
      await api.ack(conv.conv);
      actions.setToast(t('mail.ackDone'), 'ok');
      await actions.refreshSnapshot();
    } catch (e) {
      actions.setToast(errorMessage(e), 'error');
    } finally {
      setAckPending(false);
    }
  }, [conv, ackPending, t]);

  const onReply = useCallback(() => {
    if (!conv) return;
    const group = state.groups.find((g) => g.tabs.includes(viewKey));
    const gid = group?.id ?? state.activeGid;
    actions.openView(editKey(conv.conv), { gid });
  }, [conv, state.groups, state.activeGid, viewKey]);

  const diffView = useMemo(() => (diffState.data ? buildDiffView(diffState.data) : null), [diffState.data]);
  const parsed = useMemo(() => parseBody(win?.text ?? ''), [win?.text]);

  /* ---------------- no snapshot / conversation missing ---------------- */

  if (!snapshot) {
    if (state.ui.error) {
      return (
        <div className="center-view mail-view" data-testid="mail-view">
          <div className="center-inner" data-testid="mail-error">
            <div className="banner error mail-banner">
              <div className="grow">{state.ui.error}</div>
              <button type="button" className="ghost" onClick={() => void actions.refreshSnapshot()}>
                {t('common.retry')}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="center-view mail-view" data-testid="mail-view">
        <MailSkeleton label={t('mail.loading')} />
      </div>
    );
  }

  if (!conv) {
    return (
      <div className="center-view mail-view" data-testid="mail-view">
        <div className="center-inner" data-testid="mail-not-found">
          <div className="banner info mail-banner">
            <div className="grow">
              {t('mail.notFound')} <code className="mono">{convId || '—'}</code>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- derived values ---------------- */

  const versionInfo = conv.versions?.find((v) => v.ver === ver);
  const timeIso = versionInfo?.ts || conv.updatedAt || conv.createdAt || '';
  const total = win?.total ?? 0;
  const acked = (conv.readBy ?? []).includes('HUMAN');
  const deleted = conv.status === 'deleted' || !!win?.deleted;
  const hasMore = !!win && windowHasMore(win);
  const toLabel = conv.to?.length ? conv.to.join(', ') : conv.toDesc ? conv.toDesc : '—';
  const kindLabel = conv.kind === 'decision_request' ? centerText(locale, 'mail.kindDecision') : conv.kind;
  const vstate = !win
    ? t('mail.loading')
    : ver === conv.latestVer
      ? centerText(locale, 'mail.vstateLatest', { chars: total })
      : t('mail.versionState', { ver, latest: conv.latestVer, chars: total });
  const versions = Array.from({ length: Math.max(1, conv.latestVer) }, (_, i) => i + 1);

  const onPickVer = (n: number) => {
    if (n === ver) return;
    setSelectedVer(n === conv.latestVer ? null : n);
  };

  return (
    <div className="center-view mail-view" data-testid="mail-view" data-conv={conv.conv} data-ver={ver}>
      <div className="center-inner">
        <div className="kicker">
          {conv.project} · {conv.branch} · {conv.task}
        </div>
        <h1>{conv.subject || win?.subject || '—'}</h1>

        <div className="mail-meta">
          <span>
            <b>{conv.from}</b> → <b>{toLabel}</b>
          </span>
          <span className="dotsep" aria-hidden="true" />
          <span title={timeIso}>{formatDateTime(timeIso, { locale })}</span>
          <span className="badge">
            <i className={`kdot k-${kindClass(conv.kind)}`} aria-hidden="true" />
            {kindLabel}
          </span>
          {conv.priority === 'high' && <span className="badge badge-high">{t('inbox.priorityHigh')}</span>}
          <span className="badge">{centerText(locale, 'mail.verOf', { ver, latest: conv.latestVer })}</span>
          {conv.toDesc && (
            <span className="badge cand" title={conv.toDesc}>
              {t('mail.readOnlyCandidate')}
            </span>
          )}
          <TriggerBadge conv={conv.conv} latestVer={conv.latestVer} readBy={conv.readBy} />
        </div>

        {(() => {
          const thread = buildThreadChain(snapshot?.conversations, conv.conv);
          if (thread.convs.length <= 1) return null;
          return (
            <div className="thread-strip" data-testid="mail-thread-strip">
              <div className="ts-head">
                <span>{locale.startsWith('zh') ? `往来线程 · 共 ${thread.total} 封` : `Thread · ${thread.total} messages`}</span>
                <span className="ts-hint">{locale.startsWith('zh') ? '（同一 replyTo 链上的往返邮件）' : ''}</span>
              </div>
              <div className="ts-cards">
                {thread.convs.map((c, idx) => {
                  const on = c.conv === conv.conv;
                  const ts = c.createdAt || c.versions?.[0]?.ts || c.updatedAt || '';
                  return (
                    <button
                      key={c.conv}
                      type="button"
                      className={`ts-card${on ? ' on' : ''}${c.status === 'deleted' ? ' is-deleted' : ''}`}
                      data-testid={`thread-card-${c.conv}`}
                      title={`${c.subject} (${c.from} → ${(c.to || []).join(',') || c.toDesc || '-'}) · v${c.latestVer} · ${shortTime(ts)}`}
                      onClick={() => { if (!on) actions.openView(`mail:${c.conv}`); }}
                    >
                      <span className="ts-idx">#{idx + 1}</span>
                      <span className="ts-subj">{threadCardTitle(c)}</span>
                      <span className="ts-from">{c.from} → {(c.to || []).slice(0, 2).join(',')}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {deleted && (
          <div className="banner warn mail-banner" data-testid="mail-deleted-banner">
            <div className="grow">
              <b>{t('mail.deletedTombstone')}</b> · {centerText(locale, 'mail.tombstoneHint')}
            </div>
          </div>
        )}

        <div className="verbar">
          <div className="vbtns" role="group" aria-label={t('details.versions')}>
            {versions.map((n) => {
              const active = n === ver;
              const title = n === conv.latestVer ? centerText(locale, 'mail.vstateLatest', { chars: total }) : t('mail.version', { ver: n });
              return (
                <button
                  key={n}
                  type="button"
                  className={`vbtn${active ? ' on' : ''}`}
                  data-testid={`mail-ver-${n}`}
                  aria-pressed={active}
                  title={title}
                  disabled={winLoading}
                  onClick={() => onPickVer(n)}
                >
                  {t('mail.version', { ver: n })}
                </button>
              );
            })}
          </div>
          <span className="vstate" data-testid="mail-vstate">
            {vstate}
          </span>
          <div className="spacer" />
          <div className="mail-actions">
            <button
              type="button"
              className={`ghost${acked ? ' done' : ''}`}
              data-testid="mail-ack"
              title={centerText(locale, 'mail.ackTitle')}
              disabled={acked || ackPending || conv.status === 'deleted'}
              onClick={() => void onAck()}
            >
              {acked ? t('mail.acked') : t('mail.ack')}
            </button>
            <button
              type="button"
              className={`ghost${diffOpen ? ' on' : ''}`}
              data-testid="mail-diff"
              title={centerText(locale, 'mail.diffTitle')}
              aria-pressed={diffOpen}
              disabled={ver <= 1}
              onClick={() => setDiffOpen((o) => !o)}
            >
              {t('mail.diff')}
            </button>
            <button
              type="button"
              className="ghost"
              data-testid="mail-reply"
              title={centerText(locale, 'mail.replyTitle')}
              onClick={onReply}
            >
              {t('mail.reply')}
            </button>
          </div>
        </div>

        {diffOpen && (
          <div className="inline-diff" data-testid="mail-diff-panel">
            {ver <= 1 ? (
              <div className="dl ctx diff-note">{centerText(locale, 'mail.diffNoPrev')}</div>
            ) : diffState.loading ? (
              <div className="dl ctx diff-note" aria-busy="true">
                {t('mail.loading')}
              </div>
            ) : diffState.error ? (
              <div className="dl ctx diff-note diff-err">
                <span className="grow">
                  {centerText(locale, 'mail.diffLoadError')} {diffState.error}
                </span>
                <button type="button" className="foot-btn" onClick={() => setDiffTick((x) => x + 1)}>
                  {t('mail.retry')}
                </button>
              </div>
            ) : diffView ? (
              <>
                <div className="dh">
                  <span>{t('mail.compare', { a: diffView.a, b: diffView.b })}</span>
                  <span className="tiny mono">{diffView.bodyChanged ? t('mail.diffBodyChanged') : ''}</span>
                </div>
                {diffView.identical ? (
                  <div className="dl ctx diff-note">{t('mail.diffIdentical')}</div>
                ) : (
                  diffView.lines.map((ln, i) =>
                    ln.cls === 'dh' ? (
                      <div className="dh dh-sub" key={i}>
                        {ln.text}
                      </div>
                    ) : (
                      <div className={`dl ${ln.cls}`} key={i}>
                        {ln.text}
                      </div>
                    ),
                  )
                )}
                {!diffView.identical && diffView.bodyChanged && diffState.data && diffState.data.bodyDiff.length === 0 && (
                  <div className="dl ctx diff-note">{t('mail.diffBodyChanged')}</div>
                )}
              </>
            ) : null}
          </div>
        )}

        {!win && winLoading && <MailSkeleton label={t('mail.loading')} />}

        {!win && !winLoading && winErr && (
          <div className="banner error mail-banner" data-testid="mail-error">
            <div className="grow">
              {t('mail.error')} {winErr}
            </div>
            <button type="button" className="ghost" onClick={() => setReloadTick((x) => x + 1)}>
              {t('mail.retry')}
            </button>
          </div>
        )}

        {win && (
          <>
            {winErr && (
              <div className="banner error mail-banner" data-testid="mail-more-error">
                <div className="grow">{winErr}</div>
                <button type="button" className="ghost" onClick={() => setWinErr(null)}>
                  {t('common.close')}
                </button>
              </div>
            )}
            {win.total === 0 ? (
              <div className="body mono" data-testid="mail-body">
                <p className="body-empty">{centerText(locale, 'mail.emptyBody')}</p>
              </div>
            ) : (
              <div className="body mono" data-testid="mail-body">
                {parsed.lead !== null && <p className="lead">{renderInline(parsed.lead)}</p>}
                {parsed.lines.map((ln, i) =>
                  ln.type === 'item' ? (
                    <div className="item" key={i}>
                      <span className="num">{ln.num}</span>
                      {renderInline(ln.text)}
                    </div>
                  ) : (
                    <p key={i}>{renderInline(ln.text)}</p>
                  ),
                )}
              </div>
            )}
            <div className="body-foot" data-testid="mail-footer" data-start={win.start} data-end={win.end} data-total={win.total}>
              {centerText(locale, 'mail.showing', { from: win.start, to: win.end, total: win.total })}
              {hasMore && (
                <>
                  <span className="foot-dot" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    className="foot-btn"
                    data-testid="mail-load-next"
                    disabled={moreLoading}
                    onClick={() => void loadMore('next')}
                  >
                    {moreLoading ? centerText(locale, 'mail.loadingMore') : t('mail.loadNext')}
                  </button>
                  <span className="foot-dot" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    className="foot-btn"
                    data-testid="mail-load-all"
                    disabled={moreLoading}
                    onClick={() => void loadMore('all')}
                  >
                    {t('mail.loadAll')}
                  </button>
                </>
              )}
              {!hasMore && win.total > MAIL_PAGE_SIZE && <span className="foot-end">{t('mail.endOfText')}</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default MailView;

function shortTime(iso: string): string {
  if (!iso) return '';
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m ? m[1] : iso.slice(0, 10);
}
