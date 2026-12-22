import { beforeEach, describe, expect, it } from 'vitest';
import { BridgeApiError } from '../../../api/errors';
import type { ConflictDetails, Conversation, Snapshot } from '../../../api/types';
import {
  applyConflictChoice,
  buildCreatePayload,
  buildRevisePayload,
  clearDraft,
  consumeRequestedEditMode,
  draftKey,
  emptyForm,
  fieldErrorsFromDetails,
  grantCandidates,
  mapApiError,
  needsDeleteConfirm,
  prefillForNew,
  prefillForReply,
  prefillForRevise,
  readDraft,
  requestEditMode,
  resolvePermRequest,
  revocableTargets,
  sanitizeForm,
  validateDraftForm,
  writeDraft,
  writtenConvId,
  writtenVer,
  type EditForm,
} from '../helpers';

function baseConv(over: Partial<Conversation> = {}): Conversation {
  const ts = '2026-12-22T04:00:00.000Z';
  return {
    conv: 'c-1797916975523-c164',
    owner: 'studio-dev',
    project: 'agent-bridge',
    branch: 'gui/v1',
    task: 'G5',
    subject: 'hello world',
    from: 'studio-dev',
    to: ['workbuddy'],
    toDesc: null,
    replyTo: null,
    kind: 'report',
    priority: 'normal',
    status: 'open',
    latestVer: 2,
    createdAt: ts,
    updatedAt: ts,
    readBy: ['workbuddy'],
    acl: { owner: 'studio-dev', manager: null, revise: ['HUMAN', 'studio-dev'], delete: ['HUMAN', 'studio-dev'] },
    versions: [
      { ver: 1, ts, type: 'create', actor: { name: 'studio-dev', kind: 'agent' }, chars: 11, subject: 'hello', deleted: false },
      { ver: 2, ts, type: 'revise', actor: { name: 'studio-dev', kind: 'agent' }, chars: 42, subject: 'hello world', deleted: false },
    ],
    ...over,
  };
}

function validForm(over: Partial<EditForm> = {}): EditForm {
  return {
    ...emptyForm(),
    project: 'agent-bridge',
    branch: 'gui/v1',
    task: 'G5',
    to: ['HUMAN'],
    kind: 'report',
    subject: 'G5 done',
    body: 'Conclusion first.\n\nDetails after.',
    ...over,
  };
}

/* ------------------------------------------------------------------ */
/* validateDraftForm                                                    */
/* ------------------------------------------------------------------ */

