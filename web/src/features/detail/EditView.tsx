/**
 * EditView — `edit:new` (new message), `edit:<conv>` in two modes:
 *   - reply  : new conversation with `replyTo` (default when the conv exists)
 *   - revise : new version of the conv (`baseVer` mandatory → E_CONFLICT modal)
 *
 * Fields/labels/hints/limits come from FIELD_SCHEMA (localizedFieldSchema);
 * submit → api.create / api.revise; errors are mapped per spec §7.3.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { actions, convFromKey, mailKey, shortConv, useAppStore } from '../../core/appStore';
import { api } from '../../api/client';
import { KINDS, PRIORITIES, cpLen, getFieldLimits, validateConversationDraft } from '../../core/fieldSchema';
import { localizedFieldSchema, useLocale } from '../../i18n/i18n';
import type { Conversation, ConflictDetails, FieldSchemaField } from '../../api/types';
import type { ViewProps } from '../../core/registry';
import {
  applyConflictChoice,
  buildCreatePayload,
  buildRevisePayload,
  clearDraft,
  consumeRequestedEditMode,
  EDIT_MODE_EVENT,
  fieldErrorsFromDetails,
  mapApiError,
  prefillForMode,
  prefillForNew,
  prefillForReply,
  prefillForRevise,
  readDraft,
  validateDraftForm,
  writeDraft,
  writtenConvId,
  type ConflictChoice,
  type EditForm,
  type EditMode,
  type FieldErrors,
} from './helpers';

interface BannerState {
  kind: 'validation' | 'forbidden' | 'other' | 'info';
  text: string;
  hint?: string;
  owner?: string | null;
}

const FOCUS_ORDER = ['to', 'toDesc', 'kind', 'priority', 'project', 'branch', 'task', 'subject', 'body', 'replyTo'];

/** Workbench wraps every view in `.pane-view.on` (absolute inset 0 + scroll); render inner flow only. */
const ROOT_CLASS = 'detail-view';

function bannerClass(kind: BannerState['kind']): string {
  if (kind === 'forbidden') return 'banner warn';
  if (kind === 'info') return 'banner info';
  return 'banner error';
}

