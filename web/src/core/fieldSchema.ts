/**
 * FIELD_SCHEMA fallback + local form validation.
 *
 * `bin/bridge.mjs` owns FIELD_SCHEMA (single source of truth); `/api/spec` does
 * not include the schema, so the GUI ships this fallback mirroring the limits
 * in docs/gui/spec.md §7.3 / `FIELD_SCHEMA` in bin/bridge.mjs. If the server
 * ever returns `schema` on /api/spec, consumers may prefer that.
 */

import type { FieldSchemaField, ValidationDetail } from '../api/types';

export const KINDS = ['info', 'question', 'report', 'task', 'decision_request', 'ack'] as const;
export const PRIORITIES = ['normal', 'high'] as const;

export const LIMITS = {
  SUBJECT: 30,
  BODY: 8000,
  WORD: 80,
  DESC: 200,
  REPLY_TO: 64,
  FROM: 24,
} as const;

/** Chinese labels/hints are verbatim from bin/bridge.mjs FIELD_SCHEMA (used for zh-CN). */
export const FALLBACK_FIELD_SCHEMA: FieldSchemaField[] = [
  { key: 'project', label: '项目', required: true, max: LIMITS.WORD, hint: '项目别名，如 studio / thesis / job / general', labelEn: 'Project', hintEn: 'Project alias, e.g. studio / thesis / job / general' },
  { key: 'branch', label: '分支', required: true, max: LIMITS.WORD, hint: '工作分支，如 ep/demo-31s；无分支填 -', labelEn: 'Branch', hintEn: 'Work branch, e.g. ep/demo-31s; use - if there is none' },
  { key: 'task', label: '任务', required: true, max: LIMITS.WORD, hint: '任务 id，如 p0-env', labelEn: 'Task', hintEn: 'Task id, e.g. p0-env' },
  { key: 'from', label: '发件', required: true, max: LIMITS.FROM, hint: '你的注册名；用户为 HUMAN；create 时可用 --as 代替', labelEn: 'From', hintEn: 'Your registered name; HUMAN for the user; create may use --as instead' },
  { key: 'to', label: '收件', required: false, max: 0, hint: '已注册名，逗号分隔；可用 ALL / HUMAN；与 toDesc 至少其一', labelEn: 'To', hintEn: 'Registered names, comma separated; ALL / HUMAN allowed; required unless Target description is set' },
  { key: 'toDesc', label: '对象描述', required: false, max: LIMITS.DESC, hint: '不知道收件人是谁时写描述', labelEn: 'Target description', hintEn: 'Describe the recipient when you do not know who they are' },
  { key: 'kind', label: '类型', required: true, enum: [...KINDS], max: 0, hint: 'info | question | report | task | decision_request | ack', labelEn: 'Kind', hintEn: 'info | question | report | task | decision_request | ack' },
  { key: 'subject', label: '标题', required: true, max: LIMITS.SUBJECT, hint: '≤30 字，一句话说清"什么事"', labelEn: 'Subject', hintEn: '≤30 chars, one sentence saying what this is about' },
  { key: 'body', label: '正文', required: true, max: LIMITS.BODY, hint: '第一行写结论/请求，细节在后', labelEn: 'Body', hintEn: 'First line = conclusion / request; details after' },
  { key: 'priority', label: '优先级', required: false, enum: [...PRIORITIES], max: 0, hint: 'normal | high', labelEn: 'Priority', hintEn: 'normal | high' },
  { key: 'replyTo', label: '回复哪条', required: false, max: LIMITS.REPLY_TO, hint: '被回复的 conv（回复=新对话，不要改别人的对话）', labelEn: 'Reply to', hintEn: 'Conversation being replied to (a reply is a new conversation; do not edit others\u2019 messages)' },
];

export const FIELD_SCHEMA: FieldSchemaField[] = FALLBACK_FIELD_SCHEMA;

export function getField(key: string): FieldSchemaField | undefined {
  return FALLBACK_FIELD_SCHEMA.find((f) => f.key === key);
}

/** Code-point length (Subject/Body limits are measured in code points, like core). */
export function cpLen(s: string | null | undefined): number {
  return Array.from(String(s ?? '')).length;
}