describe('validateDraftForm', () => {
  it('accepts a complete draft', () => {
    expect(validateDraftForm(validForm())).toEqual({});
  });

  it('subject limit is 30/31 code points (subject ≤ 30)', () => {
    expect(validateDraftForm(validForm({ subject: 'a'.repeat(30) }))).toEqual({});
    const over = validateDraftForm(validForm({ subject: 'a'.repeat(31) }));
    expect(Object.keys(over)).toEqual(['subject']);
    expect(over.subject).toContain('too long');
  });

  it('counts code points (emoji = 1) for subject and body', () => {
    expect(validateDraftForm(validForm({ subject: '😀'.repeat(30) }))).toEqual({});
    expect(validateDraftForm(validForm({ subject: '😀'.repeat(31) })).subject).toBeTruthy();
    expect(validateDraftForm(validForm({ body: 'x'.repeat(8000) }))).toEqual({});
    expect(validateDraftForm(validForm({ body: 'x'.repeat(8001) })).body).toBeTruthy();
  });

  it('requires to or toDesc (at least one)', () => {
    const missing = validateDraftForm(validForm({ to: [], toDesc: '' }));
    expect(missing.to).toBeTruthy();
    expect(validateDraftForm(validForm({ to: [], toDesc: 'whoever reads this' }))).toEqual({});
    expect(validateDraftForm(validForm({ to: ['studio-dev'], toDesc: '' }))).toEqual({});
  });

  it('enforces project/branch/task required and ≤ 80', () => {
    expect(validateDraftForm(validForm({ project: '' })).project).toBeTruthy();
    expect(validateDraftForm(validForm({ branch: '' })).branch).toBeTruthy();
    expect(validateDraftForm(validForm({ task: '' })).task).toBeTruthy();
    expect(validateDraftForm(validForm({ subject: '' })).subject).toBeTruthy();
    expect(validateDraftForm(validForm({ body: '' })).body).toBeTruthy();
    expect(validateDraftForm(validForm({ project: 'p'.repeat(80) }))).toEqual({});
    expect(validateDraftForm(validForm({ project: 'p'.repeat(81) })).project).toBeTruthy();
  });

  it('enforces toDesc ≤ 200', () => {
    expect(validateDraftForm(validForm({ toDesc: 'd'.repeat(200) }))).toEqual({});
    expect(validateDraftForm(validForm({ toDesc: 'd'.repeat(201) })).toDesc).toBeTruthy();
  });

  it('validates kind and priority enums', () => {
    expect(validateDraftForm(validForm({ kind: 'decision_request' }))).toEqual({});
    expect(validateDraftForm(validForm({ kind: 'bogus' })).kind).toBeTruthy();
    expect(validateDraftForm(validForm({ kind: '' })).kind).toBeTruthy();
    expect(validateDraftForm(validForm({ priority: 'high' }))).toEqual({});
    expect(validateDraftForm(validForm({ priority: 'urgent' })).priority).toBeTruthy();
    expect(validateDraftForm(validForm({ priority: '' }))).toEqual({});
  });

  it('validates recipients (ALL / HUMAN / registered-looking names)', () => {
    expect(validateDraftForm(validForm({ to: ['ALL'] }))).toEqual({});
    expect(validateDraftForm(validForm({ to: ['HUMAN', 'studio-dev'] }))).toEqual({});
    expect(validateDraftForm(validForm({ to: ['not a name'] })).to).toBeTruthy();
  });

  it('collects several field errors at once', () => {
    const errs = validateDraftForm({
      ...emptyForm(),
      kind: '',
    });
    expect(Object.keys(errs).sort()).toEqual(['branch', 'kind', 'project', 'subject', 'body', 'task', 'to'].sort());
  });
});

describe('fieldErrorsFromDetails', () => {
  it('maps the first message per field and keeps unknown fields', () => {
    const map = fieldErrorsFromDetails([
      { field: 'subject', code: 'too_long', message: 'too long' },
      { field: 'subject', code: 'other', message: 'second' },
      { field: 'conv', code: 'deleted', message: 'restore first' },
      { field: '', code: 'x', message: 'anonymous' },
    ]);
    expect(map).toEqual({ subject: 'too long', conv: 'restore first', _: 'anonymous' });
  });
});

/* ------------------------------------------------------------------ */
/* Payload builders                                                     */
/* ------------------------------------------------------------------ */

describe('buildCreatePayload', () => {
  it('produces the CreateInput shape (from HUMAN, to list, toDesc null when blank)', () => {
    const form = validForm({
      project: '  agent-bridge ',
      branch: ' gui/v1 ',
      task: ' G5 ',
      subject: ' G5 done ',
      to: ['studio-dev', ' studio-dev ', 'HUMAN'],
      toDesc: '   ',
      priority: 'high',
      body: 'Conclusion first.\n',
    });
    const payload = buildCreatePayload(form);
    expect(payload).toEqual({
      project: 'agent-bridge',
      branch: 'gui/v1',
      task: 'G5',
      to: ['studio-dev', 'HUMAN'],
      toDesc: null,
      kind: 'report',
      subject: 'G5 done',
      body: 'Conclusion first.\n',
      priority: 'high',
      from: 'HUMAN',
    });
    expect('replyTo' in payload).toBe(false);
    // does not alias the form's to array
    expect(payload.to).not.toBe(form.to);
  });

  it('carries replyTo for reply mode and omits it for a new message override', () => {
    const form = validForm({ to: ['studio-dev'], toDesc: '', replyTo: 'c-1797916975523-c164' });
    expect(buildCreatePayload(form).replyTo).toBe('c-1797916975523-c164');
    expect('replyTo' in buildCreatePayload(form, null)).toBe(false);
    expect(buildCreatePayload(form, 'c-other').replyTo).toBe('c-other');
  });

  it('keeps toDesc when to is empty and normalizes unknown priority to normal', () => {
    const payload = buildCreatePayload(validForm({ to: [], toDesc: '  the reviewer ', priority: 'urgent' }));
    expect(payload.to).toEqual([]);
    expect(payload.toDesc).toBe('the reviewer');
    expect(payload.priority).toBe('normal');
  });
});

