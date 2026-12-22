/**
 * DetailsView — `details:<conv>`: meta, ACL, read receipts, versions (click to
 * preview a version via `api.show(conv, {ver})`), replyTo jump, and actions:
 * Ack / Reply / Edit(revise) / Delete(+reason) / Restore / Grant… / Revoke…
 * plus perm-request handling (Approve = grant + ack, Deny = ack).
 */

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { actions, convFromKey, editKey, mailKey, useAppStore } from '../../core/appStore';
import { api } from '../../api/client';
import { useSettings } from '../../settings/settingsStore';
import { formatDateTime, useLocale } from '../../i18n/i18n';
import type { Conversation } from '../../api/types';
import type { ViewProps } from '../../core/registry';
import { Select } from '../../ui/Select';
import {
  grantCandidates,
  mapApiError,
  needsDeleteConfirm,
  requestEditMode,
  resolvePermRequest,
  revocableTargets,
} from './helpers';

type DialogKind = 'delete' | 'grant' | 'revoke';

interface DetailBanner {
  kind: 'warn' | 'error';
  text: string;
  hint?: string;
  owner?: string | null;
}

function kindDotClass(kind: string): string {
  switch (kind) {
    case 'task':
      return 'k-task';
    case 'report':
      return 'k-report';
    case 'question':
      return 'k-question';
    case 'decision_request':
      return 'k-decision';
    case 'ack':
      return 'k-ack';
    case 'info':
    default:
      return 'k-info';
  }
}

function versionColor(type: string): string {
  switch (type) {
    case 'delete':
      return 'var(--danger)';
    case 'restore':
      return 'var(--ok)';
    case 'revise':
      return 'var(--info)';
    case 'create':
    default:
      return 'var(--accent)';
  }
}

