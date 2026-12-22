/**
 * Edit / Details feature — pure helpers (no React; storage access is guarded).
 *
 * Everything that can be decided without rendering lives here so the Vitest
 * suite in `__tests__/` can cover limits, payload shapes, error mapping and
 * conflict/draft state transitions without a DOM.
 */

import type {
  ConflictDetails,
  Conversation,
  CreateInput,
  PermRef,
  ReviseInput,
  Snapshot,
  ValidationDetail,
  WriteEvent,
} from '../../api/types';
import { KINDS, PRIORITIES, validateConversationDraft, type DraftLike } from '../../core/fieldSchema';

/* ------------------------------------------------------------------ */
/* Form model                                                          */
/* ------------------------------------------------------------------ */

export type EditMode = 'new' | 'reply' | 'revise';
export type EditPriority = 'normal' | 'high';

/** Raw string values of the FIELD_SCHEMA-driven editor form. */
export interface EditForm {
  to: string[];
  toDesc: string;
  kind: string;
  priority: string;
  project: string;
  branch: string;
  task: string;
  subject: string;
  body: string;
  /** read-only context: `edit:<conv>` reply target, or existing `replyTo` on revise */
  replyTo: string | null;
}

/** field → message (same keys as `E_VALIDATION.details[].field`) */
export type FieldErrors = Record<string, string>;

export interface DraftRecord {
  v: 1;
  convId: string | null;
  mode: EditMode;
  form: EditForm;
}

export interface PrefillAgent {
  code: string;
  status?: string;
}

export function emptyForm(): EditForm {
  return {
    to: [],
    toDesc: '',
    kind: 'info',
    priority: 'normal',
    project: '',
    branch: '',
    task: '',
    subject: '',
    body: '',
    replyTo: null,
  };
}