describe('buildRevisePayload', () => {
  it('uses conv.latestVer as baseVer and patches every editable field', () => {
    const conv = baseConv({ latestVer: 3 });
    const form = validForm({
      subject: ' revised subject ',
      body: 'new body',
      to: ['workbuddy', 'studio-dev'],
      toDesc: ' ',
      kind: 'task',
      priority: 'high',
      replyTo: conv.conv,
    });
    const payload = buildRevisePayload(form, conv);
    expect(payload).toEqual({
      baseVer: 3,
      project: 'agent-bridge',
      branch: 'gui/v1',
      task: 'G5',
      to: ['workbuddy', 'studio-dev'],
      toDesc: null,
      kind: 'task',
      subject: 'revised subject',
      body: 'new body',
      priority: 'high',
    });
    expect('replyTo' in payload).toBe(false);
  });

  it('accepts a baseVer override (Save as new on latest)', () => {
    const conv = baseConv({ latestVer: 2 });
    expect(buildRevisePayload(validForm(), conv, 7).baseVer).toBe(7);
    expect(buildRevisePayload(validForm(), { latestVer: 4 } as Pick<Conversation, 'latestVer'>).baseVer).toBe(4);
  });

  it('keeps toDesc text when provided', () => {
    const payload = buildRevisePayload(validForm({ to: [], toDesc: 'the release reviewer' }), baseConv());
    expect(payload.to).toEqual([]);
    expect(payload.toDesc).toBe('the release reviewer');
  });
});

