/**
 * InboxPanel — Outlook-style mail list for the sidebar (§7.1).
 *
 * - chips: All / Unread / To me / Sent / Candidates (listed for the current
 *   perspective) / Deleted; chips are intersected with the shared filterStore
 *   (project / branch / task / agent / kind / q / unreadOnly).
 * - group-by (8) + sort-by (6) selects; initial values from settings, kept per
 *   session; collapsible group headers with counts.
 * - multi-select: per-row checkbox, tri-state header checkbox, Invert, select all
 *   in group, bulk Ack / Delete (confirm) / Restore (deleted) / copy conv id.
 * - rows > 200 are windowed (first 200, scroll to load 200 more).
 * - clicking a row opens a priority tab via `actions.openInboxMail(conv)` AND, when
 *   the conversation is unread for HUMAN, acks it as HUMAN at `latestVer` (email-client
 *   select-to-read behaviour; other agents' read cursors are never touched).
 *   Under the Unread chip, the just-opened row stays visible (now marked read) until
 *   you select another row or change filters, so the list does not jump under you.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { Conversation, Kind } from '../../api/types';
import { actions, editNewKey, shortConv, useAppStore } from '../../core/appStore';
import { KINDS } from '../../core/fieldSchema';
import { formatScore } from '../../core/candidates';
import { useSettings, GROUP_BY_VALUES, SORT_BY_VALUES, type GroupBy, type SortBy } from '../../settings/settingsStore';
import { formatTime, useLocale, type I18nKey, type TranslateFn, type Locale } from '../../i18n/i18n';
import {
  INBOX_CHIPS,
  chipCounts,
  filterConversations,
  groupConversations,
  invertSelection,
  isCandidateConv,
  isDeleted,
  isUnreadForHuman,
  unreadForPerspective,
  kindDotClass,
  selectionState,
  sortConversations,
  toggleAll,
  toggleId,
  type InboxChip,
  type InboxGroup,
  type InboxModelContext,
} from './inboxModel';
import { listedConvSet, useCandidateRanking } from './candidatesStore';
import { agentPlatforms, agentRoles } from './agentsModel';
import {
  clearFilters,
  hasActiveFilters,
  installSearchBridge,
  setAgentFilter,
  setFilter,
  setKindFilter,
  setQuery,
  setUnreadOnly,
  useSidebarFilter,
} from './filterStore';
import { CheckIcon, ChevronIcon } from './icons';
import { Select } from '../../ui/Select';
import { TriggerBadge } from '../trigger/TriggerBadge';

/* ------------------------------------------------------------------ */
/* Session-persistent group/sort (kept while the app is open)          */
/* ------------------------------------------------------------------ */

let sessionGroupBy: GroupBy | null = null;
let sessionSortBy: SortBy | null = null;

export function resetInboxSessionPrefs(): void {
  sessionGroupBy = null;
  sessionSortBy = null;
}

const CHIP_LABEL: Record<InboxChip, I18nKey> = {
  all: 'inbox.chip.all',
  unread: 'inbox.chip.unread',
  toMe: 'inbox.chip.toMe',
  sent: 'inbox.chip.sent',
  candidates: 'inbox.chip.candidates',
  deleted: 'inbox.chip.deleted',
};

const WINDOW_STEP = 200;

function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

/* ------------------------------------------------------------------ */
/* Row                                                                 */
/* ------------------------------------------------------------------ */

interface RowProps {
  conv: Conversation;
  unread: boolean;
  active: boolean;
  checked: boolean;
  candidate: boolean;
  candidateScore?: number;
  locale: Locale;
  t: TranslateFn;
  onOpen: () => void;
  onToggle: () => void;
}