function dedupe(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const s = String(raw ?? '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

function mostRecentConversation(snapshot: Snapshot | null | undefined): Conversation | null {
  const convs = snapshot?.conversations ?? [];
  let best: Conversation | null = null;
  let bestTs = -Infinity;
  for (const c of convs) {
    const ts = Date.parse(String(c.updatedAt ?? c.createdAt ?? ''));
    const score = Number.isFinite(ts) ? ts : 0;
    if (!best || score > bestTs) {
      best = c;
      bestTs = score;
    }
  }
  return best;
}

/** New conversation: project/branch/task copied from the most recent conversation, kind `info`. */
export function prefillForNew(snapshot: Snapshot | null | undefined): EditForm {
  const latest = mostRecentConversation(snapshot);
  return {
    ...emptyForm(),
    kind: 'info',
    priority: 'normal',
    project: latest?.project ?? '',
    branch: latest?.branch ?? '',
    task: latest?.task ?? '',
  };
}

/**
 * Reply (new conversation with `replyTo`): route back to the sender when it is
 * a registered (non-retired) agent; when the conversation was sent by HUMAN,
 * reply to its recipients instead. `toDesc` is carried over only when `to` is empty.
 */
export function prefillForReply(conv: Conversation, agents?: readonly PrefillAgent[]): EditForm {
  const from = String(conv.from ?? '').trim();
  let to: string[] = [];
  if (from === 'HUMAN') {
    to = dedupe(conv.to ?? []);
  } else if (from && (from === 'ALL' || from === 'SYSTEM' || from === 'BRIDGE')) {
    to = [from];
  } else if (from) {
    if (agents && agents.length > 0) {
      if (agents.some((a) => a.code === from && a.status !== 'retired')) to = [from];
    } else {
      to = [from];
    }
  }
  return {
    ...emptyForm(),
    to,
    toDesc: to.length === 0 ? String(conv.toDesc ?? '') : '',
    kind: 'report',
    priority: 'normal',
    project: conv.project ?? '',
    branch: conv.branch ?? '',
    task: conv.task ?? '',
    replyTo: conv.conv,
  };
}

/** Revise: prefill from the conversation's latest version fields (+ body when already loaded). */
export function prefillForRevise(conv: Conversation, body?: string): EditForm {
  return {
    to: dedupe(conv.to ?? []),
    toDesc: String(conv.toDesc ?? ''),
    kind: String(conv.kind ?? 'info'),
    priority: String(conv.priority ?? 'normal'),
    project: conv.project ?? '',
    branch: conv.branch ?? '',
    task: conv.task ?? '',
    subject: conv.subject ?? '',
    body: body ?? '',
    replyTo: conv.replyTo ?? null,
  };
}

export function prefillForMode(
  mode: EditMode,
  conv: Conversation | null,
  snapshot: Snapshot | null,
  agents?: readonly PrefillAgent[],
): EditForm {
  if (mode === 'revise' && conv) return prefillForRevise(conv);
  if (mode === 'reply' && conv) return prefillForReply(conv, agents);
  return prefillForNew(snapshot);
}

/** True when a field is part of the form (so inline errors can be placed under it). */
export const FORM_FIELDS: readonly string[] = [
  'to', 'toDesc', 'kind', 'priority', 'project', 'branch', 'task', 'subject', 'body', 'replyTo',
];

/* ------------------------------------------------------------------ */
/* Local validation                                                    */
/* ------------------------------------------------------------------ */

/** Collapse `ValidationDetail[]` into a `{field: message}` map (first message per field wins). */
export function fieldErrorsFromDetails(details: readonly ValidationDetail[]): FieldErrors {
  const out: FieldErrors = {};
  for (const d of details ?? []) {
    if (!d) continue;
    const field = String(d.field ?? '').trim() || '_';
    if (!(field in out)) out[field] = String(d.message || d.code || 'invalid');
  }
  return out;
}

function toDraftLike(form: Partial<EditForm> | DraftLike): DraftLike {
  return {
    project: form.project ?? '',
    branch: form.branch ?? '',
    task: form.task ?? '',
    to: form.to ?? [],
    toDesc: form.toDesc ?? '',
    kind: form.kind ?? '',
    subject: form.subject ?? '',
    body: form.body ?? '',
    priority: form.priority ?? '',
    replyTo: form.replyTo ?? null,
  };
}

/**
 * Pre-submit validation with the exact `E_VALIDATION.details[]` semantics
 * (required fields, ≤ max in code points, kind/priority enum, to-or-toDesc, recipient format).
 */
export function validateDraftForm(draft: DraftLike): FieldErrors {
  return fieldErrorsFromDetails(validateConversationDraft(toDraftLike(draft), { partial: false }));
}

/* ------------------------------------------------------------------ */
/* Payload builders                                                    */
/* ------------------------------------------------------------------ */

function csv(list: readonly string[]): string[] {
  return dedupe(list);
}

function trimmed(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

/**
 * `POST /api/conversations` body (create or reply). The client forces
 * `from: 'HUMAN'`. `replyTo` is only sent when the form carries one
 * (reply mode); a brand-new message never sends `replyTo`.
 */
export function buildCreatePayload(form: EditForm, replyToOverride?: string | null): CreateInput {
  const replyTo = replyToOverride !== undefined ? trimmed(replyToOverride) : trimmed(form.replyTo);
  const to = csv(form.to);
  const toDesc = trimmed(form.toDesc);
  const payload: CreateInput = {
    project: trimmed(form.project),
    branch: trimmed(form.branch),
    task: trimmed(form.task),
    kind: trimmed(form.kind) as CreateInput['kind'],
    subject: trimmed(form.subject),
    body: form.body ?? '',
    from: 'HUMAN',
    to,
    toDesc: toDesc ? toDesc : null,
    priority: trimmed(form.priority) === 'high' ? 'high' : 'normal',
  };
  if (replyTo) payload.replyTo = replyTo;
  return payload;
}

/**
 * `PUT /api/conversations/:conv` body (revise): full patch of the editable
 * fields + mandatory `baseVer`. `baseVerOverride` is used after resolving an
 * `E_CONFLICT` ("Save as new on latest" → currentVer).
 */
export function buildRevisePayload(form: EditForm, conv: Pick<Conversation, 'latestVer'>, baseVerOverride?: number): ReviseInput {
  const toDesc = trimmed(form.toDesc);
  const baseVer = baseVerOverride !== undefined && Number.isFinite(baseVerOverride) ? baseVerOverride : Number(conv.latestVer);
  return {
    baseVer,
    project: trimmed(form.project),
    branch: trimmed(form.branch),
    task: trimmed(form.task),
    to: csv(form.to),
    toDesc: toDesc ? toDesc : null,
    kind: trimmed(form.kind) as ReviseInput['kind'],
    subject: trimmed(form.subject),
    body: form.body ?? '',
    priority: (trimmed(form.priority) === 'high' ? 'high' : 'normal') as EditPriority,
  };
}

/** Conversation id from a `WriteEvent`-shaped response (`{conv}` / `{conversation:{conv}}` / `{result:{conv}}`). */
export function writtenConvId(res: unknown): string | null {
  if (!res || typeof res !== 'object') return null;
  const r = res as Record<string, unknown>;
  const pick = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const direct = pick(r.conv);
  if (direct) return direct;
  for (const key of ['conversation', 'result', 'event'] as const) {
    const nested = r[key];
    if (nested && typeof nested === 'object') {
      const id = pick((nested as Record<string, unknown>).conv);
      if (id) return id;
    }
  }
  return null;
}

/** Version number from a `WriteEvent`-shaped response (null when absent). */
export function writtenVer(res: WriteEvent | unknown): number | null {
  if (!res || typeof res !== 'object') return null;
  const v = Number((res as Record<string, unknown>).ver);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/* ------------------------------------------------------------------ */
/* API error mapping                                                   */
/* ------------------------------------------------------------------ */

export type MappedErrorKind = 'validation' | 'conflict' | 'forbidden' | 'not_found' | 'other';

export interface MappedApiError {
  kind: MappedErrorKind;
  code: string;
  message: string;
  hint?: string;
  /** field → message from `E_VALIDATION.details[]` (empty for other kinds) */
  fieldErrors: FieldErrors;
  details: ValidationDetail[];
  /** parsed `E_CONFLICT.details` (null when missing/malformed) */
  conflict: ConflictDetails | null;
  /** `E_FORBIDDEN.details.owner` */
  owner: string | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Classify any thrown value (real `BridgeApiError`, a duck-typed fake, an
 * `Error`, or anything else) into the four UI branches of spec §7.3:
 * E_VALIDATION → inline fields, E_CONFLICT → 3-choice modal, E_FORBIDDEN →
 * owner / request-perm banner, everything else → banner + toast.
 */
export function mapApiError(err: unknown): MappedApiError {
  let code = 'E_INTERNAL';
  let message = 'Request failed';
  let hint: string | undefined;
  let details: unknown;
  if (isRecord(err)) {
    if (typeof err.code === 'string' && err.code) code = err.code;
    if (typeof err.message === 'string' && err.message) message = err.message;
    else if (err instanceof Error && err.message) message = err.message;
    if (typeof err.hint === 'string' && err.hint) hint = err.hint;
    if ('details' in err) details = err.details;
  } else if (err instanceof Error && err.message) {
    message = err.message;
  } else if (err !== null && err !== undefined && String(err).trim()) {
    message = String(err);
  }

  if (code === 'E_VALIDATION') {
    const list: ValidationDetail[] = [];
    if (Array.isArray(details)) {
      for (const item of details) {
        if (!isRecord(item)) continue;
        list.push({
          field: String(item.field ?? ''),
          code: String(item.code ?? ''),
          message: String(item.message ?? item.code ?? 'invalid'),
          ...(item.expected !== undefined ? { expected: item.expected } : {}),
          ...(item.got !== undefined ? { got: item.got } : {}),
          ...(typeof item.hint === 'string' ? { hint: item.hint } : {}),
        });
      }
    }
    return {
      kind: 'validation',
      code,
      message,
      hint,
      fieldErrors: fieldErrorsFromDetails(list),
      details: list,
      conflict: null,
      owner: null,
    };
  }

  if (code === 'E_CONFLICT') {
    let conflict: ConflictDetails | null = null;
    if (isRecord(details) && typeof details.currentVer === 'number' && Number.isFinite(details.currentVer)) {
      conflict = {
        conv: typeof details.conv === 'string' ? details.conv : undefined,
        currentVer: details.currentVer,
        currentActor: typeof details.currentActor === 'string' && details.currentActor ? details.currentActor : null,
        currentTs: typeof details.currentTs === 'string' ? details.currentTs : '',
      };
    }
    return { kind: 'conflict', code, message, hint, fieldErrors: {}, details: [], conflict, owner: null };
  }

  if (code === 'E_FORBIDDEN') {
    const owner = isRecord(details) && typeof details.owner === 'string' && details.owner ? details.owner : null;
    return { kind: 'forbidden', code, message, hint, fieldErrors: {}, details: [], conflict: null, owner };
  }

  if (code === 'E_NOT_FOUND') {
    return { kind: 'not_found', code, message, hint, fieldErrors: {}, details: [], conflict: null, owner: null };
  }

  return { kind: 'other', code, message, hint, fieldErrors: {}, details: [], conflict: null, owner: null };
}

/* ------------------------------------------------------------------ */
/* Conflict modal (3 choices)                                          */
/* ------------------------------------------------------------------ */

export type ConflictChoice = 'reload' | 'saveLatest' | 'discard';

export interface ConflictContext {
  conflict: ConflictDetails;
  /** what the user has in the editor right now */
  form: EditForm;
  /** form rebuilt from the latest server version */
  latestForm: EditForm;
}

export interface ConflictOutcome {
  action: 'reload' | 'resubmit' | 'discard';
  /** editor content after applying the choice */
  form: EditForm;
  /** baseVer to send on resubmit / to adopt for the next save */
  baseVer: number;
  closeModal: true;
  keepEdits: boolean;
}

function cloneForm(f: EditForm): EditForm {
  return { ...f, to: [...f.to] };
}

/**
 * Pure state transition for the E_CONFLICT modal:
 * - `reload`     → discard local editor state, load the latest version;
 * - `saveLatest` → keep my edits, resubmit with baseVer = currentVer;
 * - `discard`    → drop my edits and reset the editor to the latest version.
 */
export function applyConflictChoice(choice: ConflictChoice, ctx: ConflictContext): ConflictOutcome {
  const baseVer = ctx.conflict.currentVer;
  if (choice === 'saveLatest') {
    return { action: 'resubmit', form: cloneForm(ctx.form), baseVer, closeModal: true, keepEdits: true };
  }
  if (choice === 'discard') {
    return { action: 'discard', form: cloneForm(ctx.latestForm), baseVer, closeModal: true, keepEdits: false };
  }
  return { action: 'reload', form: cloneForm(ctx.latestForm), baseVer, closeModal: true, keepEdits: false };
}

/* ------------------------------------------------------------------ */
/* Draft persistence (`localStorage['bridge.draft.<viewKey>']`)        */
/* ------------------------------------------------------------------ */

export const DRAFT_PREFIX = 'bridge.draft.';

export function draftKey(viewKey: string): string {
  return `${DRAFT_PREFIX}${viewKey}`;
}

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    /* quota / privacy mode — drafts are best-effort */
  }
}

function storageRemove(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function sanitizeForm(raw: unknown): EditForm {
  const base = emptyForm();
  if (!isRecord(raw)) return base;
  const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback);
  const to = Array.isArray(raw.to)
    ? dedupe(raw.to.filter((x): x is string => typeof x === 'string'))
    : typeof raw.to === 'string'
      ? dedupe(raw.to.split(','))
      : [];
  const kind = str(raw.kind, 'info');
  const priority = str(raw.priority, 'normal');
  return {
    to,
    toDesc: str(raw.toDesc),
    kind: (KINDS as readonly string[]).includes(kind) ? kind : 'info',
    priority: (PRIORITIES as readonly string[]).includes(priority) ? priority : 'normal',
    project: str(raw.project),
    branch: str(raw.branch),
    task: str(raw.task),
    subject: str(raw.subject),
    body: str(raw.body),
    replyTo: typeof raw.replyTo === 'string' && raw.replyTo ? raw.replyTo : null,
  };
}

/** Persist the editor draft (mode + form) under `bridge.draft.<viewKey>`. */
export function writeDraft(viewKey: string, mode: EditMode, convId: string | null, form: EditForm): void {
  const rec: DraftRecord = { v: 1, convId, mode, form: sanitizeForm(form) };
  storageSet(draftKey(viewKey), JSON.stringify(rec));
}

/** Read a saved draft; returns null when missing/corrupt. */
export function readDraft(viewKey: string): DraftRecord | null {
  const raw = storageGet(draftKey(viewKey));
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as unknown;
    if (!isRecord(o)) return null;
    const mode = o.mode === 'new' || o.mode === 'reply' || o.mode === 'revise' ? o.mode : null;
    if (!mode || !isRecord(o.form)) return null;
    return {
      v: 1,
      convId: typeof o.convId === 'string' && o.convId ? o.convId : null,
      mode,
      form: sanitizeForm(o.form),
    };
  } catch {
    return null;
  }
}

export function clearDraft(viewKey: string): void {
  storageRemove(draftKey(viewKey));
}

/* ------------------------------------------------------------------ */
/* Details helpers                                                     */
/* ------------------------------------------------------------------ */

export interface PermRequestInfo {
  /** conversation the grant applies to (`perm.conv`, or replyTo fallback) */
  targetConv: string;
  /** who receives the grant (the requester = `conv.from`) */
  grantee: string;
  scope: 'revise' | 'delete';
  /** the perm-request question to ack after approving/denying */
  ackConv: string;
}

/**
 * Resolve a perm-request question: prefer the additive `conv.perm` field
 * (`{conv, scope}`); otherwise fall back to the `perm request: <short> <scope>`
 * subject convention + `replyTo` target. Returns null for ordinary questions.
 */
export function resolvePermRequest(conv: Conversation): PermRequestInfo | null {
  const raw = (conv as { perm?: PermRef | null }).perm;
  let target = '';
  let scope = '';
  if (isRecord(raw) && typeof raw.conv === 'string' && raw.conv.trim()) {
    target = raw.conv.trim();
    scope = String(raw.scope ?? '');
  } else if (conv.kind === 'question' && /^\s*perm request\b/i.test(String(conv.subject ?? ''))) {
    target = String(conv.replyTo ?? '').trim();
    scope = /\bdelete\b/i.test(String(conv.subject ?? '')) ? 'delete' : 'revise';
  }
  if (!target) return null;
  const grantee = String(conv.from ?? '').trim();
  if (!grantee) return null;
  return {
    targetConv: target,
    grantee,
    scope: scope === 'delete' ? 'delete' : 'revise',
    ackConv: conv.conv,
  };
}

/**
 * Workspace `confirmDelete` setting:
 * - `always`   → always ask (dialog with optional reason);
 * - `nonempty` → ask only when the latest version still has content.
 */
export function needsDeleteConfirm(conv: Pick<Conversation, 'versions' | 'latestVer'>, confirmDelete: string): boolean {
  if (confirmDelete === 'nonempty') {
    const list = Array.isArray(conv.versions) ? conv.versions : [];
    const latest = list.find((v) => v.ver === conv.latestVer) ?? list[list.length - 1];
    return (latest?.chars ?? 0) > 0;
  }
  return true;
}

/** Grantees offered by the Grant dialog: registered non-retired agents + HUMAN (first). */
export function grantCandidates(agents: readonly PrefillAgent[] | undefined): string[] {
  const out = ['HUMAN'];
  for (const a of agents ?? []) {
    if (!a || !a.code) continue;
    if (a.status === 'retired') continue;
    if (!out.includes(a.code)) out.push(a.code);
  }
  return out;
}

/** Grantees offered by the Revoke dialog: current ACL revise ∪ delete minus HUMAN. */
export function revocableTargets(conv: Pick<Conversation, 'acl'>): string[] {
  const all = [...(conv.acl?.revise ?? []), ...(conv.acl?.delete ?? [])];
  return dedupe(all).filter((x) => x !== 'HUMAN');
}

/* ------------------------------------------------------------------ */
/* Handoff from Details → Edit (open editor in reply/revise mode)      */
/* ------------------------------------------------------------------ */

export const EDIT_MODE_EVENT = 'bridge:edit-mode';
const PREFER_PREFIX = 'bridge.edit.prefer.';

function preferKey(convId: string): string {
  return `${PREFER_PREFIX}${convId}`;
}

/**
 * Ask the Edit view for `edit:<conv>` to open in `mode`. Persists the request in
 * `sessionStorage` (for a not-yet-mounted tab) and dispatches a window event
 * (for an already-open tab), so both flows land in the requested mode.
 */
export function requestEditMode(convId: string, mode: 'reply' | 'revise'): void {
  if (!convId) return;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(preferKey(convId), mode);
  } catch {
    /* ignore */
  }
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(EDIT_MODE_EVENT, { detail: { convId, mode } }));
    }
  } catch {
    /* ignore */
  }
}

/** Read and clear the pending mode request for `convId`. */
export function consumeRequestedEditMode(convId: string): 'reply' | 'revise' | null {
  if (!convId) return null;
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const v = sessionStorage.getItem(preferKey(convId));
    if (v === null) return null;
    sessionStorage.removeItem(preferKey(convId));
    return v === 'revise' || v === 'reply' ? v : null;
  } catch {
    return null;
  }
}