describe('writtenConvId / writtenVer', () => {
  it('reads conv/ver from WriteEvent-shaped responses', () => {
    expect(writtenConvId({ id: 'e1', conv: 'c-new', ver: 1, type: 'create' })).toBe('c-new');
    expect(writtenConvId({ conversation: { conv: 'c-nested' } })).toBe('c-nested');
    expect(writtenConvId({ result: { conv: 'c-result' } })).toBe('c-result');
    expect(writtenConvId({ event: { conv: 'c-event' } })).toBe('c-event');
    expect(writtenConvId({ conv: '   ' })).toBeNull();
    expect(writtenConvId({})).toBeNull();
    expect(writtenConvId(null)).toBeNull();
    expect(writtenConvId('c-raw')).toBeNull();
    expect(writtenVer({ conv: 'c-new', ver: 3 })).toBe(3);
    expect(writtenVer({ ver: 0 })).toBeNull();
    expect(writtenVer({})).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* mapApiError                                                          */
/* ------------------------------------------------------------------ */

describe('mapApiError', () => {
  it('maps E_VALIDATION details[] to field errors', () => {
    const err = new BridgeApiError('E_VALIDATION', 'validation failed: subject is required', 400, {
      details: [
        { field: 'subject', code: 'required', message: 'subject is required' },
        { field: 'to', code: 'required', message: 'to or toDesc is required', hint: 'Add at least one recipient or a target description' },
      ],
    });
    const m = mapApiError(err);
    expect(m.kind).toBe('validation');
    expect(m.code).toBe('E_VALIDATION');
    expect(m.fieldErrors).toEqual({
      subject: 'subject is required',
      to: 'to or toDesc is required',
    });
    expect(m.details).toHaveLength(2);
    expect(m.conflict).toBeNull();
    expect(m.owner).toBeNull();
  });

  it('maps E_VALIDATION given as a duck-typed fake error object', () => {
    const fake = {
      name: 'BridgeApiError',
      code: 'E_VALIDATION',
      message: 'validation failed',
      details: [{ field: 'body', code: 'too_long', message: 'body too long: max 8000', expected: 8000, got: 8001 }],
    };
    const m = mapApiError(fake);
    expect(m.kind).toBe('validation');
    expect(m.fieldErrors).toEqual({ body: 'body too long: max 8000' });
    expect(m.details[0].expected).toBe(8000);
  });

  it('maps E_VALIDATION without an array details payload safely', () => {
    const m = mapApiError({ code: 'E_VALIDATION', message: 'bad', details: 'nope' });
    expect(m.kind).toBe('validation');
    expect(m.fieldErrors).toEqual({});
    expect(m.details).toEqual([]);
  });

  it('maps E_CONFLICT with currentVer/currentActor/currentTs', () => {
    const err = new BridgeApiError('E_CONFLICT', 'version conflict: c164 is at v4', 409, {
      hint: 're-read then retry with baseVer 4',
      details: { conv: 'c-1797916975523-c164', currentVer: 4, currentActor: 'studio-dev', currentTs: '2026-12-22T05:00:00.000Z' },
    });
    const m = mapApiError(err);
    expect(m.kind).toBe('conflict');
    expect(m.hint).toBe('re-read then retry with baseVer 4');
    expect(m.conflict).toEqual({
      conv: 'c-1797916975523-c164',
      currentVer: 4,
      currentActor: 'studio-dev',
      currentTs: '2026-12-22T05:00:00.000Z',
    });
  });

  it('maps E_CONFLICT with malformed details to conflict=null', () => {
    const m = mapApiError({ code: 'E_CONFLICT', message: 'conflict', details: { foo: 1 } });
    expect(m.kind).toBe('conflict');
    expect(m.conflict).toBeNull();
  });

  it('maps E_FORBIDDEN and extracts details.owner', () => {
    const withOwner = mapApiError(
      new BridgeApiError('E_FORBIDDEN', 'not allowed to revise', 403, { details: { owner: 'studio-dev', actor: 'HUMAN' } }),
    );
    expect(withOwner.kind).toBe('forbidden');
    expect(withOwner.owner).toBe('studio-dev');
    expect(withOwner.hint).toBeUndefined();

    const noOwner = mapApiError({ code: 'E_FORBIDDEN', message: 'forbidden' });
    expect(noOwner.kind).toBe('forbidden');
    expect(noOwner.owner).toBeNull();
  });

  it('maps E_NOT_FOUND and everything else to other', () => {
    expect(mapApiError(new BridgeApiError('E_NOT_FOUND', 'gone', 404)).kind).toBe('not_found');
    const generic = mapApiError(new Error('socket hang up'));
    expect(generic.kind).toBe('other');
    expect(generic.code).toBe('E_INTERNAL');
    expect(generic.message).toBe('socket hang up');
    const nullish = mapApiError(null);
    expect(nullish.kind).toBe('other');
    expect(nullish.message).toBe('Request failed');
    const usage = mapApiError(new BridgeApiError('E_USAGE', 'invalid duration', 400));
    expect(usage.kind).toBe('other');
    expect(usage.message).toBe('invalid duration');
  });
});

/* ------------------------------------------------------------------ */
/* Conflict 3-choice state machine                                      */
/* ------------------------------------------------------------------ */

describe('applyConflictChoice', () => {
  const conflict: ConflictDetails = {
    conv: 'c-1797916975523-c164',
    currentVer: 5,
    currentActor: 'studio-dev',
    currentTs: '2026-12-22T05:30:00.000Z',
  };
  const mine = validForm({ subject: 'my edit', to: ['studio-dev'], body: 'my body' });
  const latest = validForm({ subject: 'their edit', to: ['workbuddy'], body: 'their body', kind: 'task' });

  it('reload → replace editor with latest, adopt currentVer as baseVer', () => {
    const out = applyConflictChoice('reload', { conflict, form: mine, latestForm: latest });
    expect(out).toEqual({ action: 'reload', form: latest, baseVer: 5, closeModal: true, keepEdits: false });
    expect(out.form.to).not.toBe(latest.to);
    out.form.to.push('HUMAN');
    expect(latest.to).toEqual(['workbuddy']);
  });

  it('saveLatest → keep my edits, resubmit with baseVer = currentVer', () => {
    const out = applyConflictChoice('saveLatest', { conflict, form: mine, latestForm: latest });
    expect(out.action).toBe('resubmit');
    expect(out.keepEdits).toBe(true);
    expect(out.baseVer).toBe(5);
    expect(out.closeModal).toBe(true);
    expect(out.form.subject).toBe('my edit');
    expect(out.form.body).toBe('my body');
    expect(out.form).not.toBe(mine);
    expect(out.form.to).not.toBe(mine.to);
  });

  it('discard → reset editor to latest, no resubmit', () => {
    const out = applyConflictChoice('discard', { conflict, form: mine, latestForm: latest });
    expect(out).toEqual({ action: 'discard', form: latest, baseVer: 5, closeModal: true, keepEdits: false });
  });

  it('a second conflict after saveLatest resolves against the new currentVer', () => {
    const first = applyConflictChoice('saveLatest', { conflict, form: mine, latestForm: latest });
    const second = applyConflictChoice('saveLatest', {
      conflict: { ...conflict, currentVer: 6 },
      form: first.form,
      latestForm: { ...latest, subject: 'even newer' },
    });
    expect(second.baseVer).toBe(6);
    expect(second.action).toBe('resubmit');
    expect(second.form.subject).toBe('my edit');
  });
});

/* ------------------------------------------------------------------ */
/* Drafts                                                               */
/* ------------------------------------------------------------------ */

describe('draft persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('draftKey is bridge.draft.<viewKey>', () => {
    expect(draftKey('edit:new')).toBe('bridge.draft.edit:new');
    expect(draftKey('edit:c-1')).toBe('bridge.draft.edit:c-1');
  });

  it('round-trips mode + form and clears', () => {
    const form = validForm({ to: ['studio-dev', 'HUMAN'], toDesc: 'desc', replyTo: 'c-1' });
    writeDraft('edit:new', 'new', null, form);
    expect(localStorage.getItem('bridge.draft.edit:new')).toBeTruthy();
    const rec = readDraft('edit:new');
    expect(rec).not.toBeNull();
    expect(rec!.mode).toBe('new');
    expect(rec!.convId).toBeNull();
    expect(rec!.form).toEqual(sanitizeForm(form));
    expect(rec!.form.to).toEqual(['studio-dev', 'HUMAN']);

    writeDraft('edit:c-2', 'revise', 'c-2', form);
    expect(readDraft('edit:c-2')!.convId).toBe('c-2');
    expect(readDraft('edit:c-2')!.mode).toBe('revise');

    clearDraft('edit:new');
    expect(readDraft('edit:new')).toBeNull();
    expect(readDraft('edit:never-saved')).toBeNull();
  });

  it('returns null for corrupt or malformed drafts', () => {
    localStorage.setItem('bridge.draft.edit:new', '{not json');
    expect(readDraft('edit:new')).toBeNull();
    localStorage.setItem('bridge.draft.edit:new', JSON.stringify({ mode: 'bogus', form: {} }));
    expect(readDraft('edit:new')).toBeNull();
    localStorage.setItem('bridge.draft.edit:new', JSON.stringify({ mode: 'reply', form: 'nope' }));
    expect(readDraft('edit:new')).toBeNull();
    localStorage.setItem('bridge.draft.edit:new', JSON.stringify([1, 2, 3]));
    expect(readDraft('edit:new')).toBeNull();
  });

  it('sanitizeForm repairs invalid kind/priority and to strings', () => {
    const f = sanitizeForm({ kind: 'weird', priority: 'urgent', to: 'studio-dev, HUMAN ,studio-dev', subject: 42 });
    expect(f.kind).toBe('info');
    expect(f.priority).toBe('normal');
    expect(f.to).toEqual(['studio-dev', 'HUMAN']);
    expect(f.subject).toBe('42');
    expect(f.replyTo).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Prefill                                                              */
/* ------------------------------------------------------------------ */

describe('prefillForReply', () => {
  it('routes back to the agent sender and copies routing defaults', () => {
    const conv = baseConv({ from: 'studio-dev', to: ['workbuddy'], toDesc: null });
    const f = prefillForReply(conv, [{ code: 'studio-dev', status: 'active' }]);
    expect(f.to).toEqual(['studio-dev']);
    expect(f.toDesc).toBe('');
    expect(f.kind).toBe('report');
    expect(f.priority).toBe('normal');
    expect(f.project).toBe('agent-bridge');
    expect(f.branch).toBe('gui/v1');
    expect(f.task).toBe('G5');
    expect(f.subject).toBe('');
    expect(f.body).toBe('');
    expect(f.replyTo).toBe(conv.conv);
  });

  it('replies to the original recipients when the conversation was sent by HUMAN', () => {
    const conv = baseConv({ from: 'HUMAN', to: ['studio-dev', 'workbuddy'], toDesc: null });
    expect(prefillForReply(conv).to).toEqual(['studio-dev', 'workbuddy']);
  });

  it('falls back to toDesc when the sender is retired/unknown', () => {
    const conv = baseConv({ from: 'ghost', to: [], toDesc: 'the release reviewer' });
    const f = prefillForReply(conv, [{ code: 'ghost', status: 'retired' }]);
    expect(f.to).toEqual([]);
    expect(f.toDesc).toBe('the release reviewer');
  });

  it('keeps toDesc empty when to is filled', () => {
    const conv = baseConv({ from: 'studio-dev', to: [], toDesc: 'leftover desc' });
    const f = prefillForReply(conv, [{ code: 'studio-dev', status: 'active' }]);
    expect(f.to).toEqual(['studio-dev']);
    expect(f.toDesc).toBe('');
  });
});

describe('prefillForRevise', () => {
  it('copies the latest version fields and replyTo', () => {
    const conv = baseConv({ toDesc: null, replyTo: 'c-0' });
    const f = prefillForRevise(conv);
    expect(f).toEqual({
      to: ['workbuddy'],
      toDesc: '',
      kind: 'report',
      priority: 'normal',
      project: 'agent-bridge',
      branch: 'gui/v1',
      task: 'G5',
      subject: 'hello world',
      body: '',
      replyTo: 'c-0',
    });
    expect(prefillForRevise(conv, 'loaded body').body).toBe('loaded body');
  });
});

describe('prefillForNew', () => {
  it('copies project/branch/task from the most recently updated conversation', () => {
    const older = baseConv({ conv: 'c-old', project: 'studio', branch: 'b0', task: 't0', updatedAt: '2026-12-21T00:00:00.000Z' });
    const newer = baseConv({ conv: 'c-new', project: 'agent-bridge', branch: 'gui/v1', task: 'G6', updatedAt: '2026-12-22T09:00:00.000Z' });
    const snapshot = { conversations: [older, newer] } as unknown as Snapshot;
    const f = prefillForNew(snapshot);
    expect(f.project).toBe('agent-bridge');
    expect(f.branch).toBe('gui/v1');
    expect(f.task).toBe('G6');
    expect(f.kind).toBe('info');
    expect(f.priority).toBe('normal');
    expect(f.to).toEqual([]);
    expect(f.toDesc).toBe('');
    expect(f.subject).toBe('');
    expect(f.body).toBe('');
    expect(f.replyTo).toBeNull();
  });

  it('returns a blank routing form without conversations', () => {
    expect(prefillForNew(null)).toEqual(emptyForm());
    expect(prefillForNew({ conversations: [] } as unknown as Snapshot)).toEqual(emptyForm());
  });
});

/* ------------------------------------------------------------------ */
/* Perm request / delete confirm / ACL helpers                          */
/* ------------------------------------------------------------------ */

describe('resolvePermRequest', () => {
  it('prefers conv.perm {conv, scope}', () => {
    const conv = baseConv({
      conv: 'c-perm',
      from: 'studio-review',
      kind: 'question',
      subject: 'perm request: 734e revise',
      perm: { conv: 'c-target-734e', scope: 'delete' },
    });
    expect(resolvePermRequest(conv)).toEqual({
      targetConv: 'c-target-734e',
      grantee: 'studio-review',
      scope: 'delete',
      ackConv: 'c-perm',
    });
  });

  it('falls back to subject + replyTo when perm is absent', () => {
    const revise = baseConv({
      conv: 'c-perm',
      from: 'studio-review',
      kind: 'question',
      subject: 'perm request: 734e revise',
      replyTo: 'c-target-734e',
    });
    expect(resolvePermRequest(revise)).toEqual({
      targetConv: 'c-target-734e',
      grantee: 'studio-review',
      scope: 'revise',
      ackConv: 'c-perm',
    });
    const del = baseConv({ ...revise, subject: 'perm request: 734e delete' });
    expect(resolvePermRequest(del)!.scope).toBe('delete');
  });

  it('ignores ordinary questions and requests without a target/requester', () => {
    expect(resolvePermRequest(baseConv({ kind: 'question', subject: 'should we ship?' }))).toBeNull();
    expect(resolvePermRequest(baseConv({ kind: 'report', subject: 'perm request: x revise' }))).toBeNull();
    expect(resolvePermRequest(baseConv({ kind: 'question', subject: 'perm request: 734e revise', replyTo: null }))).toBeNull();
    expect(resolvePermRequest(baseConv({ kind: 'question', subject: 'perm request: x', replyTo: 'c-1', from: '' }))).toBeNull();
  });
});

describe('needsDeleteConfirm', () => {
  it('always asks for confirmDelete=always', () => {
    expect(needsDeleteConfirm(baseConv(), 'always')).toBe(true);
  });
  it('confirmDelete=nonempty skips only empty latest versions', () => {
    const filled = baseConv({ latestVer: 2, versions: [{ ver: 2, ts: 't', type: 'revise', actor: null, chars: 10, subject: 's', deleted: false }] });
    const empty = baseConv({ latestVer: 1, versions: [{ ver: 1, ts: 't', type: 'create', actor: null, chars: 0, subject: '', deleted: false }] });
    expect(needsDeleteConfirm(filled, 'nonempty')).toBe(true);
    expect(needsDeleteConfirm(empty, 'nonempty')).toBe(false);
  });
});

describe('ACL option helpers', () => {
  it('grantCandidates offers HUMAN + active agents (no retired, deduped)', () => {
    expect(
      grantCandidates([
        { code: 'HUMAN', status: 'active' },
        { code: 'studio-dev', status: 'active' },
        { code: 'old-dev', status: 'retired' },
        { code: 'studio-dev', status: 'active' },
        { code: 'workbuddy', status: 'idle' },
      ]),
    ).toEqual(['HUMAN', 'studio-dev', 'workbuddy']);
    expect(grantCandidates(undefined)).toEqual(['HUMAN']);
  });

  it('revocableTargets unions revise+delete ACL entries except HUMAN', () => {
    const conv = baseConv({
      acl: {
        owner: 'main',
        manager: null,
        revise: ['HUMAN', 'studio-dev', 'workbuddy', 'main'],
        delete: ['HUMAN', 'studio-dev', 'studio-review'],
      },
    });
    expect(revocableTargets(conv)).toEqual(['studio-dev', 'workbuddy', 'main', 'studio-review']);
  });
});

/* ------------------------------------------------------------------ */
/* Details → Edit handoff                                               */
/* ------------------------------------------------------------------ */

describe('requestEditMode / consumeRequestedEditMode', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('persists the requested mode and consumes it once', () => {
    requestEditMode('c-1', 'revise');
    expect(consumeRequestedEditMode('c-1')).toBe('revise');
    expect(consumeRequestedEditMode('c-1')).toBeNull();
    requestEditMode('c-2', 'reply');
    expect(consumeRequestedEditMode('c-2')).toBe('reply');
  });

  it('ignores unknown values, other convs and empty ids', () => {
    sessionStorage.setItem('bridge.edit.prefer.c-9', 'sideways');
    expect(consumeRequestedEditMode('c-9')).toBeNull();
    expect(sessionStorage.getItem('bridge.edit.prefer.c-9')).toBeNull();
    requestEditMode('c-3', 'revise');
    expect(consumeRequestedEditMode('c-4')).toBeNull();
    expect(consumeRequestedEditMode('c-3')).toBe('revise');
    requestEditMode('', 'revise');
    expect(sessionStorage.length).toBe(0);
    expect(consumeRequestedEditMode('')).toBeNull();
  });
});