export function EditView({ viewKey }: ViewProps) {
  const { snapshot, groups } = useAppStore();
  const { t, locale, fieldLabel, fieldHint } = useLocale();

  const convId = convFromKey(viewKey);
  const conv = convId ? snapshot?.conversations.find((c) => c.conv === convId) ?? null : null;
  const gid = groups.find((g) => g.tabs.includes(viewKey))?.id;
  const agents = snapshot?.agents;

  const schema = useMemo(() => localizedFieldSchema(locale), [locale]);
  const schemaByKey = useMemo(() => {
    const m = new Map<string, FieldSchemaField>();
    for (const f of schema) m.set(f.key, f);
    return m;
  }, [schema]);
  const limits = useMemo(() => getFieldLimits(), []);

  const [mode, setMode] = useState<EditMode>(() => (viewKey === 'edit:new' ? 'new' : 'reply'));
  const [form, setForm] = useState<EditForm>(() => prefillForMode('new', null, null));
  const [toDescOpen, setToDescOpen] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [conflict, setConflict] = useState<ConflictDetails | null>(null);
  const [conflictBusy, setConflictBusy] = useState<ConflictChoice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [permRequesting, setPermRequesting] = useState(false);
  const [restoredHint, setRestoredHint] = useState(false);
  const [bodyLoading, setBodyLoading] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const initedRef = useRef<string | null>(null);
  const bodyReqRef = useRef(0);
  const bodyEditedRef = useRef(false);

  /* ---------------- latest revise body (not in snapshot) ---------------- */

  const loadLatestBody = useCallback(
    async (target: Conversation, ver: number): Promise<void> => {
      const reqId = ++bodyReqRef.current;
      bodyEditedRef.current = false;
      setBodyLoading(true);
      try {
        const win = await api.show(target.conv, { ver, range: 'full' });
        if (bodyReqRef.current !== reqId) return;
        setForm((prev) => ({ ...prev, body: win.text ?? '' }));
      } catch (e) {
        if (bodyReqRef.current !== reqId) return;
        const m = mapApiError(e);
        setBanner({ kind: 'other', text: `${t('mail.error')} ${m.message}`.trim(), hint: m.hint });
      } finally {
        if (bodyReqRef.current === reqId) setBodyLoading(false);
      }
    },
    [t],
  );

  /* ---------------- initial load (prefill / draft restore) ---------------- */

  useEffect(() => {
    if (!snapshot) return;
    const initId = `${viewKey}|${conv?.conv ?? ''}`;
    if (initedRef.current === initId) return;
    initedRef.current = initId;

    bodyReqRef.current += 1;
    bodyEditedRef.current = false;
    setErrors({});
    setBanner(null);
    setConflict(null);
    setRestoredHint(false);
    setBodyLoading(false);

    const requested = viewKey !== 'edit:new' && convId ? consumeRequestedEditMode(convId) : null;
    let nextMode: EditMode;
    if (viewKey === 'edit:new' || !conv) nextMode = 'new';
    else nextMode = requested === 'revise' ? 'revise' : 'reply';

    let nextForm: EditForm | null = null;
    let usedDraft = false;
    const draft = readDraft(viewKey);
    if (draft) {
      if (draft.mode === nextMode) {
        nextForm = draft.form;
        usedDraft = true;
      } else if (!requested && conv && (draft.mode === 'reply' || draft.mode === 'revise')) {
        nextMode = draft.mode;
        nextForm = draft.form;
        usedDraft = true;
      }
    }
    if (!nextForm) nextForm = prefillForMode(nextMode, conv, snapshot, agents);

    setMode(nextMode);
    setForm(nextForm);
    setToDescOpen(nextForm.to.length === 0 || nextForm.toDesc !== '');
    setRestoredHint(usedDraft);
    if (nextMode === 'revise' && conv && !usedDraft) void loadLatestBody(conv, conv.latestVer);
  }, [snapshot, conv, convId, viewKey, agents, loadLatestBody]);

  /* ---------------- mode switching (reply ⇄ revise) ---------------- */

  const switchMode = useCallback(
    (next: EditMode): void => {
      if (!conv || next === 'new' || next === mode || submitting) return;
      bodyReqRef.current += 1;
      bodyEditedRef.current = false;
      setMode(next);
      setErrors({});
      setBanner(null);
      setConflict(null);
      setRestoredHint(false);
      setBodyLoading(false);
      if (next === 'reply') {
        const f = prefillForReply(conv, agents);
        setForm(f);
        setToDescOpen(f.to.length === 0 || f.toDesc !== '');
      } else {
        const f = prefillForRevise(conv);
        setForm(f);
        setToDescOpen(f.to.length === 0 || f.toDesc !== '');
        void loadLatestBody(conv, conv.latestVer);
      }
    },
    [conv, agents, mode, submitting, loadLatestBody],
  );

  /* ---------------- handoff from Details (Reply / Edit buttons) ---------------- */

  useEffect(() => {
    if (!convId || !conv) return;
    const onMode = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ convId?: string; mode?: string }>).detail;
      if (!detail || detail.convId !== convId) return;
      if (detail.mode !== 'reply' && detail.mode !== 'revise') return;
      consumeRequestedEditMode(convId);
      switchMode(detail.mode);
    };
    window.addEventListener(EDIT_MODE_EVENT, onMode);
    return () => window.removeEventListener(EDIT_MODE_EVENT, onMode);
  }, [convId, conv, switchMode]);

  /* ---------------- derived validation ---------------- */

  const localDetails = useMemo(
    () =>
      validateConversationDraft(
        {
          project: form.project,
          branch: form.branch,
          task: form.task,
          to: form.to,
          toDesc: form.toDesc,
          kind: form.kind,
          subject: form.subject,
          body: form.body,
          priority: form.priority,
          replyTo: form.replyTo ?? undefined,
        },
        { partial: false },
      ),
    [form],
  );
  const localMap = useMemo(() => fieldErrorsFromDetails(localDetails), [localDetails]);
  const problem = (...fields: string[]): boolean => fields.some((f) => Boolean(errors[f]) || Boolean(localMap[f]));
  const okSubject = !problem('subject');
  const okBody = !problem('body');
  const okTo = !problem('to', 'toDesc');
  const okFields = !problem('project', 'branch', 'task', 'kind', 'priority', 'replyTo');

  const toOptions = useMemo(() => {
    const out: string[] = [];
    for (const a of agents ?? []) {
      if (a && a.code && a.status !== 'retired' && !out.includes(a.code)) out.push(a.code);
    }
    for (const x of ['HUMAN', 'ALL']) if (!out.includes(x)) out.push(x);
    return out.filter((x) => !form.to.includes(x));
  }, [agents, form.to]);

  /* ---------------- small helpers ---------------- */

  const meta = (key: string): FieldSchemaField | undefined => schemaByKey.get(key);
  const labelOf = (key: string): string => meta(key)?.label ?? fieldLabel(key);
  const hintOf = (key: string): string => meta(key)?.hint ?? fieldHint(key);
  const req = (key: string): ReactNode => (meta(key)?.required ? <i aria-hidden="true"> *</i> : null);

  const update = useCallback((patch: Partial<EditForm>): void => {
    setForm((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      let next: FieldErrors | null = null;
      for (const k of Object.keys(patch)) {
        if (k in prev) {
          if (!next) next = { ...prev };
          delete next[k];
        }
      }
      return next ?? prev;
    });
  }, []);

  const addTo = (name: string): void => {
    const n = name.trim();
    if (!n || form.to.includes(n)) return;
    update({ to: [...form.to, n] });
  };

  const removeTo = (name: string): void => {
    const next = form.to.filter((x) => x !== name);
    update({ to: next });
    if (next.length === 0) setToDescOpen(true);
  };

  const counter = (key: 'subject' | 'body' | 'project' | 'branch' | 'task' | 'toDesc'): ReactNode => {
    const max = limits[key];
    const n = cpLen(form[key]);
    return (
      <em
        className={`count${n > max ? ' over' : ''}`}
        data-testid={`count-${key}`}
        aria-label={t('edit.charCount', { n, max })}
      >
        {t('edit.charCount', { n, max })}
      </em>
    );
  };

  const focusFirstError = (map: FieldErrors): void => {
    const root = rootRef.current;
    if (!root) return;
    for (const field of FOCUS_ORDER) {
      if (!map[field]) continue;
      const el = root.querySelector<HTMLElement>(
        `[data-field="${field}"] input, [data-field="${field}"] select, [data-field="${field}"] textarea`,
      );
      if (el && typeof el.focus === 'function') {
        try {
          el.focus();
        } catch {
          /* ignore */
        }
        return;
      }
    }
  };

  const errorLine = (key: string): ReactNode =>
    errors[key] ? (
      <div className="err field-error" data-testid={`field-error-${key}`} role="alert">
        {errors[key]}
      </div>
    ) : null;

  const handleApiError = (e: unknown): void => {
    const m = mapApiError(e);
    if (m.kind === 'validation') {
      setErrors(m.fieldErrors);
      const n = Object.keys(m.fieldErrors).length || m.details.length || 1;
      setBanner({
        kind: 'validation',
        text: t('error.validationSummary', { n }),
        hint: m.hint ?? m.details[0]?.hint ?? (m.fieldErrors.to || m.fieldErrors.toDesc ? t('edit.toOrToDesc') : undefined),
      });
      focusFirstError(m.fieldErrors);
    } else if (m.kind === 'conflict' && m.conflict) {
      setConflict(m.conflict);
      setBanner(null);
    } else if (m.kind === 'forbidden') {
      setBanner({ kind: 'forbidden', text: m.message, hint: m.hint ?? t('error.forbiddenHint'), owner: m.owner });
      actions.setToast(m.message, 'error');
    } else {
      setBanner({ kind: 'other', text: m.message, hint: m.hint });
      actions.setToast(m.message, 'error');
    }
  };

  /* ---------------- actions ---------------- */

  const cancel = (): void => {
    clearDraft(viewKey);
    if (gid) actions.closeTab(gid, viewKey);
    else actions.setToast(t('edit.discard'), 'info');
  };

  const saveDraft = (): void => {
    writeDraft(viewKey, mode, conv?.conv ?? null, form);
    setRestoredHint(false);
    actions.setToast(`${t('common.save')} ✓`, 'ok');
  };

  async function submit(baseVerOverride?: number): Promise<void> {
    if (submitting || bodyLoading) return;
    setBanner(null);
    const localErrors = validateDraftForm(form);
    if (Object.keys(localErrors).length > 0) {
      setErrors(localErrors);
      setBanner({
        kind: 'validation',
        text: t('error.validationSummary', { n: Object.keys(localErrors).length }),
        hint: localErrors.to || localErrors.toDesc ? t('edit.toOrToDesc') : undefined,
      });
      focusFirstError(localErrors);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      if (mode === 'revise' && conv) {
        const res = await api.revise(conv.conv, buildRevisePayload(form, conv, baseVerOverride));
        clearDraft(viewKey);
        setRestoredHint(false);
        setBanner(null);
        const ver = typeof res?.ver === 'number' ? res.ver : conv.latestVer + 1;
        actions.setToast(t('edit.saved', { ver }), 'ok');
        await actions.refreshSnapshot();
        actions.openView(mailKey(conv.conv), gid ? { gid } : undefined);
      } else {
        const payload = buildCreatePayload(form, mode === 'reply' ? conv?.conv ?? form.replyTo ?? null : null);
        const res = await api.create(payload);
        const newConv = writtenConvId(res);
        clearDraft(viewKey);
        setRestoredHint(false);
        setBanner(null);
        const snap = await actions.refreshSnapshot();
        if (newConv) {
          actions.setToast(t('edit.created', { conv: shortConv(newConv) }), 'ok');
          actions.openView(mailKey(newConv), gid ? { gid } : undefined);
        } else {
          actions.setToast(`${t('edit.send')} ✓`, 'ok');
          if (gid) actions.closeTab(gid, viewKey);
        }
        // keep the editor ready for the next message while the tab stays open
        const freshConv = mode === 'reply' && conv ? snap?.conversations.find((c) => c.conv === conv.conv) ?? conv : null;
        const nextForm = mode === 'new' || !freshConv ? prefillForNew(snap) : prefillForReply(freshConv, agents);
        bodyReqRef.current += 1;
        bodyEditedRef.current = false;
        setErrors({});
        setForm(nextForm);
        setToDescOpen(nextForm.to.length === 0 || nextForm.toDesc !== '');
      }
    } catch (e) {
      handleApiError(e);
    } finally {
      setSubmitting(false);
    }
  }

  async function chooseConflict(choice: ConflictChoice): Promise<void> {
    if (!conflict || conflictBusy) return;
    if (choice === 'saveLatest') {
      const outcome = applyConflictChoice('saveLatest', { conflict, form, latestForm: form });
      setConflict(null);
      setBanner(null);
      await submit(outcome.baseVer);
      return;
    }
    setConflictBusy(choice);
    try {
      const snap = await actions.refreshSnapshot();
      const fresh = snap?.conversations.find((c) => c.conv === convId) ?? conv;
      let latestForm: EditForm = form;
      if (fresh) {
        latestForm = mode === 'revise' ? prefillForRevise(fresh) : prefillForReply(fresh, agents);
        if (mode === 'revise') {
          try {
            const win = await api.show(fresh.conv, { ver: fresh.latestVer, range: 'full' });
            latestForm = { ...latestForm, body: win.text ?? '' };
          } catch {
            /* body unavailable — keep the other fields from the fresh snapshot */
          }
        }
      }
      const outcome = applyConflictChoice(choice, { conflict, form, latestForm });
      bodyReqRef.current += 1;
      bodyEditedRef.current = false;
      setBodyLoading(false);
      setForm(outcome.form);
      setToDescOpen(outcome.form.to.length === 0 || outcome.form.toDesc !== '');
      setConflict(null);
      setErrors({});
      setBanner(null);
      setRestoredHint(false);
      actions.setToast(choice === 'discard' ? t('error.unsaved') : t('common.refresh'), 'info');
    } catch (e) {
      setConflict(null);
      handleApiError(e);
    } finally {
      setConflictBusy(null);
    }
  }

  async function requestEditPermission(): Promise<void> {
    if (!conv || permRequesting) return;
    setPermRequesting(true);
    try {
      const res = await api.requestPerm(conv.conv, { scope: 'revise', note: 'edit from GUI' });
      actions.setToast(`${t('details.permRequest')} · ${shortConv(res.request)}`, 'ok');
      await actions.refreshSnapshot();
    } catch (e) {
      const m = mapApiError(e);
      if (m.kind === 'validation') {
        setBanner({ kind: 'info', text: m.message, hint: m.hint });
        actions.setToast(m.message, 'warn');
      } else {
        handleApiError(e);
      }
    } finally {
      setPermRequesting(false);
    }
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!conflict) void submit();
    }
  };

  /* ---------------- loading / not found ---------------- */

  if (!snapshot) {
    return (
      <div className={ROOT_CLASS} data-testid="edit-view" data-mode="loading">
        <div className="pane-pad detail-pad">
          <div className="tiny" data-testid="edit-loading">
            {t('common.loading')}
          </div>
        </div>
      </div>
    );
  }

  if (convId && !conv) {
    return (
      <div className={ROOT_CLASS} data-testid="edit-view" data-mode="missing">
        <div className="pane-pad detail-pad">
          <div className="detail-empty" data-testid="edit-not-found">
            <b>{t('mail.notFound')}</b>
            <span className="tiny mono conv-id">{convId}</span>
            <button type="button" className="ghost" data-testid="edit-cancel" onClick={cancel}>
              {t('edit.cancel')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- render ---------------- */

  const showToDesc = toDescOpen || form.to.length === 0 || form.toDesc !== '' || Boolean(errors.toDesc);
  const heading = mode === 'new' ? t('edit.compose') : mode === 'reply' ? t('edit.reply') : t('edit.revise');
  const primaryLabel = mode === 'revise' ? t('edit.save') : t('edit.send');
  const headNote =
    mode === 'revise' && conv
      ? t('edit.baseVerNote', { ver: conv.latestVer })
      : mode === 'reply' && conv
        ? shortConv(conv.conv)
        : 'FIELD_SCHEMA';

  return (
    <div
      ref={rootRef}
      className={ROOT_CLASS}
      data-testid="edit-view"
      data-mode={mode}
      onKeyDown={onKeyDown}
    >
      <div className="detail-body">
      <div className="pane-pad detail-pad">
        {mode !== 'new' && conv && (
          <div className="mode-toggle" role="tablist" aria-label={t('edit.compose')} data-testid="edit-mode-toggle">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'reply'}
              className={`mode-btn${mode === 'reply' ? ' on' : ''}`}
              data-testid="mode-reply"
              onClick={() => switchMode('reply')}
            >
              {t('edit.reply')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'revise'}
              className={`mode-btn${mode === 'revise' ? ' on' : ''}`}
              data-testid="mode-revise"
              onClick={() => switchMode('revise')}
            >
              {t('edit.revise')} · v{conv.latestVer}
            </button>
          </div>
        )}

        <div className="form-head">
          <span>{heading}</span>
          <span className="tiny mono">{headNote}</span>
        </div>

        {restoredHint && (
          <div className="tiny draft-hint" data-testid="draft-restored">
            {t('edit.draftRestored')}
          </div>
        )}

        {mode === 'reply' && conv && (
          <div className="replyto-line tiny mono" data-testid="edit-reply-to">
            {t('edit.replyToNote', { conv: conv.conv })}
          </div>
        )}

        {banner && (
          <div className={bannerClass(banner.kind)} role="alert" data-testid="edit-banner" data-kind={banner.kind}>
            <div className="grow">
              <div>{banner.text}</div>
              {banner.hint && <div className="tiny banner-hint">{banner.hint}</div>}
              {banner.kind === 'forbidden' && banner.owner && (
                <div className="tiny banner-hint" data-testid="forbidden-owner">
                  {t('error.forbiddenOwner', { owner: banner.owner })}
                </div>
              )}
              {banner.kind === 'forbidden' && conv && conv.owner !== 'HUMAN' && (
                <div className="banner-actions">
                  <button
                    type="button"
                    className="ghost sm"
                    data-testid="edit-request-perm"
                    disabled={permRequesting}
                    onClick={() => void requestEditPermission()}
                  >
                    {permRequesting ? t('common.loading') : t('details.permRequest')}
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="banner-x"
              aria-label={t('error.dismiss')}
              onClick={() => setBanner(null)}
            >
              ×
            </button>
          </div>
        )}

        <form className="compose" autoComplete="off" noValidate onSubmit={(e) => e.preventDefault()}>
          {/* To (chips) + toDesc (at least one required) */}
          <div className={`field${errors.to ? ' invalid' : ''}`} data-field="to">
            <div className="lbl">
              <span>
                {labelOf('to')}
                {req('to')}
              </span>
              <span className="tiny">{hintOf('to')}</span>
            </div>
            <div className="to-box" data-testid="field-to">
              {form.to.map((name) => (
                <span className="to-chip" key={name}>
                  <b>{name}</b>
                  <button
                    type="button"
                    className="to-x"
                    aria-label={`${t('common.delete')} ${name}`}
                    data-testid={`to-remove-${name}`}
                    onClick={() => removeTo(name)}
                  >
                    ×
                  </button>
                </span>
              ))}
              <select
                className="to-add-select"
                aria-label={t('edit.toPlaceholder')}
                data-testid="to-add-select"
                value=""
                onChange={(e) => {
                  if (e.target.value) addTo(e.target.value);
                }}
              >
                <option value="">+ {t('field.to.label')}</option>
                {toOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            {!showToDesc && (
              <div className="to-desc-toggle">
                <button
                  type="button"
                  className="link tiny"
                  data-testid="toggle-toDesc"
                  onClick={() => setToDescOpen(true)}
                >
                  + {labelOf('toDesc')}
                </button>
              </div>
            )}
            {errorLine('to')}
          </div>

          {showToDesc && (
            <div className={`field${errors.toDesc ? ' invalid' : ''}`} data-field="toDesc">
              <label className="lbl">
                <span>{labelOf('toDesc')}</span>
                {counter('toDesc')}
              </label>
              <input
                type="text"
                data-testid="field-toDesc"
                value={form.toDesc}
                placeholder={t('edit.toDescPlaceholder')}
                title={hintOf('toDesc')}
                onChange={(e) => update({ toDesc: e.target.value })}
              />
              <div className="hint">{hintOf('toDesc')}</div>
              {errorLine('toDesc')}
            </div>
          )}

          <div className="two">
            <div className={`field${errors.kind ? ' invalid' : ''}`} data-field="kind">
              <label className="lbl">
                <span>
                  {t('field.kind.label')}
                  {req('kind')}
                </span>
              </label>
              <select
                data-testid="field-kind"
                value={form.kind}
                title={hintOf('kind')}
                onChange={(e) => update({ kind: e.target.value })}
              >
                {(meta('kind')?.enum ?? [...KINDS]).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              {errorLine('kind')}
            </div>
            <div className={`field${errors.priority ? ' invalid' : ''}`} data-field="priority">
              <label className="lbl">
                <span>
                  {t('field.priority.label')}
                  {req('priority')}
                </span>
              </label>
              <select
                data-testid="field-priority"
                value={form.priority}
                title={hintOf('priority')}
                onChange={(e) => update({ priority: e.target.value })}
              >
                {(meta('priority')?.enum ?? [...PRIORITIES]).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              {errorLine('priority')}
            </div>
          </div>

          <div className={`field${errors.project ? ' invalid' : ''}`} data-field="project">
            <label className="lbl">
              <span>
                {t('field.project.label')}
                {req('project')}
              </span>
              {counter('project')}
            </label>
            <input
              type="text"
              data-testid="field-project"
              value={form.project}
              placeholder="studio"
              title={hintOf('project')}
              onChange={(e) => update({ project: e.target.value })}
            />
            {errorLine('project')}
          </div>

          <div className="two">
            <div className={`field${errors.branch ? ' invalid' : ''}`} data-field="branch">
              <label className="lbl">
                <span>
                  {t('field.branch.label')}
                  {req('branch')}
                </span>
                {counter('branch')}
              </label>
              <input
                type="text"
                data-testid="field-branch"
                value={form.branch}
                placeholder="-"
                title={hintOf('branch')}
                onChange={(e) => update({ branch: e.target.value })}
              />
              {errorLine('branch')}
            </div>
            <div className={`field${errors.task ? ' invalid' : ''}`} data-field="task">
              <label className="lbl">
                <span>
                  {t('field.task.label')}
                  {req('task')}
                </span>
                {counter('task')}
              </label>
              <input
                type="text"
                data-testid="field-task"
                value={form.task}
                placeholder="p0-env"
                title={hintOf('task')}
                onChange={(e) => update({ task: e.target.value })}
              />
              {errorLine('task')}
            </div>
          </div>

          <div className={`field${errors.subject ? ' invalid' : ''}`} data-field="subject">
            <label className="lbl">
              <span>
                {t('field.subject.label')}
                {req('subject')}
              </span>
              {counter('subject')}
            </label>
            <input
              type="text"
              data-testid="field-subject"
              value={form.subject}
              placeholder={t('edit.subjectPlaceholder')}
              title={hintOf('subject')}
              onChange={(e) => update({ subject: e.target.value })}
            />
            <div className="hint">{hintOf('subject')}</div>
            {errorLine('subject')}
          </div>

          <div className={`field${errors.body ? ' invalid' : ''}`} data-field="body">
            <label className="lbl">
              <span>
                {t('field.body.label')}
                {req('body')}
              </span>
              <span className="body-count">
                {bodyLoading && (
                  <span className="tiny loading-note" data-testid="body-loading">
                    {t('common.loading')}
                  </span>
                )}
                {counter('body')}
              </span>
            </label>
            <textarea
              className="body-input"
              data-testid="field-body"
              rows={7}
              value={form.body}
              placeholder={t('edit.bodyPlaceholder')}
              title={hintOf('body')}
              disabled={bodyLoading}
              onChange={(e) => {
                bodyEditedRef.current = true;
                update({ body: e.target.value });
              }}
            />
            <div className="hint">
              {t('edit.firstLineHint')}
              {hintOf('body') && hintOf('body') !== t('edit.firstLineHint') ? ` · ${hintOf('body')}` : ''}
            </div>
            {errorLine('body')}
          </div>

          <div className="checks" data-testid="edit-checks">
            <span className={`check${okSubject ? '' : ' bad'}`} data-testid="check-subject">
              {okSubject ? '✓' : '✗'} {t('field.subject.label')} ≤ {limits.subject}
            </span>
            <span className={`check${okBody ? '' : ' bad'}`} data-testid="check-body">
              {okBody ? '✓' : '✗'} {t('field.body.label')} ≤ {limits.body}
            </span>
            <span className={`check${okTo ? '' : ' bad'}`} data-testid="check-to">
              {okTo ? '✓' : '✗'} {t('edit.toOrToDesc')}
            </span>
            <span className={`check${okFields ? '' : ' bad'}`} data-testid="check-fields">
              {okFields ? '✓' : '✗'} {t('edit.required')}
            </span>
          </div>

          <div className="actions">
            <button type="button" className="ghost" data-testid="edit-cancel" onClick={cancel}>
              {t('edit.cancel')}
            </button>
            <button type="button" className="ghost" data-testid="edit-save-draft" disabled={submitting} onClick={saveDraft}>
              {t('common.save')}
            </button>
            <button
              type="submit"
              className="primary"
              data-testid="edit-send"
              disabled={submitting || bodyLoading}
              onClick={() => void submit()}
            >
              {submitting ? t('common.loading') : primaryLabel}
            </button>
          </div>
        </form>
      </div>
      </div>

      {conflict && (
        <div className="modal detail-modal" role="dialog" aria-modal="true" data-testid="conflict-modal">
          <div className="modal-card conflict-card">
            <div className="modal-head">
              <span>{t('conflict.title')}</span>
              <span className="tiny mono">E_CONFLICT</span>
            </div>
            <div className="modal-body">
              <p className="conflict-text">
                {t('conflict.body', {
                  ver: conflict.currentVer,
                  actor: conflict.currentActor ?? t('conflict.unknownActor'),
                  time: conflict.currentTs || '—',
                })}
              </p>
              <dl className="meta-grid conflict-meta">
                <div>
                  <dt>{t('conflict.currentVer')}</dt>
                  <dd>v{conflict.currentVer}</dd>
                </div>
                <div>
                  <dt>{t('conflict.currentActor')}</dt>
                  <dd>{conflict.currentActor ?? t('conflict.unknownActor')}</dd>
                </div>
                <div>
                  <dt>{t('conflict.currentTs')}</dt>
                  <dd>{conflict.currentTs || '—'}</dd>
                </div>
              </dl>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                data-testid="conflict-discard"
                title={t('conflict.discardHint')}
                disabled={Boolean(conflictBusy) || submitting}
                onClick={() => void chooseConflict('discard')}
              >
                {t('conflict.discard')}
              </button>
              <button
                type="button"
                className="btn"
                data-testid="conflict-reload"
                title={t('conflict.reloadHint')}
                disabled={Boolean(conflictBusy) || submitting}
                onClick={() => void chooseConflict('reload')}
              >
                {conflictBusy === 'reload' ? t('common.loading') : t('conflict.reload')}
              </button>
              <button
                type="button"
                className="btn primary"
                data-testid="conflict-save-latest"
                title={t('conflict.saveAsNewHint')}
                disabled={Boolean(conflictBusy) || submitting}
                onClick={() => void chooseConflict('saveLatest')}
              >
                {t('conflict.saveAsNew')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default EditView;