export function InboxRow({ conv, unread, active, checked, candidate, candidateScore, locale, t, onOpen, onToggle }: RowProps) {
  const to = conv.to ?? [];
  const toLabel = to.length ? to.join(', ') : conv.toDesc ? `(${conv.toDesc})` : '—';
  const snippetParts: string[] = [t('inbox.owner', { owner: conv.owner || '—' })];
  if (conv.replyTo) snippetParts.push(t('inbox.replyShort', { short: shortConv(conv.replyTo) }));
  if (conv.toDesc) snippetParts.push(t('inbox.toDescMeta', { text: conv.toDesc }));
  const snippet = snippetParts.length ? snippetParts.join(' · ') : t('inbox.snippetFallback');
  const projectBranch = conv.project || conv.branch ? `${conv.project || '-'}/${conv.branch || '-'}` : '';
  const cls = ['row', unread ? 'unread' : '', active ? 'active' : '', checked ? 'checked' : '', candidate ? 'candidate' : ''].filter(Boolean).join(' ');

  return (
    <div
      className={cls}
      role="button"
      tabIndex={0}
      aria-current={active ? 'true' : undefined}
      data-conv={conv.conv}
      data-testid={`inbox-row-${conv.conv}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen(); }
        else if (e.key === ' ') { e.preventDefault(); onToggle(); }
      }}
    >
      <span
        className="chk"
        role="checkbox"
        aria-checked={checked}
        aria-label={t('inbox.selectRow')}
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
      >
        <CheckIcon />
      </span>
      <span className={`dot${unread ? '' : ' read'}`} aria-label={unread ? t('inbox.unreadDot') : undefined} />
      <div className="row-main">
        <div className="line1">
          <span className="sender">{conv.from} → {toLabel}</span>
        </div>
        <span className="time">{formatTime(conv.updatedAt || conv.createdAt, locale)}</span>
        <div className="subject">{conv.subject || t('edit.untitled')}</div>
        <div className="snippet">{snippet}</div>
        <div className="meta">
          <span className="badge"><i className={`kdot ${kindDotClass(conv.kind)}`} />{conv.kind}</span>
          {projectBranch ? <span className="badge">{projectBranch}</span> : null}
          {conv.task && conv.task !== '-' ? <span className="badge">{conv.task}</span> : null}
          <span className="badge">v{conv.latestVer}</span>
          {conv.priority === 'high' ? <span className="badge high">{t('inbox.priorityHigh')}</span> : null}
          <TriggerBadge conv={conv.conv} latestVer={conv.latestVer} readBy={conv.readBy} />
          {candidate ? (
            <span className="badge cand">
              {candidateScore !== undefined ? t('inbox.candidateBadge', { score: formatScore(candidateScore) }) : t('inbox.candidateLabel')}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel                                                               */
/* ------------------------------------------------------------------ */

export function InboxPanel() {
  const { t, locale } = useLocale();
  const { snapshot, perspective } = useAppStore();
  const settings = useSettings();
  const filter = useSidebarFilter();

  useEffect(() => installSearchBridge(), []);

  const [chip, setChip] = useState<InboxChip>('all');
  const [groupBy, setGroupByState] = useState<GroupBy>(() => sessionGroupBy ?? settings.workspace.defaultGroupBy ?? 'time');
  const [sortBy, setSortByState] = useState<SortBy>(() => sessionSortBy ?? settings.workspace.defaultSort ?? 'newest');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [limit, setLimit] = useState(WINDOW_STEP);
  const [qDraft, setQDraft] = useState(filter.q ?? '');
  const [pending, setPending] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const ackInFlightRef = useRef<Set<string>>(new Set());
  const byConv = useMemo(() => {
    const m = new Map<string, Conversation>();
    for (const c of snapshot?.conversations ?? []) m.set(c.conv, c);
    return m;
  }, [snapshot]);

  const setGroupBy = useCallback((next: GroupBy) => {
    sessionGroupBy = next;
    setGroupByState(next);
  }, []);
  const setSortBy = useCallback((next: SortBy) => {
    sessionSortBy = next;
    setSortByState(next);
  }, []);

  // keep the q input in sync with external changes (bridge:search, Clear filters)
  useEffect(() => { setQDraft(filter.q ?? ''); }, [filter.q]);

  const ranking = useCandidateRanking(perspective, snapshot?.generatedAt);
  const listedSet = useMemo(() => listedConvSet(ranking), [ranking]);
  const scoreByConv = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of ranking.rows) m.set(r.conv, r.score);
    return m;
  }, [ranking]);

  const roles = useMemo(() => agentRoles(snapshot), [snapshot]);
  const platforms = useMemo(() => agentPlatforms(snapshot), [snapshot]);
  const ctx: InboxModelContext = useMemo(
    () => ({ reads: snapshot?.reads, roles, platforms, candidateListed: listedSet, perspective }),
    [snapshot, roles, platforms, listedSet, perspective],
  );

  const baseFiltered = useMemo(
    () => filterConversations(snapshot, chip, filter, ctx),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, chip, filter.project, filter.branch, filter.task, filter.agent, filter.kind, filter.platform, filter.q, filter.unreadOnly, ctx],
  );
  // Keep the just-selected row in the Unread view after auto-ack so the list does not vanish under the cursor.
  const filtered = useMemo(() => {
    if (chip !== 'unread' || !activeId || baseFiltered.some((c) => c.conv === activeId)) return baseFiltered;
    const extra = byConv.get(activeId);
    if (!extra || isDeleted(extra)) return baseFiltered;
    return [...baseFiltered, extra];
  }, [baseFiltered, chip, activeId, byConv]);
  const sorted = useMemo(() => sortConversations(filtered, sortBy, ctx), [filtered, sortBy, ctx]);
  const groups = useMemo(() => groupConversations(sorted, groupBy, ctx), [sorted, groupBy, ctx]);
  const counts = useMemo(() => chipCounts(snapshot, ctx), [snapshot, ctx]);

  /** every visible conv id in display order (collapsed groups included) */
  const visibleIds = useMemo(() => sorted.map((c) => c.conv), [sorted]);
  const visibleCount = visibleIds.length;
  const anyFilter = hasActiveFilters(filter);

  // selection + collapse + window reset whenever the result set changes
  const resetKey = `${chip}|${filter.project ?? ''}|${filter.branch ?? ''}|${filter.task ?? ''}|${filter.agent ?? ''}|${filter.kind ?? ''}|${filter.platform ?? ''}|${filter.q ?? ''}|${filter.unreadOnly ? 1 : 0}|${groupBy}|${sortBy}`;
  useEffect(() => {
    setSelected(new Set());
    setCollapsed(new Set());
    setLimit(WINDOW_STEP);
  }, [resetKey]);

  const selState = selectionState(visibleIds, selected);

  /* ---------------- rendering window ---------------- */
  const rendered: { group: InboxGroup; items: Conversation[] }[] = [];
  let budget = limit;
  for (const g of groups) {
    if (collapsed.has(g.key)) {
      rendered.push({ group: g, items: [] });
      continue;
    }
    if (budget <= 0) break;
    const items = g.items.slice(0, budget);
    budget -= items.length;
    rendered.push({ group: g, items });
  }
  const shownCount = rendered.reduce((n, r) => n + r.items.length, 0);

  const onListScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120 && limit < visibleCount) {
      setLimit((l) => Math.min(visibleCount, l + WINDOW_STEP));
    }
  }, [limit, visibleCount]);

  /* ---------------- actions ---------------- */
  const openConv = (conv: string) => {
    setActiveId(conv);
    actions.openInboxMail(conv);
    const target = byConv.get(conv);
    if (perspective !== 'HUMAN' || !target || !snapshot || !isUnreadForHuman(target, snapshot.reads)) return;
    const key = `${conv}@${target.latestVer}`;
    if (ackInFlightRef.current.has(key)) return;
    ackInFlightRef.current.add(key);
    api.ack(conv, { ver: target.latestVer })
      .then(() => actions.refreshSnapshot())
      .catch((e) => { actions.setToast(t('inbox.actionFailed', { error: errorMessage(e) }), 'error'); })
      .finally(() => { ackInFlightRef.current.delete(key); });
  };

  const toggleCollapse = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const invert = () => setSelected(invertSelection(visibleIds, selected));
  const selectGroup = (ids: string[]) => {
    const all = ids.length > 0 && ids.every((id) => selected.has(id));
    setSelected((prev) => {
      const next = new Set(prev);
      if (all) for (const id of ids) next.delete(id);
      else for (const id of ids) next.add(id);
      return next;
    });
  };

  const clearSel = () => setSelected(new Set());

  const runMarkAllRead = async () => {
    setPending(true);
    try {
      await api.ackAll();
      actions.setToast(t('inbox.markAllReadDone'), 'ok');
    } catch (e) {
      actions.setToast(t('inbox.actionFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(false);
      clearSel();
      await actions.refreshSnapshot();
    }
  };

  const runBulkAck = async () => {
    const convs = Array.from(selected).map((id) => byConv.get(id)).filter((c): c is Conversation => Boolean(c) && !isDeleted(c as Conversation));
    if (!convs.length) { clearSel(); return; }
    setPending(true);
    let done = 0;
    try {
      for (const c of convs) {
        await api.ack(c.conv);
        done += 1;
      }
      actions.setToast(t('inbox.bulk.acked', { n: done }), 'ok');
    } catch (e) {
      actions.setToast(t('inbox.actionFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(false);
      clearSel();
      await actions.refreshSnapshot();
    }
  };

  const runBulkDelete = async () => {
    const convs = Array.from(selected).map((id) => byConv.get(id)).filter((c): c is Conversation => Boolean(c) && !isDeleted(c as Conversation));
    if (!convs.length) { clearSel(); return; }
    if (typeof window !== 'undefined' && !window.confirm(t('inbox.confirmDelete', { n: convs.length }))) return;
    setPending(true);
    let done = 0;
    try {
      for (const c of convs) {
        await api.remove(c.conv, c.latestVer);
        done += 1;
      }
      actions.setToast(t('inbox.bulk.deletedDone', { n: done }), 'ok');
    } catch (e) {
      actions.setToast(t('inbox.actionFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(false);
      clearSel();
      await actions.refreshSnapshot();
    }
  };

  const runBulkRestore = async () => {
    const convs = Array.from(selected).map((id) => byConv.get(id)).filter((c): c is Conversation => Boolean(c) && c!.status === 'deleted');
    if (!convs.length) { clearSel(); return; }
    setPending(true);
    let done = 0;
    try {
      for (const c of convs) {
        await api.restore(c.conv, c.latestVer);
        done += 1;
      }
      actions.setToast(t('inbox.bulk.restored', { n: done }), 'ok');
    } catch (e) {
      actions.setToast(t('inbox.actionFailed', { error: errorMessage(e) }), 'error');
    } finally {
      setPending(false);
      clearSel();
      await actions.refreshSnapshot();
    }
  };

  const copySelected = async () => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    const ok = await copyText(ids.join(', '));
    if (ok) actions.setToast(t('common.copied'), 'ok');
  };

  const resetFilters = () => {
    clearFilters();
    setChip('all');
  };

  const projectOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of snapshot?.conversations ?? []) if (c.project) set.add(c.project);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [snapshot]);
  const branchOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of snapshot?.conversations ?? []) {
      if (filter.project && c.project !== filter.project) continue;
      if (c.branch) set.add(c.branch);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [snapshot, filter.project]);
  const taskOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of snapshot?.conversations ?? []) {
      if (filter.project && c.project !== filter.project) continue;
      if (filter.branch && c.branch !== filter.branch) continue;
      if (c.task) set.add(c.task);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [snapshot, filter.project, filter.branch]);
  const agentOptions = useMemo(() => {
    const codes: string[] = ['HUMAN'];
    for (const a of snapshot?.agents ?? []) if (a.code && a.code !== 'HUMAN' && !codes.includes(a.code)) codes.push(a.code);
    return codes;
  }, [snapshot]);
  const platformOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of Object.values(platforms)) if (p) set.add(p);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [platforms]);

  /* ---------------- render ---------------- */
  return (
    <>
      <div className="side-head">
        <span className="side-title">{t('sidebar.inbox')}</span>
        <span className="pill-count" data-testid="inbox-count">{snapshot ? visibleCount : 0}</span>
        <div className="spacer" />
      </div>

      <div className="chips" role="tablist" aria-label={t('sidebar.inbox')}>
        {INBOX_CHIPS.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={chip === c}
            className={`chip${chip === c ? ' on' : ''}`}
            data-testid={`inbox-chip-${c}`}
            onClick={() => setChip(c)}
          >
            {t(CHIP_LABEL[c])} <span className="n">{counts[c]}</span>
          </button>
        ))}
      </div>

      <div className="side-filters">
        <input
          className="side-q"
          type="search"
          value={qDraft}
          placeholder={t('inbox.searchLocal')}
          aria-label={t('inbox.searchLocal')}
          data-testid="inbox-q"
          onChange={(e) => { setQDraft(e.target.value); setQuery(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); listRef.current?.focus(); } }}
        />
        <div className="select-like" title={t('sidebar.filters')}>
          <span>{t('field.project.label')}</span>
          <Select
            ariaLabel={t('field.project.label')}
            testId="inbox-filter-project"
            value={filter.project ?? ''}
            onChange={(v) => setFilter({ project: v || undefined })}
            options={[{ value: '', label: t('projects.all') }, ...projectOptions.map((p) => ({ value: p, label: p }))]}
          />
        </div>
        <div className="select-like">
          <span>{t('field.branch.label')}</span>
          <Select
            ariaLabel={t('field.branch.label')}
            testId="inbox-filter-branch"
            value={filter.branch ?? ''}
            onChange={(v) => setFilter({ branch: v || undefined, task: undefined })}
            options={[{ value: '', label: t('common.all') }, ...branchOptions.map((b) => ({ value: b, label: b }))]}
          />
        </div>
        <div className="select-like">
          <span>{t('field.task.label')}</span>
          <Select
            ariaLabel={t('field.task.label')}
            testId="inbox-filter-task"
            value={filter.task ?? ''}
            onChange={(v) => setFilter({ task: v || undefined })}
            options={[{ value: '', label: t('common.all') }, ...taskOptions.map((tk) => ({ value: tk, label: tk }))]}
          />
        </div>
        <div className="select-like">
          <span>{t('sidebar.agents')}</span>
          <Select
            ariaLabel={t('sidebar.agents')}
            testId="inbox-filter-agent"
            value={filter.agent ?? ''}
            onChange={(v) => setAgentFilter(v || null)}
            options={[{ value: '', label: t('sidebar.filter.allAgents') }, ...agentOptions.map((a) => ({ value: a, label: a }))]}
          />
        </div>
        <div className="select-like" title={t('agents.platform')}>
          <span>{t('agents.platform')}</span>
          <Select
            ariaLabel={t('agents.platform')}
            testId="inbox-filter-platform"
            value={filter.platform ?? ''}
            onChange={(v) => setFilter({ platform: v || undefined })}
            options={[{ value: '', label: t('common.all') }, ...platformOptions.map((p) => ({ value: p, label: p }))]}
          />
        </div>
        <div className="select-like" title={locale.startsWith('zh') ? '收件箱视角：未读 / 发给我的(收件方) / 我发出的(发起方) 都按此身份统计；非 HUMAN 视角只读打开、不自动消未读' : 'Inbox perspective: unread, recipient (to) and sender (from) follow this identity; non-HUMAN views never auto-ack'}>
          <span>{locale.startsWith('zh') ? '视角' : 'View'}</span>
          <Select
            ariaLabel={locale.startsWith('zh') ? '收件箱视角' : 'Inbox perspective'}
            testId="inbox-perspective-select"
            value={perspective}
            onChange={(v) => actions.setPerspective(v || 'HUMAN')}
            options={[
              { value: 'HUMAN', label: 'HUMAN' },
              ...Array.from(new Set((snapshot?.agents ?? []).map((a) => a.code))).filter((c) => c !== 'HUMAN').sort().map((c) => ({ value: c, label: c })),
            ]}
          />
        </div>
        <div className="select-like">
          <span>{t('field.kind.label')}</span>
          <Select
            ariaLabel={t('field.kind.label')}
            testId="inbox-filter-kind"
            value={filter.kind ?? ''}
            onChange={(v) => setKindFilter(v || null)}
            options={[{ value: '', label: t('sidebar.filter.allKinds') }, ...KINDS.map((k: Kind) => ({ value: k, label: k }))]}
          />
        </div>
        <button
          type="button"
          className={`chip${filter.unreadOnly ? ' on' : ''}`}
          aria-pressed={Boolean(filter.unreadOnly)}
          data-testid="inbox-unread-only"
          onClick={() => setUnreadOnly(!filter.unreadOnly)}
        >
          {t('inbox.unreadOnly')}
        </button>
        <button
          type="button"
          className="chip"
          data-testid="inbox-mark-all-read"
          disabled={pending}
          title={t('inbox.markAllRead')}
          onClick={() => void runMarkAllRead()}
        >
          {t('inbox.markAllRead')}
        </button>
        {(anyFilter || chip !== 'all') ? (
          <button type="button" className="link side-clear" data-testid="inbox-clear-filters" onClick={resetFilters}>
            {t('sidebar.clearFilters')}
          </button>
        ) : null}
      </div>

      <div className="list-tools">
        <button
          type="button"
          className={`chk master${selState === 'all' ? ' checked' : ''}${selState === 'some' ? ' indeterminate' : ''}`}
          role="checkbox"
          aria-checked={selState === 'all' ? 'true' : selState === 'some' ? 'mixed' : 'false'}
          aria-label={t('inbox.bulk.selectAll')}
          title={t('inbox.bulk.selectAll')}
          data-testid="inbox-select-all"
          disabled={visibleCount === 0}
          onClick={() => setSelected(toggleAll(visibleIds, selected))}
        >
          {selState === 'some' ? <span className="dash" /> : <CheckIcon />}
        </button>
        <div className="select-like" title={t('inbox.group.label')}>
          <span>{t('inbox.group.label')}</span>
          <Select
            ariaLabel={t('inbox.group.label')}
            testId="inbox-group-by"
            value={groupBy}
            onChange={(v) => setGroupBy(v as GroupBy)}
            options={GROUP_BY_VALUES.map((g) => ({ value: g, label: t(`inbox.group.${g}`) }))}
          />
        </div>
        <div className="select-like" title={t('inbox.sort.label')}>
          <span>{t('inbox.sort.label')}</span>
          <Select
            ariaLabel={t('inbox.sort.label')}
            testId="inbox-sort-by"
            value={sortBy}
            onChange={(v) => setSortBy(v as SortBy)}
            options={SORT_BY_VALUES.map((s) => ({ value: s, label: t(`inbox.sort.${s}`) }))}
          />
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="bulk show" data-testid="bulk-bar">
          <b>{t('inbox.bulk.selected', { n: selected.size })}</b>
          <button type="button" className="act" onClick={invert}>{t('inbox.bulk.invert')}</button>
          {chip !== 'deleted' ? (
            <button type="button" className="act" disabled={pending} data-testid="bulk-ack" onClick={() => void runBulkAck()}>
              {t('inbox.bulk.ack')}
            </button>
          ) : null}
          {chip === 'deleted' ? (
            <button type="button" className="act" disabled={pending} data-testid="bulk-restore" onClick={() => void runBulkRestore()}>
              {t('inbox.bulk.restore')}
            </button>
          ) : (
            <button type="button" className="act" disabled={pending} data-testid="bulk-delete" onClick={() => void runBulkDelete()}>
              {t('inbox.bulk.delete')}
            </button>
          )}
          <button type="button" className="act" onClick={() => void copySelected()}>{t('inbox.bulk.copyConv')}</button>
          <button type="button" className="act" onClick={clearSel}>{t('inbox.bulk.clear')}</button>
        </div>
      ) : null}

      <div
        className={`list${selected.size > 0 ? ' selecting' : ''}`}
        ref={listRef}
        tabIndex={-1}
        aria-label={t('sidebar.inbox')}
        data-inbox-list=""
        data-testid="inbox-list"
        onScroll={onListScroll}
      >
        {!snapshot ? (
          <div className="side-empty">
            <div className="se-title">{t('common.loading')}</div>
          </div>
        ) : visibleCount === 0 ? (
          <div className="side-empty" data-testid="inbox-empty">
            <div className="se-title">
              {chip === 'unread' ? t('inbox.empty.unread') : (chip === 'all' && !anyFilter) ? t('inbox.empty.title') : t('inbox.empty.filtered')}
            </div>
            <div className="se-sub">{t('inbox.empty.hint')}</div>
            <div className="se-actions">
              {(anyFilter || chip !== 'all') ? (
                <button type="button" className="ghost" data-testid="inbox-empty-clear" onClick={resetFilters}>
                  {t('sidebar.clearFilters')}
                </button>
              ) : null}
              <button type="button" className="ghost" onClick={() => actions.openView(editNewKey())}>
                {t('inbox.empty.compose')}
              </button>
            </div>
          </div>
        ) : (
          rendered.map(({ group, items }) => {
            const isCollapsed = collapsed.has(group.key);
            return (
              <div key={group.key} data-group={group.key}>
                {group.label ? (
                  <div className="group-head">
                    <button
                      type="button"
                      className="gh"
                      aria-expanded={!isCollapsed}
                      data-testid={`inbox-group-head-${group.key}`}
                      onClick={() => toggleCollapse(group.key)}
                    >
                      <span className="gh-caret"><ChevronIcon open={!isCollapsed} /></span>
                      <span className="gh-label">{group.label}</span>
                    </button>
                    <button
                      type="button"
                      className="gh-pick"
                      title={t('inbox.bulk.selectGroup')}
                      aria-label={`${t('inbox.bulk.selectGroup')} · ${group.label}`}
                      onClick={() => selectGroup(group.items.map((c) => c.conv))}
                    >
                      {group.items.every((c) => selected.has(c.conv)) ? t('inbox.bulk.clear') : t('inbox.bulk.selectAll')}
                    </button>
                    <span className="count">{group.count}</span>
                  </div>
                ) : null}
                {items.map((conv) => {
                  const unread = unreadForPerspective(conv, ctx);
                  const candidate = isCandidateConv(conv);
                  return (
                    <InboxRow
                      key={conv.conv}
                      conv={conv}
                      unread={unread}
                      active={activeId === conv.conv}
                      checked={selected.has(conv.conv)}
                      candidate={candidate}
                      candidateScore={scoreByConv.get(conv.conv)}
                      locale={locale}
                      t={t}
                      onOpen={() => openConv(conv.conv)}
                      onToggle={() => setSelected((prev) => toggleId(prev, conv.conv))}
                    />
                  );
                })}
              </div>
            );
          })
        )}
        {snapshot && visibleCount > shownCount ? (
          <div className="side-more tiny" data-testid="inbox-window-note">
            {t('inbox.meta.shown', { shown: shownCount, total: visibleCount })}
          </div>
        ) : null}
      </div>
    </>
  );
}