/** Character limits used by live counters in the editor (exact same keys as FIELD_SCHEMA). */
export function getFieldLimits(): { subject: number; body: number; project: number; branch: number; task: number; toDesc: number; replyTo: number; from: number } {
  const byKey: Record<string, number> = {};
  for (const f of FALLBACK_FIELD_SCHEMA) byKey[f.key] = f.max;
  return {
    subject: byKey.subject ?? LIMITS.SUBJECT,
    body: byKey.body ?? LIMITS.BODY,
    project: byKey.project ?? LIMITS.WORD,
    branch: byKey.branch ?? LIMITS.WORD,
    task: byKey.task ?? LIMITS.WORD,
    toDesc: byKey.toDesc ?? LIMITS.DESC,
    replyTo: byKey.replyTo ?? LIMITS.REPLY_TO,
    from: byKey.from ?? LIMITS.FROM,
  };
}

export interface DraftLike {
  project?: string | null;
  branch?: string | null;
  task?: string | null;
  from?: string | null;
  to?: string[] | string | null;
  toDesc?: string | null;
  kind?: string | null;
  subject?: string | null;
  body?: string | null;
  priority?: string | null;
  replyTo?: string | null;
}

const RESERVED = new Set(['ALL', 'HUMAN', 'SYSTEM', 'BRIDGE']);
const CODE_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;

function toList(v: string[] | string | null | undefined): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

/**
 * Local pre-submit validation with the same shape as `E_VALIDATION.details[]`:
 * `{field, code, message, expected?, got?, hint?}`.
 *
 * - `partial: true` → validate only keys present in the draft (used for revise patches).
 * - Returns `[]` when valid.
 */
export function validateConversationDraft(draft: DraftLike, opts: { partial?: boolean } = {}): ValidationDetail[] {
  const partial = Boolean(opts.partial);
  const out: ValidationDetail[] = [];
  const has = (k: keyof DraftLike) => (partial ? Object.prototype.hasOwnProperty.call(draft, k) && draft[k] !== undefined : true);
  const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

  const req = (key: keyof DraftLike) => {
    if (!FALLBACK_FIELD_SCHEMA.find((f) => f.key === key)?.required) return;
    if (!has(key)) return;
    if (!str(draft[key]).trim()) out.push({ field: String(key), code: 'required', message: `${String(key)} is required` });
  };
  const max = (key: keyof DraftLike) => {
    const f = FALLBACK_FIELD_SCHEMA.find((x) => x.key === key);
    if (!f || !f.max || !has(key)) return;
    const n = cpLen(str(draft[key]));
    if (n > f.max) out.push({ field: String(key), code: 'too_long', message: `${String(key)} too long: max ${f.max} chars`, expected: f.max, got: n });
  };

  for (const k of ['project', 'branch', 'task', 'subject', 'body'] as const) { req(k); max(k); }
  // GUI writes are always actor=HUMAN, so `from` is optional in drafts; validate it only when supplied.
  if (draft.from !== undefined && draft.from !== null) max('from');
  if (has('from') && draft.from) {
    const f = str(draft.from).trim();
    if (f && f !== 'HUMAN' && !CODE_RE.test(f)) out.push({ field: 'from', code: 'invalid', message: `invalid actor name: ${f}` });
  }
  max('toDesc');
  max('replyTo');

  if (has('kind') && draft.kind !== undefined && draft.kind !== null) {
    if (!(KINDS as readonly string[]).includes(str(draft.kind))) {
      out.push({ field: 'kind', code: 'enum', message: `invalid kind: ${str(draft.kind)}`, expected: [...KINDS], got: str(draft.kind) });
    }
  }
  if (has('priority') && draft.priority !== undefined && draft.priority !== null && str(draft.priority) !== '') {
    if (!(PRIORITIES as readonly string[]).includes(str(draft.priority))) {
      out.push({ field: 'priority', code: 'enum', message: `invalid priority: ${str(draft.priority)}`, expected: [...PRIORITIES], got: str(draft.priority) });
    }
  }

  if (!partial) {
    const to = toList(draft.to);
    const toDesc = str(draft.toDesc).trim();
    if (to.length === 0 && !toDesc) {
      out.push({ field: 'to', code: 'required', message: 'to or toDesc is required (recipient or target description)', hint: 'Add at least one recipient or a target description' });
    }
  }
  // `to` entries: lowercase registered names, ALL / HUMAN / SYSTEM / BRIDGE reserved are allowed as-is.
  if (has('to') && draft.to) {
    for (const t of toList(draft.to)) {
      if (t === 'ALL' || t === 'HUMAN') continue;
      if (!RESERVED.has(t) && !CODE_RE.test(t)) out.push({ field: 'to', code: 'invalid', message: `invalid recipient: ${t}`, got: t });
    }
  }
  return out;
}
