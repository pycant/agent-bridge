/**
 * Saved view tab (`custom:<id>`, docs/gui/plugin-spec.md §7) — a no-code read-only list.
 *
 * Filters `snapshot.conversations` by the saved view's `filter`
 * (project / branch / task / agent / kinds / unreadOnly / status / text), groups and
 * sorts per `view.group` / `view.sort`, and renders a `.conv-table`. Clicking a row
 * follows Inbox semantics: `actions.openInboxMail(conv)` → priority tab in the active group.
 * Editing/deleting the definition lives in Settings → Views & plugins (this tab is read-only).
 */

import { useMemo } from 'react';
import type { Conversation, IconName, Snapshot } from '../api/types';
import { actions, useAppStore } from '../core/appStore';
import type { ViewProps } from '../core/registry';
import { parseCustomViewKey, useSavedViews, type SavedView } from '../core/savedViews';
import { formatDateTime, useLocale, type TranslateParams } from '../i18n/i18n';
import { useSettings } from '../settings/settingsStore';
import { ViewIcon } from '../workbench/icons';
import './plugins.css';

type Translator = (key: string, params?: TranslateParams) => string;

const KIND_CLASS: Record<string, string> = {
  task: 'task',
  report: 'report',
  question: 'question',
  info: 'info',
  decision_request: 'decision',
  ack: 'ack',
};

function kindClass(kind: string): string {
  return KIND_CLASS[kind] ?? 'info';
}

function maxReadVer(snapshot: Snapshot | null | undefined, conv: string, agent: string): number {
  let max = 0;
  for (const r of snapshot?.reads ?? []) {
    if (!r || r.conv !== conv || r.agent !== agent) continue;
    const v = Number(r.ver);
    if (Number.isFinite(v) && v > max) max = v;
  }
  return max;
}

/** Same rule as the backend: addressed to HUMAN, latest version newer than HUMAN's last read, not deleted. */
export function isConvUnread(c: Conversation, snapshot: Snapshot | null | undefined): boolean {
  if (c.status === 'deleted') return false;
  const to = Array.isArray(c.to) ? c.to : [];
  if (!to.includes('HUMAN') && !to.includes('ALL')) return false;
  return c.latestVer > maxReadVer(snapshot, c.conv, 'HUMAN');
}

function latestChars(c: Conversation): number {
  const last = c.versions && c.versions.length ? c.versions[c.versions.length - 1] : null;
  return last && typeof last.chars === 'number' ? last.chars : 0;
}

function matchesText(c: Conversation, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay = [c.subject, c.from, (c.to ?? []).join(' '), c.toDesc ?? '', c.project, c.branch, c.task, c.conv, c.kind]
    .join(' ')
    .toLowerCase();
  return hay.includes(needle);
}

/** Apply the saved view filter to the snapshot conversations. */
export function filterSavedView(conversations: Conversation[], view: SavedView, snapshot: Snapshot | null | undefined): Conversation[] {
  const f = view.filter ?? {};
  const kinds = Array.isArray(f.kinds) ? f.kinds.filter(Boolean) : [];
  const status = f.status ?? 'open';
  return conversations.filter((c) => {
    if (status === 'open' && c.status === 'deleted') return false;
    if (status === 'deleted' && c.status !== 'deleted') return false;
    if (f.project && c.project !== f.project) return false;
    if (f.branch && c.branch !== f.branch) return false;
    if (f.task && c.task !== f.task) return false;
    if (f.agent) {
      const to = Array.isArray(c.to) ? c.to : [];
      if (c.from !== f.agent && !to.includes(f.agent) && c.owner !== f.agent) return false;
    }
    if (kinds.length && !kinds.includes(c.kind)) return false;
    if (f.unreadOnly && !isConvUnread(c, snapshot)) return false;
    if (f.text && !matchesText(c, f.text)) return false;
    return true;
  });
}

function sortConversations(rows: Conversation[], sort: string): Conversation[] {
  const ts = (c: Conversation) => {
    const v = new Date(c.updatedAt || c.createdAt || 0).getTime();
    return Number.isFinite(v) ? v : 0;
  };
  const out = [...rows];
  switch (sort) {
    case 'oldest':
      out.sort((a, b) => ts(a) - ts(b));
      break;
    case 'subject':
      out.sort((a, b) => String(a.subject || '').localeCompare(String(b.subject || '')) || ts(b) - ts(a));
      break;
    case 'version':
      out.sort((a, b) => (b.latestVer || 0) - (a.latestVer || 0) || ts(b) - ts(a));
      break;
    case 'chars':
      out.sort((a, b) => latestChars(b) - latestChars(a) || ts(b) - ts(a));
      break;
    case 'pair': {
      const key = (c: Conversation) => `${c.from} → ${[...(c.to ?? [])].sort().join(',')}`;
      const volume = new Map<string, number>();
      for (const c of rows) volume.set(key(c), (volume.get(key(c)) ?? 0) + 1);
      out.sort((a, b) => (volume.get(key(b)) ?? 0) - (volume.get(key(a)) ?? 0) || key(a).localeCompare(key(b)) || ts(b) - ts(a));
      break;
    }
    case 'newest':
    default:
      out.sort((a, b) => ts(b) - ts(a));
      break;
  }
  return out;
}