export function DetailsView({ viewKey }: ViewProps) {
  const { snapshot, groups } = useAppStore();
  const settings = useSettings();
  const { t, locale, fieldLabel } = useLocale();

  const convId = convFromKey(viewKey);
  const conv = convId ? snapshot?.conversations.find((c) => c.conv === convId) ?? null : null;
  const gid = groups.find((g) => g.tabs.includes(viewKey))?.id;

  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<DetailBanner | null>(null);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [grantTo, setGrantTo] = useState('');
  const [grantScope, setGrantScope] = useState<'revise' | 'delete'>('revise');
  const [grantFor, setGrantFor] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [revokeTo, setRevokeTo] = useState('');
  const [revokeScope, setRevokeScope] = useState<'' | 'revise' | 'delete'>('');
  const [previewVer, setPreviewVer] = useState<number | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [previewRemaining, setPreviewRemaining] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewReqRef = useRef(0);

  /* ---------------- loading / not found ---------------- */

  if (!snapshot) {
    return (
      <div className="detail-view" data-testid="details-view" data-state="loading">
        <div className="pane-pad detail-pad">
          <div className="tiny" data-testid="details-loading">
            {t('common.loading')}
          </div>
        </div>
      </div>
    );
  }

  if (!conv) {
    return (
      <div className="detail-view" data-testid="details-view" data-state="empty">
        <div className="pane-pad detail-pad">
          <div className="detail-empty" data-testid="details-empty">
            <b>{t('details.empty')}</b>
            {convId && <span className="tiny mono conv-id">{convId}</span>}
          </div>
        </div>
      </div>
    );
  }

  const c: Conversation = conv;
  const agents = snapshot.agents ?? [];
  const versions = Array.isArray(c.versions) ? [...c.versions].sort((a, b) => a.ver - b.ver) : [];
  const latestInfo = versions.find((v) => v.ver === c.latestVer) ?? versions[versions.length - 1];
  const chars = latestInfo?.chars ?? 0;
  const readBy = Array.isArray(c.readBy) ? c.readBy : [];
  const reviseAcl = c.acl?.revise ?? [];
  const deleteAcl = c.acl?.delete ?? [];
  const isDeleted = c.status === 'deleted';
  const isBusy = busy !== null;
  const toList = Array.isArray(c.to) ? c.to : [];
  const toText = toList.length
    ? toList.join(', ') + (c.toDesc ? ` · ${c.toDesc}` : '')
    : c.toDesc
      ? c.toDesc
      : '—';
  const permInfo = resolvePermRequest(c);
  const grantOptions = grantCandidates(agents);
  const revokeOptions = revocableTargets(c);

  /* ---------------- helpers ---------------- */

  function showError(e: unknown): void {
    const m = mapApiError(e);
    setBanner({
      kind: m.kind === 'forbidden' ? 'warn' : 'error',
      text: m.message,
      hint: m.hint ?? (m.kind === 'forbidden' ? t('error.forbiddenHint') : undefined),
      owner: m.owner,
    });
    actions.setToast(m.message, 'error');
  }

  async function doAction(key: string, fn: () => Promise<void>, okText?: string): Promise<void> {
    if (busy) return;
    setBusy(key);
    setBanner(null);
    try {
      await fn();
      if (okText) actions.setToast(okText, 'ok');
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  }

  /* ---------------- actions ---------------- */

  async function copyConvId(): Promise<void> {
    const text = c.conv;
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) actions.setToast(t('details.copied'), 'ok');
    else actions.setToast(t('mail.copyConv'), 'warn');
  }

  function openEditor(mode: 'reply' | 'revise'): void {
    requestEditMode(c.conv, mode);
    actions.openView(editKey(c.conv), gid ? { gid } : undefined);
  }

  function ack(): void {
    void doAction(
      'ack',
      async () => {
        await api.ack(c.conv);
        await actions.refreshSnapshot();
      },
      t('mail.ackDone'),
    );
  }

  function onDeleteClick(): void {
    if (!needsDeleteConfirm(c, String(settings.workspace.confirmDelete))) {
      void performDelete('');
      return;
    }
    setDeleteReason('');
    setDialogError(null);
    setDialog('delete');
  }

  async function performDelete(reason: string): Promise<void> {
    if (busy) return;
    setDialog(null);
    setDialogError(null);
    await doAction(
      'delete',
      async () => {
        await api.remove(c.conv, c.latestVer, reason.trim() || undefined);
        await actions.refreshSnapshot();
      },
      t('mail.deletedTombstone'),
    );
  }

  function restore(): void {
    void doAction(
      'restore',
      async () => {
        await api.restore(c.conv, c.latestVer);
        await actions.refreshSnapshot();
      },
      `${t('details.restore')} ✓`,
    );
  }

  function openDialog(kind: DialogKind): void {
    setDialogError(null);
    if (kind === 'delete') setDeleteReason('');
    if (kind === 'grant') {
      setGrantTo('');
      setGrantScope('revise');
      setGrantFor('');
      setGrantNote('');
    }
    if (kind === 'revoke') {
      setRevokeTo(revokeOptions[0] ?? '');
      setRevokeScope('');
    }
    setDialog(kind);
  }

  function closeDialog(): void {
    if (busy === 'grant' || busy === 'revoke' || busy === 'delete') return;
    setDialog(null);
    setDialogError(null);
  }

  async function submitGrant(): Promise<void> {
    if (busy) return;
    const to = grantTo.trim();
    if (!to) {
      setDialogError(`${t('details.grantTo')}: ${t('edit.required')}`);
      return;
    }
    setDialogError(null);
    setBusy('grant');
    try {
      await api.grant(c.conv, {
        to,
        scope: grantScope,
        for: grantFor.trim() || undefined,
        note: grantNote.trim() || undefined,
      });
      setDialog(null);
      await actions.refreshSnapshot();
      actions.setToast(`${t('details.grant')} ✓ ${to} · ${grantScope}`, 'ok');
    } catch (e) {
      setDialogError(mapApiError(e).message);
    } finally {
      setBusy(null);
    }
  }

  async function submitRevoke(): Promise<void> {
    if (busy) return;
    const to = revokeTo.trim();
    if (!to) {
      setDialogError(`${t('details.grantTo')}: ${t('edit.required')}`);
      return;
    }
    setDialogError(null);
    setBusy('revoke');
    try {
      await api.revoke(c.conv, { to, scope: revokeScope || undefined });
      setDialog(null);
      await actions.refreshSnapshot();
      actions.setToast(`${t('details.revoke')} ✓ ${to}${revokeScope ? ` · ${revokeScope}` : ''}`, 'ok');
    } catch (e) {
      setDialogError(mapApiError(e).message);
    } finally {
      setBusy(null);
    }
  }

  function approvePerm(): void {
    if (!permInfo) return;
    const info = permInfo;
    void doAction(
      'perm-approve',
      async () => {
        await api.grant(info.targetConv, { to: info.grantee, scope: info.scope, note: 'approved via GUI' });
        await api.ack(info.ackConv);
        await actions.refreshSnapshot();
      },
      `${t('details.permApprove')} ✓`,
    );
  }

  function denyPerm(): void {
    if (!permInfo) return;
    const info = permInfo;
    void doAction(
      'perm-deny',
      async () => {
        await api.ack(info.ackConv);
        await actions.refreshSnapshot();
      },
      `${t('details.permDeny')} ✓`,
    );
  }

  async function togglePreview(ver: number): Promise<void> {
    if (previewVer === ver) {
      previewReqRef.current += 1;
      setPreviewVer(null);
      setPreviewText('');
      setPreviewRemaining(0);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    const reqId = ++previewReqRef.current;
    setPreviewVer(ver);
    setPreviewText('');
    setPreviewRemaining(0);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const win = await api.show(c.conv, { ver });
      if (previewReqRef.current !== reqId) return;
      setPreviewText(win.text ?? '');
      setPreviewRemaining(win.remaining ?? 0);
    } catch (e) {
      if (previewReqRef.current !== reqId) return;
      setPreviewError(mapApiError(e).message);
    } finally {
      if (previewReqRef.current === reqId) setPreviewLoading(false);
    }
  }

  /* ---------------- render ---------------- */

  const metaRow = (label: string, value: ReactNode, testid?: string): ReactNode => (
    <div>
      <dt>{label}</dt>
      <dd data-testid={testid}>{value}</dd>
    </div>
  );

  return (
    <div className="detail-view" data-testid="details-view" data-state={isDeleted ? 'deleted' : 'open'}>
      <div className="detail-body">
      <div className="pane-pad detail-pad">
        <div className="d-head">
          <span className="kicker">{t('details.title')}</span>
          <span className="conv-chip" data-testid="details-conv">
            {c.conv}
          </span>
          <button type="button" className="tiny link copy-btn" data-testid="details-copy" onClick={() => void copyConvId()}>
            {t('common.copy')}
          </button>
          {isDeleted && (
            <span className="badge deleted-badge" data-testid="details-deleted-badge">
              <i className="kdot" style={{ background: 'var(--danger)' }} />
              {t('mail.deletedTombstone')}
            </span>
          )}
        </div>

        <div className="d-title" data-testid="details-title">
          {c.subject || t('edit.untitled')}
        </div>

        {banner && (
          <div className={banner.kind === 'warn' ? 'banner warn' : 'banner error'} role="alert" data-testid="details-banner">
            <div className="grow">
              <div>{banner.text}</div>
              {banner.hint && <div className="tiny banner-hint">{banner.hint}</div>}
              {banner.owner && (
                <div className="tiny banner-hint" data-testid="details-forbidden-owner">
                  {t('error.forbiddenOwner', { owner: banner.owner })}
                </div>
              )}
            </div>
            <button type="button" className="banner-x" aria-label={t('error.dismiss')} onClick={() => setBanner(null)}>
              ×
            </button>
          </div>
        )}

        <dl className="meta-grid" data-testid="details-meta">
          {metaRow(fieldLabel('from'), c.from, 'meta-from')}
          {metaRow(fieldLabel('to'), toText, 'meta-to')}
          {metaRow(fieldLabel('project'), c.project, 'meta-project')}
          {metaRow(fieldLabel('branch'), c.branch, 'meta-branch')}
          {metaRow(fieldLabel('task'), c.task, 'meta-task')}
          {metaRow(
            fieldLabel('kind'),
            <span className="badge" data-testid="meta-kind">
              <i className={`kdot ${kindDotClass(String(c.kind))}`} />
              {c.kind}
            </span>,
          )}
          {metaRow(
            fieldLabel('priority'),
            <span className={c.priority === 'high' ? 'meta-prio high' : 'meta-prio'} data-testid="meta-priority">
              {c.priority}
            </span>,
          )}
          {metaRow(t('inbox.sort.version'), `v${c.latestVer} of ${versions.length}`, 'meta-version')}
          {metaRow(t('inbox.sort.chars'), String(chars), 'meta-chars')}
          {metaRow(t('details.owner'), c.owner, 'meta-owner')}
          {metaRow(t('details.createdAt'), formatDateTime(c.createdAt, { locale }) || '—', 'meta-created')}
          {metaRow(t('details.updatedAt'), formatDateTime(c.updatedAt, { locale }) || '—', 'meta-updated')}
        </dl>

        <div className="acl-row" data-testid="acl-revise">
          <span className="lbl">
            {t('details.acl')} {t('details.aclRevise')}
          </span>
          {reviseAcl.length > 0 ? (
            reviseAcl.map((x) => (
              <span className="tiny-chip" key={x}>
                {x}
              </span>
            ))
          ) : (
            <span className="tiny">{t('common.none')}</span>
          )}
        </div>

        <div className="acl-row" data-testid="acl-delete">
          <span className="lbl">
            {t('details.acl')} {t('details.aclDelete')}
          </span>
          {deleteAcl.length > 0 ? (
            deleteAcl.map((x) => (
              <span className="tiny-chip" key={x}>
                {x}
              </span>
            ))
          ) : (
            <span className="tiny">{t('common.none')}</span>
          )}
          <span className="lbl acl-readby-lbl">{t('details.readBy')}</span>
          {readBy.length > 0 ? (
            readBy.map((x) => (
              <span className="tiny-chip read-chip" key={x}>
                {x} ✓
              </span>
            ))
          ) : (
            <span className="tiny" data-testid="readby-none">
              {t('details.readByNone')}
            </span>
          )}
        </div>

        {c.replyTo && (
          <div className="acl-row" data-testid="details-replyto-row">
            <span className="lbl">{t('details.replyTo')}</span>
            <button
              type="button"
              className="tiny-chip link-chip"
              data-testid="details-replyto"
              title={t('details.replyTo')}
              onClick={() => actions.openView(mailKey(c.replyTo as string), gid ? { gid } : undefined)}
            >
              {c.replyTo}
            </button>
          </div>
        )}

        {permInfo && (
          <div className="perm-box" data-testid="details-perm">
            <div className="tiny mono perm-title">{t('details.permRequest')}</div>
            <dl className="meta-grid perm-meta">
              <div>
                <dt>{t('details.permTarget')}</dt>
                <dd data-testid="perm-target">{permInfo.targetConv}</dd>
              </div>
              <div>
                <dt>{t('details.permScope')}</dt>
                <dd data-testid="perm-scope">{permInfo.scope}</dd>
              </div>
            </dl>
            <div className="tiny perm-note">{t('details.permApproveNote', { scope: permInfo.scope })}</div>
            <div className="tiny perm-note">{t('details.permDenyNote')}</div>
            <div className="perm-actions">
              <button
                type="button"
                className="primary"
                data-testid="perm-approve"
                disabled={isBusy}
                onClick={approvePerm}
              >
                {busy === 'perm-approve' ? t('common.loading') : t('details.permApprove')}
              </button>
              <button type="button" className="ghost" data-testid="perm-deny" disabled={isBusy} onClick={denyPerm}>
                {busy === 'perm-deny' ? t('common.loading') : t('details.permDeny')}
              </button>
            </div>
          </div>
        )}

        <div className="divider" />
        <div className="tiny sec-label">{t('details.versions')}</div>
        <div className="ver-list" data-testid="details-versions">
          {versions.length === 0 && <div className="tiny">{t('common.none')}</div>}
          {versions.map((v) => {
            const active = previewVer === v.ver;
            return (
              <div className="ver-item-wrap" key={v.ver}>
                <button
                  type="button"
                  className={`ver-item ver-btn${active ? ' on' : ''}`}
                  data-testid={`ver-item-${v.ver}`}
                  aria-expanded={active}
                  onClick={() => void togglePreview(v.ver)}
                >
                  <b>v{v.ver}</b>
                  <span className="badge">
                    <i className="kdot" style={{ background: versionColor(String(v.type)) }} />
                    {v.type}
                  </span>
                  <span className="ver-meta">
                    {v.actor?.name ?? '—'} · {formatDateTime(v.ts, { locale }) || '—'} · {v.chars} {t('inbox.sort.chars')}
                  </span>
                </button>
                {active && (
                  <div className="ver-preview" data-testid={`ver-preview-${v.ver}`}>
                    {previewLoading ? (
                      <div className="tiny">{t('common.loading')}</div>
                    ) : previewError ? (
                      <div className="err field-error">{previewError}</div>
                    ) : (
                      <>
                        <pre className="ver-preview-text">{previewText || t('mail.diffEmpty')}</pre>
                        {previewRemaining > 0 && (
                          <div className="tiny">{t('mail.remaining', { n: previewRemaining })}</div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="divider" />
        <div className="d-actions" data-testid="details-actions">
          <button type="button" className="ghost" data-testid="details-ack" disabled={isBusy || isDeleted} onClick={ack}>
            {busy === 'ack' ? t('common.loading') : t('details.ack')}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="details-reply"
            disabled={isBusy || isDeleted}
            title={t('edit.replyToNote', { conv: c.conv })}
            onClick={() => openEditor('reply')}
          >
            {t('details.reply')}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="details-edit"
            disabled={isBusy || isDeleted}
            onClick={() => openEditor('revise')}
          >
            {t('details.edit')}
          </button>
          {isDeleted ? (
            <button
              type="button"
              className="ghost"
              data-testid="details-restore"
              disabled={isBusy}
              onClick={restore}
            >
              {busy === 'restore' ? t('common.loading') : t('details.restore')}
            </button>
          ) : (
            <button
              type="button"
              className="ghost danger"
              data-testid="details-delete"
              disabled={isBusy}
              onClick={onDeleteClick}
            >
              {busy === 'delete' ? t('common.loading') : t('details.delete')}
            </button>
          )}
          <button
            type="button"
            className="ghost"
            data-testid="details-grant"
            disabled={isBusy || isDeleted}
            onClick={() => openDialog('grant')}
          >
            {t('details.grant')}…
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="details-revoke"
            disabled={isBusy}
            onClick={() => openDialog('revoke')}
          >
            {t('details.revoke')}…
          </button>
        </div>
      </div>
      </div>

      {dialog && (
        <div
          className="modal detail-modal"
          role="dialog"
          aria-modal="true"
          data-testid={`${dialog}-dialog`}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDialog();
          }}
        >
          <div className="modal-card detail-dialog-card">
            <div className="modal-head">
              <span>
                {dialog === 'delete' ? t('details.delete') : dialog === 'grant' ? t('details.grant') : t('details.revoke')}
              </span>
              <button type="button" className="x" aria-label={t('common.close')} onClick={closeDialog}>
                ×
              </button>
            </div>

            {dialog === 'delete' && (
              <>
                <div className="modal-body">
                  <p className="dialog-text">{t('details.deleteConfirm')}</p>
                  <div className="field">
                    <label className="lbl" htmlFor="delete-reason">
                      <span>{t('details.deleteReason')}</span>
                    </label>
                    <textarea
                      id="delete-reason"
                      className="textarea dialog-reason"
                      data-testid="delete-reason"
                      rows={2}
                      value={deleteReason}
                      onChange={(e) => setDeleteReason(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn" data-testid="delete-cancel" onClick={closeDialog}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn primary danger"
                    data-testid="delete-confirm"
                    disabled={busy === 'delete'}
                    onClick={() => void performDelete(deleteReason)}
                  >
                    {busy === 'delete' ? t('common.loading') : t('details.delete')}
                  </button>
                </div>
              </>
            )}

            {dialog === 'grant' && (
              <>
                <div className="modal-body">
                  <div className="field" data-field="grant-to">
                    <label className="lbl" htmlFor="grant-to">
                      <span>
                        {t('details.grantTo')}
                        <i aria-hidden="true"> *</i>
                      </span>
                    </label>
                    <Select
                      id="grant-to"
                      testId="grant-to"
                      ariaLabel={t('details.grantTo')}
                      value={grantTo}
                      onChange={setGrantTo}
                      options={[{ value: '', label: '—' }, ...grantOptions.map((x) => ({ value: x, label: x }))]}
                    />
                  </div>
                  <div className="two">
                    <div className="field">
                      <label className="lbl" htmlFor="grant-scope">
                        <span>{t('details.grantScope')}</span>
                      </label>
                      <Select
                        id="grant-scope"
                        testId="grant-scope"
                        ariaLabel={t('details.grantScope')}
                        value={grantScope}
                        onChange={(v) => setGrantScope(v === 'delete' ? 'delete' : 'revise')}
                        options={[
                          { value: 'revise', label: 'revise' },
                          { value: 'delete', label: 'delete' },
                        ]}
                      />
                    </div>
                    <div className="field">
                      <label className="lbl" htmlFor="grant-for">
                        <span>{t('details.grantFor')}</span>
                      </label>
                      <input
                        id="grant-for"
                        type="text"
                        data-testid="grant-for"
                        value={grantFor}
                        placeholder="2h / 7d"
                        onChange={(e) => setGrantFor(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label className="lbl" htmlFor="grant-note">
                      <span>{t('details.grantNote')}</span>
                    </label>
                    <input
                      id="grant-note"
                      type="text"
                      data-testid="grant-note"
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                    />
                  </div>
                  {dialogError && (
                    <div className="dlg-err field-error" role="alert" data-testid="grant-error">
                      {dialogError}
                    </div>
                  )}
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn" data-testid="grant-cancel" onClick={closeDialog}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    data-testid="grant-submit"
                    disabled={busy === 'grant'}
                    onClick={() => void submitGrant()}
                  >
                    {busy === 'grant' ? t('common.loading') : t('details.grant')}
                  </button>
                </div>
              </>
            )}

            {dialog === 'revoke' && (
              <>
                <div className="modal-body">
                  <div className="field">
                    <label className="lbl" htmlFor="revoke-to">
                      <span>
                        {t('details.grantTo')}
                        <i aria-hidden="true"> *</i>
                      </span>
                    </label>
                    <Select
                      id="revoke-to"
                      testId="revoke-to"
                      ariaLabel={t('details.grantTo')}
                      value={revokeTo}
                      onChange={setRevokeTo}
                      options={[{ value: '', label: '—' }, ...revokeOptions.map((x) => ({ value: x, label: x }))]}
                    />
                    {revokeOptions.length === 0 && <div className="hint">{t('common.none')}</div>}
                  </div>
                  <div className="field">
                    <label className="lbl" htmlFor="revoke-scope">
                      <span>{t('details.grantScope')}</span>
                    </label>
                    <Select
                      id="revoke-scope"
                      testId="revoke-scope"
                      ariaLabel={t('details.grantScope')}
                      value={revokeScope}
                      onChange={(v) => setRevokeScope(v === 'revise' || v === 'delete' ? v : '')}
                      options={[
                        { value: '', label: t('common.all') },
                        { value: 'revise', label: 'revise' },
                        { value: 'delete', label: 'delete' },
                      ]}
                    />
                  </div>
                  {dialogError && (
                    <div className="dlg-err field-error" role="alert" data-testid="revoke-error">
                      {dialogError}
                    </div>
                  )}
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn" data-testid="revoke-cancel" onClick={closeDialog}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    data-testid="revoke-submit"
                    disabled={busy === 'revoke'}
                    onClick={() => void submitRevoke()}
                  >
                    {busy === 'revoke' ? t('common.loading') : t('details.revoke')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default DetailsView;