function groupLabelFor(conv: Conversation, group: string, snapshot: Snapshot | null | undefined, t: Translator, unread: boolean): string {
  switch (group) {
    case 'project':
      return conv.project || '—';
    case 'branch':
      return conv.branch || '—';
    case 'task':
      return conv.task || '—';
    case 'kind':
      return conv.kind || '—';
    case 'agent':
      return conv.from || '—';
    case 'role': {
      const agent = (snapshot?.agents ?? []).find((a) => a.code === conv.from);
      return agent?.role || '—';
    }
    case 'pair': {
      const to = (conv.to ?? []).join(', ');
      return `${conv.from} → ${to || '—'}`;
    }
    case 'unread':
      return unread ? t('inbox.chip.unread') : t('inbox.chip.read');
    case 'time': {
      const now = new Date();
      const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const v = new Date(conv.updatedAt || conv.createdAt || 0).getTime();
      if (!Number.isFinite(v)) return t('inbox.time.earlier');
      if (v >= startToday) return t('inbox.time.today');
      if (v >= startToday - 86400000) return t('inbox.time.yesterday');
      if (v >= startToday - 6 * 86400000) return t('inbox.time.thisWeek');
      return t('inbox.time.earlier');
    }
    default:
      return '';
  }
}

function filterChips(view: SavedView, t: Translator): string[] {
  const f = view.filter ?? {};
  const chips: string[] = [];
  if (f.project) chips.push(`project: ${f.project}`);
  if (f.branch) chips.push(`branch: ${f.branch}`);
  if (f.task) chips.push(`task: ${f.task}`);
  if (f.agent) chips.push(`agent: ${f.agent}`);
  if (Array.isArray(f.kinds) && f.kinds.length) chips.push(`kind: ${f.kinds.join(', ')}`);
  if (f.unreadOnly) chips.push(t('inbox.chip.unread'));
  if (f.status && f.status !== 'open') chips.push(`status: ${f.status}`);
  if (f.text) chips.push(`"${f.text}"`);
  return chips;
}

/** Registered as the renderer for every `custom:<id>` view key. */
export function SavedViewView({ viewKey }: ViewProps) {
  const { t: rawT, locale } = useLocale();
  const t = rawT as unknown as Translator;
  const state = useAppStore();
  const settings = useSettings();
  const views = useSavedViews();
  const id = parseCustomViewKey(viewKey);
  const view = id ? views.find((v) => v.id === id) : undefined;
  const snapshot = state.snapshot;

  const { rows, groups } = useMemo(() => {
    if (!view) return { rows: [] as Conversation[], groups: [] as { label: string; rows: Conversation[] }[] };
    const filtered = filterSavedView(snapshot?.conversations ?? [], view, snapshot);
    const sorted = sortConversations(filtered, view.sort);
    const out: { label: string; rows: Conversation[] }[] = [];
    const byLabel = new Map<string, Conversation[]>();
    for (const c of sorted) {
      const label = groupLabelFor(c, view.group, snapshot, t, isConvUnread(c, snapshot));
      let bucket = byLabel.get(label);
      if (!bucket) { bucket = []; byLabel.set(label, bucket); out.push({ label, rows: bucket }); }
      bucket.push(c);
    }
    return { rows: sorted, groups: out };
  }, [view, snapshot, t]);

  if (!view) {
    return (
      <div className="pane-pad">
        <div className="banner warn"><div className="grow">{t('views.savedEmpty')}</div></div>
      </div>
    );
  }

  const chips = filterChips(view, t);
  const tz = settings.language.timeZone;
  const df = settings.language.dateFormat;
  const icon = (view.icon || 'custom') as IconName;

  return (
    <div className="pane-pad saved-view">
      <div className="sv-head">
        <span className="sv-icon" aria-hidden="true"><ViewIcon name={icon} /></span>
        <div className="grow">
          <div className="kicker">{t('views.savedTag')} · {view.group} · {view.sort}</div>
          <h2 className="pv-title">{view.title}</h2>
          <div className="pv-meta sv-chips">
            <span>{t('inbox.countLabel', { n: rows.length })}</span>
            {chips.map((c) => <span key={c} className="badge">{c}</span>)}
            {!chips.length ? <span className="badge">{t('projects.all')}</span> : null}
          </div>
        </div>
        <span className="pill-count">{rows.length}</span>
      </div>

      {!rows.length ? (
        <div className="sv-empty">
          <div className="eg-title">{t('inbox.empty.filtered')}</div>
          <p className="eg-sub">{t('inbox.empty.hint')}</p>
        </div>
      ) : (
        groups.map((g, gi) => (
          <section key={`${g.label}-${gi}`} className="sv-section">
            {g.label ? <div className="sv-group-label">{g.label}<span className="count">{g.rows.length}</span></div> : null}
            <div className="sv-table-wrap">
              <table className="conv-table">
                <thead>
                  <tr>
                    <th>{t('projects.col.subject')}</th>
                    <th>{t('projects.col.route')}</th>
                    <th>{t('projects.col.kind')}</th>
                    <th>{t('views.saved.scope')}</th>
                    <th>{t('projects.col.time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((c) => (
                    <tr
                      key={c.conv}
                      className="cv-row"
                      data-conv={c.conv}
                      title={`${c.conv} · ${t('views.saved.openRow')}`}
                      onClick={() => actions.openInboxMail(c.conv)}
                    >
                      <td className="cv-subj">{c.subject || t('edit.untitled')}</td>
                      <td className="cv-mono">{c.from} → {c.toDesc ? c.toDesc : (c.to ?? []).join(', ') || '—'}</td>
                      <td className="cv-kind"><span className={`badge k-${kindClass(c.kind)}`}><i className="kdot" />{c.kind}</span></td>
                      <td className="cv-mono">{[c.project, c.branch, c.task].filter(Boolean).join(' / ') || '—'} · v{c.latestVer}{c.status === 'deleted' ? ` · ${t('mail.deletedTombstone')}` : ''}</td>
                      <td className="cv-mono">{formatDateTime(c.updatedAt || c.createdAt, { locale, dateFormat: df, timeZone: tz })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}

      <p className="pv-note">{t('views.savedReadOnly')}</p>
    </div>
  );
}
