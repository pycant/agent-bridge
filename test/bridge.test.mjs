import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = path.resolve(import.meta.dirname, '..', 'bin', 'bridge.mjs');

function cli(dir, args, { json = true } = {}) {
  const argv = [BIN, ...args];
  if (dir !== null) argv.push('--dir', dir);
  if (json) argv.push('--json');
  const r = spawnSync(process.execPath, argv, { encoding: 'utf8' });
  let data = null;
  if (json) {
    try { data = JSON.parse(r.stdout); } catch { data = null; }
  }
  return { code: r.status, out: r.stdout, err: r.stderr, data };
}

function fresh() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const r = cli(d, ['init']);
  assert.equal(r.code, 0, r.out + r.err);
  return d;
}

function reg(dir, code, extra = []) {
  const args = ['register', '--code', code];
  if (!extra.includes('--platform') && !extra.includes('--runtime')) args.push('--platform', 'workbuddy');
  args.push(...extra);
  const r = cli(dir, args);
  assert.equal(r.code, 0, r.out + r.err);
  return r.data;
}

function basic() {
  const d = fresh();
  for (const c of ['main', 'dev', 'rev']) reg(d, c);
  return d;
}

function mkCreate(dir, { as = 'main', to = 'dev', toDesc, kind = 'task', subject = 'hello world', body = '结论：ok\n细节：some body', project = 'studio', branch = 'ep/x', task = 't1', replyTo, priority } = {}) {
  const args = ['create', '--as', as, '--kind', kind, '--project', project, '--branch', branch, '--task', task, '--subject', subject, '--body', body];
  if (to) args.push('--to', Array.isArray(to) ? to.join(',') : to);
  if (toDesc) args.push('--to-desc', toDesc);
  if (replyTo) args.push('--reply-to', replyTo);
  if (priority) args.push('--priority', priority);
  return cli(dir, args);
}

function mk(dir, opts = {}) {
  const r = mkCreate(dir, opts);
  assert.equal(r.code, 0, r.out + r.err);
  return r.data;
}

function lines(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
}

// --- 1. init & files --------------------------------------------------------

test('init creates four data files and is idempotent', () => {
  const d = fresh();
  for (const f of ['agents.json', 'mail.jsonl', 'reads.jsonl', 'perms.jsonl']) {
    assert.ok(fs.existsSync(path.join(d, f)), f);
  }
  const again = cli(d, ['init']);
  assert.equal(again.code, 0);
  assert.equal(again.data.dir, d);
});

// --- 2. register ------------------------------------------------------------

test('register: validation, duplicate, resume, reserved, retired', () => {
  const d = fresh();
  reg(d, 'main');
  assert.equal(cli(d, ['register', '--code', 'A']).code, 1);
  assert.equal(cli(d, ['register', '--code', 'human']).code, 1);
  const dup = cli(d, ['register', '--code', 'main']);
  assert.equal(dup.code, 1);
  assert.equal(dup.data.error.code, 'E_DUPLICATE_NAME');
  const res = cli(d, ['register', '--code', 'MAIN', '--resume', '--role', 'lead']);
  assert.equal(res.code, 0);
  assert.equal(res.data.role, 'lead');
  reg(d, 'dev');
  const ret = cli(d, ['retire', '--code', 'main', '--as', 'dev']);
  assert.equal(ret.code, 6);
  assert.equal(ret.data.error.code, 'E_FORBIDDEN');
  assert.equal(cli(d, ['retire', '--code', 'main', '--as', 'main']).code, 0);
  const again = cli(d, ['register', '--code', 'main', '--resume']);
  assert.equal(again.code, 1);
  assert.equal(again.data.error.details[0].code, 'retired');
});

test('register: manager must exist, not self, no cycle', () => {
  const d = fresh();
  reg(d, 'a1');
  reg(d, 'b1');
  assert.equal(cli(d, ['register', '--code', 'c1', '--manager', 'nope']).code, 1);
  assert.equal(cli(d, ['register', '--code', 'a1', '--resume', '--manager', 'a1']).code, 1);
  reg(d, 'b1', ['--resume', '--manager', 'a1']);
  const cyc = cli(d, ['register', '--code', 'a1', '--resume', '--manager', 'b1']);
  assert.equal(cyc.code, 1);
  assert.equal(cyc.data.error.details[0].code, 'cycle');
});

test('register: platform is required, validated, kept on resume; --runtime works as alias; legacy runtime backfills', () => {
  const d = fresh();
  // missing platform
  const miss = cli(d, ['register', '--code', 'p1']);
  assert.equal(miss.code, 1);
  assert.equal(miss.data.error.code, 'E_VALIDATION');
  assert.equal(miss.data.error.details[0].field, 'platform');
  assert.equal(miss.data.error.details[0].code, 'required');
  // invalid platform
  const bad = cli(d, ['register', '--code', 'p1', '--platform', 'Bad Platform!']);
  assert.equal(bad.code, 1);
  assert.equal(bad.data.error.details[0].code, 'invalid');
  // known platform (normalized to lowercase)
  const ok = cli(d, ['register', '--code', 'p1', '--platform', 'Claude-Code', '--role', 'builder']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(ok.data.platform, 'claude-code');
  assert.equal(ok.data.runtime, '');
  // custom platform allowed; --runtime is a compatibility alias for --platform
  const custom = cli(d, ['register', '--code', 'p2', '--runtime', 'my-ide']);
  assert.equal(custom.code, 0, custom.out + custom.err);
  assert.equal(custom.data.platform, 'my-ide');
  assert.equal(custom.data.runtime, 'my-ide');
  // resume keeps the stored platform when neither flag is given
  const res = cli(d, ['register', '--code', 'p1', '--resume', '--role', 'reviewer']);
  assert.equal(res.code, 0);
  assert.equal(res.data.platform, 'claude-code');
  assert.equal(res.data.role, 'reviewer');
  // resume can change the platform
  const moved = cli(d, ['register', '--code', 'p1', '--resume', '--platform', 'codex']);
  assert.equal(moved.code, 0);
  assert.equal(moved.data.platform, 'codex');

  // status exposes platform
  const st = cli(d, ['status']);
  const row = st.data.find((r) => r.code === 'p1');
  assert.equal(row.platform, 'codex');
  const table = cli(d, ['status'], { json: false });
  assert.match(table.out, /PLATFORM/);

  // legacy data (runtime only, no platform) is backfilled on read
  const legacy = fresh();
  fs.writeFileSync(path.join(legacy, 'agents.json'), JSON.stringify({ agents: [{ code: 'old', name: 'Old', runtime: 'codex', role: 'builder', registeredAt: '2026-01-01T00:00:00.000Z', lastSeenAt: '2026-01-01T00:00:00.000Z', status: 'active' }] }));
  const stLegacy = cli(legacy, ['status']);
  assert.equal(stLegacy.data.find((r) => r.code === 'old').platform, 'codex');
  // legacy agent can resume without --platform
  const rLegacy = cli(legacy, ['register', '--code', 'old', '--resume']);
  assert.equal(rLegacy.code, 0, rLegacy.out + rLegacy.err);
  assert.equal(rLegacy.data.platform, 'codex');
});

// --- 3. create validation ---------------------------------------------------

test('create validation: required fields, title limit, toDesc, unknown to, secrets', () => {
  const d = basic();
  const miss = cli(d, ['create', '--as', 'main', '--to', 'dev', '--kind', 'task', '--subject', 'x', '--body', '结论：x']);
  assert.equal(miss.code, 1);
  assert.equal(miss.data.error.code, 'E_VALIDATION');
  const fields = miss.data.error.details.map((e) => e.field);
  assert.ok(fields.includes('project') && fields.includes('branch') && fields.includes('task'));

  const long = mkCreate(d, { subject: 'a'.repeat(31) });
  assert.equal(long.code, 1);
  assert.equal(long.data.error.details[0].code, 'too_long');

  const badTo = mkCreate(d, { to: 'ghost' });
  assert.equal(badTo.code, 1);
  assert.equal(badTo.data.error.details[0].field, 'to');

  const desc = mkCreate(d, { to: null, toDesc: '负责渲染的那个人' });
  assert.equal(desc.code, 0, desc.out + desc.err);
  assert.equal(desc.data.toDesc, '负责渲染的那个人');
  assert.deepEqual(desc.data.to, []);

  const secret = mkCreate(d, { body: '结论：ok\npassword=supersecret123' });
  assert.equal(secret.code, 1);
  assert.ok(secret.data.error.details.some((e) => e.code === 'secret_suspected'));
});

// --- 4. digest --------------------------------------------------------------

test('digest: default pool, brief line, sorting and limit', () => {
  const d = basic();
  const c1 = mk(d, { as: 'main', to: 'dev', subject: 'match me', project: 'studio', branch: 'ep/a', task: 't1' });
  mk(d, { as: 'dev', to: 'main', subject: 'reply from dev', project: 'studio', branch: 'ep/a', task: 't1' });

  const r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/a', '--task', 't1']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.data.items[0].subject, 'match me'); // addressed-unread first
  assert.equal(r.data.items[1].subject, 'reply from dev'); // sent by dev
  assert.equal(r.data.totalUnread, 1);

  const limit = cli(d, ['digest', '--agent', 'dev', '--limit', '1']);
  assert.equal(limit.data.items.length, 1);
  assert.equal(limit.data.shown, 1);

  const text = cli(d, ['digest', '--agent', 'dev'], { json: false });
  assert.equal(text.code, 0);
  assert.match(text.out, /\[unread\] [0-9a-f]{4} · \d\d-\d\d \d\d:\d\d · studio\/ep\/a · t1 · main→dev · task · match me · v1/);
});

test('digest: sent items visible, unrouted via --unrouted, ALL broadcast', () => {
  const d = basic();
  mk(d, { as: 'main', to: 'dev', subject: 'from main' });
  const rut = mk(d, { as: 'main', to: null, toDesc: 'unknown helper', subject: 'unrouted one' });
  const all = mk(d, { as: 'main', to: 'ALL', subject: 'to everyone' });

  const dmain = cli(d, ['digest', '--agent', 'main']);
  assert.ok(dmain.data.items.some((b) => b.subject === 'from main'));
  assert.equal(dmain.data.items.find((b) => b.subject === 'from main').unread, false);

  const rev = cli(d, ['digest', '--agent', 'rev']);
  assert.ok(rev.data.items.some((b) => b.conv === all.conv));
  assert.equal(rev.data.items.find((b) => b.conv === all.conv).unread, true);
  assert.ok(!rev.data.items.some((b) => b.conv === rut.conv));

  const un = cli(d, ['digest', '--agent', 'rev', '--unrouted']);
  assert.equal(un.data.items.length, 1);
  assert.equal(un.data.items[0].conv, rut.conv);
});

// --- 5. replyTo & revise ----------------------------------------------------

test('reply is a new conversation with replyTo; revise makes v2 keeping old version', () => {
  const d = basic();
  const c1 = mk(d, { as: 'main', to: 'dev', subject: 'question?', kind: 'question' });
  const c2 = mk(d, { as: 'dev', to: 'main', subject: 'answer!', kind: 'report', replyTo: c1.conv });
  assert.equal(c2.replyTo, c1.conv);
  assert.equal(c2.ver, 1);

  const v2 = cli(d, ['revise', '--conv', c1.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：新的\nu细节', '--reason', 'typo']);
  assert.equal(v2.code, 0, v2.out + v2.err);
  assert.equal(v2.data.ver, 2);
  assert.equal(v2.data.replyTo, c2.replyTo === c1.conv ? null : null); // create had no replyTo
  assert.equal(v2.data.actor.name, 'main');

  const s2 = cli(d, ['show', c1.conv]);
  assert.equal(s2.data.ver, 2);
  assert.match(s2.data.text, /新的/);
  const s1 = cli(d, ['show', c1.conv, '--ver', '1']);
  assert.equal(s1.data.ver, 1);
  assert.match(s1.data.text, /ok/);
  assert.equal(c1.replyTo, null);
});

test('revise conflict: stale base-ver rejected with E_CONFLICT exit 3 and no append', () => {
  const d = basic();
  const c = mk(d, { as: 'main', to: 'dev' });
  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：v2']).code, 0);
  const before = lines(path.join(d, 'mail.jsonl')).length;
  const stale = cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：stale']);
  assert.equal(stale.code, 3);
  assert.equal(stale.data.error.code, 'E_CONFLICT');
  assert.equal(stale.data.error.details.currentVer, 2);
  assert.equal(stale.data.error.details.currentActor, 'main');
  assert.equal(lines(path.join(d, 'mail.jsonl')).length, before);
});

// --- 6. permissions: grant / request-perm / revoke --------------------------

test('non-owner cannot revise; request-perm sends question; grant allows; revoke denies', () => {
  const d = basic();
  const c = mk(d, { as: 'dev', to: 'main', subject: 'dev owns this' });

  const forb = cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'rev', '--body', '结论：hack']);
  assert.equal(forb.code, 6);
  assert.equal(forb.data.error.code, 'E_FORBIDDEN');
  assert.equal(forb.data.error.details.owner, 'dev');

  const req = cli(d, ['request-perm', '--conv', c.conv, '--scope', 'revise', '--as', 'rev', '--note', '校对错别字']);
  assert.equal(req.code, 0, req.out + req.err);
  assert.equal(req.data.scope, 'revise');
  assert.ok(req.data.to.includes('dev') && req.data.to.includes('HUMAN'));
  assert.equal(req.data.message.kind, 'question');
  assert.equal(req.data.message.replyTo, c.conv);
  assert.deepEqual(req.data.message.perm, { conv: c.conv, scope: 'revise' });

  const dRev = cli(d, ['digest', '--agent', 'dev']);
  assert.ok(dRev.data.items.some((b) => b.conv === req.data.request));
  const dHuman = cli(d, ['digest', '--agent', 'HUMAN']);
  assert.ok(dHuman.data.items.some((b) => b.conv === req.data.request));

  assert.equal(cli(d, ['grant', '--conv', c.conv, '--to', 'rev', '--scope', 'revise', '--as', 'rev']).code, 6);
  const g = cli(d, ['grant', '--conv', c.conv, '--to', 'rev', '--scope', 'revise', '--as', 'dev']);
  assert.equal(g.code, 0, g.out + g.err);
  assert.ok(g.data.acl.revise.includes('rev'));

  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'rev', '--body', '结论：fixed']).code, 0);
  const rv = cli(d, ['revoke', '--conv', c.conv, '--to', 'rev', '--scope', 'revise', '--as', 'dev']);
  assert.equal(rv.code, 0);
  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '2', '--as', 'rev', '--body', '结论：again']).code, 6);
});

test('grant with --for 0m expires immediately; delete requires ownership or grant', () => {
  const d = basic();
  const c = mk(d, { as: 'dev', to: 'main' });
  const g = cli(d, ['grant', '--conv', c.conv, '--to', 'rev', '--scope', 'revise', '--for', '0m', '--as', 'dev']);
  assert.equal(g.code, 0);
  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'rev', '--body', '结论：x']).code, 6);
  assert.equal(cli(d, ['delete', '--conv', c.conv, '--base-ver', '1', '--as', 'rev']).code, 6);
  assert.equal(cli(d, ['grant', '--conv', c.conv, '--to', 'rev', '--scope', 'delete', '--as', 'dev']).code, 0);
  const del = cli(d, ['delete', '--conv', c.conv, '--base-ver', '1', '--as', 'rev']);
  assert.equal(del.code, 0, del.out + del.err);
});

// --- 7. delete / restore ----------------------------------------------------

test('delete tombstone, hidden by default, visible with --deleted, restore brings content back', () => {
  const d = basic();
  const c = mk(d, { as: 'main', to: 'dev', subject: 'original title', body: '结论：原正文' });
  assert.equal(cli(d, ['delete', '--conv', c.conv, '--base-ver', '1', '--as', 'dev']).code, 6);
  const del = cli(d, ['delete', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--reason', '过期了']);
  assert.equal(del.code, 0, del.out + del.err);
  assert.equal(del.data.type, 'delete');
  assert.equal(del.data.ver, 2);
  assert.equal(del.data.reason, '过期了');

  assert.equal(cli(d, ['digest', '--agent', 'dev']).data.items.length, 0);
  const withDel = cli(d, ['digest', '--agent', 'dev', '--deleted']);
  assert.equal(withDel.data.items.length, 1);
  assert.equal(withDel.data.items[0].deleted, true);

  const showDel = cli(d, ['show', c.conv]);
  assert.equal(showDel.data.total > 0, true);
  assert.match(showDel.data.text, /deleted/);
  const showOld = cli(d, ['show', c.conv, '--ver', '1']);
  assert.match(showOld.data.text, /原正文/);

  const revDel = cli(d, ['revise', '--conv', c.conv, '--base-ver', '2', '--as', 'main', '--body', '结论：nope']);
  assert.equal(revDel.code, 1);

  const res = cli(d, ['restore', '--conv', c.conv, '--base-ver', '2', '--as', 'main']);
  assert.equal(res.code, 0, res.out + res.err);
  assert.equal(res.data.ver, 3);
  assert.equal(res.data.type, 'restore');
  const showRes = cli(d, ['show', c.conv]);
  assert.match(showRes.data.text, /原正文/);
  assert.equal(cli(d, ['digest', '--agent', 'dev']).data.items.length, 1);
});

// --- 8. ack -----------------------------------------------------------------

test('ack records (conv, ver, agent); new version becomes unread again', () => {
  const d = basic();
  const c = mk(d, { as: 'main', to: 'dev' });
  const a1 = cli(d, ['ack', '--agent', 'dev', '--conv', c.conv]);
  assert.equal(a1.code, 0, a1.out + a1.err);
  assert.deepEqual(a1.data.acked, [{ conv: c.conv, ver: 1 }]);
  assert.equal(cli(d, ['digest', '--agent', 'dev']).data.items.length, 0);

  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：v2']).code, 0);
  const dg = cli(d, ['digest', '--agent', 'dev']);
  assert.equal(dg.data.items.length, 1);
  assert.equal(dg.data.items[0].unread, true);
  assert.equal(dg.data.items[0].version, 2);

  const all = cli(d, ['ack', '--agent', 'dev', '--all']);
  assert.equal(all.code, 0);
  assert.deepEqual(all.data.acked, [{ conv: c.conv, ver: 2 }]);
  assert.equal(cli(d, ['digest', '--agent', 'dev']).data.items.length, 0);
  const rd = lines(path.join(d, 'reads.jsonl')).map((l) => JSON.parse(l));
  assert.equal(rd[0].conv, c.conv);
  assert.equal(rd[0].agent, 'dev');
  assert.equal(rd[0].ver, 1);
});

// --- 9. show windows --------------------------------------------------------

test('show windows: 0-300, next 280-600, range, full, codepoints', () => {
  const d = basic();
  const body = 'A'.repeat(1000);
  const c = mk(d, { as: 'main', to: 'dev', subject: 'long one', body });
  const r0 = cli(d, ['show', c.conv]);
  assert.equal(r0.data.total, 1000);
  assert.equal(r0.data.start, 0);
  assert.equal(r0.data.end, 300);
  assert.equal(r0.data.text.length, 300);
  assert.equal(r0.data.remaining, 700);

  const r1 = cli(d, ['show', c.conv, '--next']);
  assert.equal(r1.data.start, 280);
  assert.equal(r1.data.end, 600);
  assert.equal(r1.data.overlap, 20);
  assert.equal(r1.data.text.length, 320);
  assert.equal(r1.data.remaining, 400);

  const rr = cli(d, ['show', c.conv, '--range', '600-900']);
  assert.equal(rr.data.start, 580);
  assert.equal(rr.data.end, 900);
  assert.equal(rr.data.text.length, 320);

  const rf = cli(d, ['show', c.conv, '--full']);
  assert.equal(rf.data.text.length, 1000);
  assert.equal(rf.data.remaining, 0);

  const text = cli(d, ['show', c.conv], { json: false });
  assert.match(text.out, /-- next 700 chars: bridge show c-\S+ --range 300-600 \(or --next\)/);

  const shortId = c.conv.slice(-4);
  const viaShort = cli(d, ['show', shortId]);
  assert.equal(viaShort.data.conv, c.conv);

  // emoji: codepoints not UTF-16 units
  const emoji = Array.from({ length: 400 }, () => '😀').join('');
  const ce = mk(d, { as: 'main', to: 'dev', subject: 'emoji one', body: emoji });
  const re = cli(d, ['show', ce.conv]);
  assert.equal(re.data.total, 400);
  assert.equal(Array.from(re.data.text).length, 300);
  const ref = cli(d, ['show', ce.conv, '--full']);
  assert.equal(Array.from(ref.data.text).length, 400);
});

// --- 10. search -------------------------------------------------------------

test('search: any registered agent searches all; relevance then time; snippet only; filters', () => {
  const d = basic();
  const c1 = mk(d, { as: 'main', to: 'dev', subject: 'Alpha README', body: '关于 alpha 的细节' });
  const c2 = mk(d, { as: 'main', to: 'dev', subject: 'Beta', body: 'beta mentions Alpha here' });

  const noArgs = cli(d, ['search', '--as', 'rev']);
  assert.equal(noArgs.code, 1);
  assert.equal(noArgs.data.error.code, 'E_USAGE');

  const r = cli(d, ['search', '--as', 'rev', '--text', 'alpha']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.data.total, 2);
  assert.equal(r.data.items[0].conv, c1.conv); // subject hit ranks higher
  assert.equal(r.data.items[0].body, undefined);
  assert.match(r.data.items[0].snippet, /【alpha】/);
  assert.ok(r.data.items[0].snippet.length <= 64);

  const paged = cli(d, ['search', '--as', 'rev', '--text', 'alpha', '--limit', '1', '--offset', '1']);
  assert.equal(paged.data.items.length, 1);
  assert.equal(paged.data.items[0].conv, c2.conv);

  const byBranch = cli(d, ['search', '--as', 'rev', '--branch', 'ep/x']);
  assert.equal(byBranch.data.total, 2);

  assert.equal(cli(d, ['delete', '--conv', c1.conv, '--base-ver', '1', '--as', 'main']).code, 0);
  const open = cli(d, ['search', '--as', 'rev', '--text', 'alpha']);
  assert.equal(open.data.total, 1);
  assert.equal(open.data.items[0].conv, c2.conv);
  const del = cli(d, ['search', '--as', 'rev', '--text', 'alpha', '--status', 'deleted']);
  assert.equal(del.data.total, 1);
  assert.equal(del.data.items[0].conv, c1.conv);
  const all = cli(d, ['search', '--as', 'rev', '--text', 'alpha', '--status', 'all']);
  assert.equal(all.data.total, 2);

  const since = cli(d, ['search', '--as', 'rev', '--text', 'alpha', '--since', '1h']);
  assert.equal(since.data.total, 1);

  const text = cli(d, ['search', '--as', 'rev', '--text', 'alpha'], { json: false });
  assert.match(text.out, /hits 1, shown 1 \(offset 0\)/);
});

// --- 11. manager ------------------------------------------------------------

test('manager: direct manager may revise only; no recursion; no delete/grant; retired manager loses power', () => {
  const d = fresh();
  reg(d, 'main');
  reg(d, 'sub', ['--manager', 'main']);
  reg(d, 'sub2', ['--manager', 'sub']);

  const c1 = mk(d, { as: 'sub', to: 'main', subject: 'sub owns' });
  const c2 = mk(d, { as: 'sub2', to: 'sub', subject: 'sub2 owns' });

  const ok = cli(d, ['revise', '--conv', c1.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：manager fixed']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(ok.data.actor.name, 'main');
  assert.equal(ok.data.owner, 'sub');

  // main is not the direct manager of sub2
  assert.equal(cli(d, ['revise', '--conv', c2.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：no']).code, 6);
  // sub is direct manager of sub2
  assert.equal(cli(d, ['revise', '--conv', c2.conv, '--base-ver', '1', '--as', 'sub', '--body', '结论：yes']).code, 0);
  // manager cannot delete or grant
  assert.equal(cli(d, ['delete', '--conv', c1.conv, '--base-ver', '2', '--as', 'main']).code, 6);
  assert.equal(cli(d, ['grant', '--conv', c1.conv, '--to', 'rev', '--scope', 'revise', '--as', 'main']).code, 6);

  // retire main -> loses power
  assert.equal(cli(d, ['retire', '--code', 'main', '--as', 'HUMAN']).code, 0);
  assert.equal(cli(d, ['revise', '--conv', c1.conv, '--base-ver', '2', '--as', 'main', '--body', '结论：later']).code, 6);
});

// --- 12. spec progressive disclosure ---------------------------------------

test('spec: first validation failure gives short error; second consecutive gives full spec; success resets', () => {
  const d = basic();
  const bad = { subject: 'a'.repeat(31) };
  const f1 = mkCreate(d, bad);
  assert.equal(f1.code, 1);
  assert.equal(f1.data.error.specFailCount, 1);
  assert.equal(f1.data.error.spec, undefined);

  const f2 = mkCreate(d, bad);
  assert.equal(f2.code, 1);
  assert.equal(f2.data.error.specFailCount, 2);
  assert.match(f2.data.error.spec, /WRITE SPEC \(full\)/);

  const ok = mkCreate(d);
  assert.equal(ok.code, 0, ok.out + ok.err);

  const f3 = mkCreate(d, bad);
  assert.equal(f3.code, 1);
  assert.equal(f3.data.error.specFailCount, 1);
  assert.equal(f3.data.error.spec, undefined);

  const spec = cli(d, ['spec']);
  assert.equal(spec.code, 0);
  assert.match(spec.data.text, /WRITE SPEC \(short\)/);
  const full = cli(d, ['spec', '--full']);
  assert.match(full.data.text, /WRITE SPEC \(full\)/);
});

// --- 13. export / log / decisions / heartbeat / status ----------------------

test('snapshot is HUMAN-only with owner/acl/versions; log HUMAN-only', () => {
  const d = basic();
  const c = mk(d, { as: 'main', to: 'dev', subject: 'owned by main' });
  cli(d, ['register', '--code', 'reviewer', '--platform', 'workbuddy']);
  cli(d, ['grant', '--conv', c.conv, '--to', 'reviewer', '--scope', 'revise', '--as', 'main']);

  assert.equal(cli(d, ['export', '--as', 'dev']).code, 6);
  assert.equal(cli(d, ['export', '--as', 'dev']).data.error.code, 'E_FORBIDDEN');
  assert.equal(cli(d, ['log', '--as', 'dev']).code, 6);

  const s = cli(d, ['export', '--as', 'HUMAN']);
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal(s.data.schemaVersion, 1);
  const item = s.data.conversations.find((x) => x.conv === c.conv);
  assert.equal(item.owner, 'main');
  assert.ok(item.acl.revise.includes('HUMAN'));
  assert.ok(item.acl.revise.includes('main'));
  assert.ok(item.acl.revise.includes('reviewer'));
  assert.ok(!item.acl.delete.includes('reviewer'));
  assert.deepEqual(item.versions.map((v) => v.ver), [1]);
  assert.equal(item.versions[0].chars, 18);

  const log = cli(d, ['log', '--as', 'HUMAN']);
  assert.equal(log.code, 0);
  assert.ok(log.data.length >= 1);
  assert.equal(log.data[0].type, 'create');
});

test('decisions: decision_request to HUMAN, ack by HUMAN closes; heartbeat rejects unknown', () => {
  const d = basic();
  const c = mk(d, { as: 'dev', to: 'HUMAN', kind: 'decision_request', subject: '要不要 4K' });
  const d0 = cli(d, ['decisions']);
  assert.equal(d0.code, 0, d0.out + d0.err);
  assert.equal(d0.data.length, 1);
  assert.equal(d0.data[0].acked, false);

  assert.equal(cli(d, ['ack', '--agent', 'HUMAN', '--conv', c.conv]).code, 0);
  assert.equal(cli(d, ['decisions']).data.length, 0);
  const all = cli(d, ['decisions', '--all']);
  assert.equal(all.data.length, 1);
  assert.equal(all.data[0].acked, true);

  assert.equal(cli(d, ['heartbeat', '--agent', 'ghost', '--status', 'idle']).code, 1);
  const hb = cli(d, ['heartbeat', '--agent', 'dev', '--status', 'blocked', '--note', '等授权']);
  assert.equal(hb.code, 0);
  assert.equal(hb.data.status, 'blocked');
  const st = cli(d, ['status']);
  assert.equal(st.code, 0);
  assert.ok(st.data.some((r) => r.code === 'dev' && r.status === 'blocked' && r.unread === 0));
});

// --- 14. errors / exit codes / robustness ----------------------------------

test('exit codes: unknown command 1, missing dir 2, reserved gui 5, serve validates --port; corrupt JSONL skipped', () => {
  const d = basic();
  assert.equal(cli(d, ['nonsense']).code, 1);
  assert.equal(cli(d, ['digest', '--agent', 'dev']).code, 0);

  const missing = path.join(os.tmpdir(), `bridge-missing-${Date.now()}`);
  const nodir = cli(missing, ['digest', '--agent', 'dev']);
  assert.equal(nodir.code, 2);
  assert.equal(nodir.data.error.code, 'E_DIR');

  // serve is implemented (bin/serve.mjs, tested in test/serve.test.mjs); bad --port fails fast without binding.
  const badServe = cli(d, ['serve', '--port', 'nope']);
  assert.equal(badServe.code, 1);
  assert.equal(badServe.data.error.code, 'E_USAGE');
  assert.equal(cli(d, ['gui']).code, 5);
  assert.equal(cli(d, ['gui']).data.error.code, 'E_NOT_IMPLEMENTED');

  fs.appendFileSync(path.join(d, 'mail.jsonl'), 'this is not json\n', 'utf8');
  const still = cli(d, ['digest', '--agent', 'dev', '--all']);
  assert.equal(still.code, 0, still.out + still.err);
});

// --- 15. MCP ----------------------------------------------------------------

test('MCP: initialize, tools/list has 19 tools, create+digest+spec round-trip', () => {
  const d = fresh();
  reg(d, 'main');
  reg(d, 'dev');
  const input = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'bridge_create', arguments: { from: 'main', to: ['dev'], kind: 'task', subject: 'mcp hi', body: '结论：hi', project: 'studio', branch: 'ep/x', task: 't1' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'bridge_digest', arguments: { agent: 'dev' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'bridge_spec', arguments: { full: false } } }),
    ''
  ].join('\n');
  const r = spawnSync(process.execPath, [BIN, 'mcp', '--dir', d], { input, encoding: 'utf8' });
  const replies = r.stdout.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  assert.equal(replies[0].result.serverInfo.name, 'agent-bridge');
  const tools = replies[1].result.tools.map((t) => t.name);
  assert.equal(tools.length, 19);
  assert.ok(tools.includes('bridge_search') && tools.includes('bridge_grant') && tools.includes('bridge_show'));
  for (const t of ['bridge_register', 'bridge_retire', 'bridge_delete', 'bridge_restore', 'bridge_heartbeat', 'bridge_diff', 'bridge_decisions', 'bridge_spec']) {
    assert.ok(tools.includes(t), `missing ${t}`);
  }
  assert.equal(replies[2].result.isError, false);
  const created = JSON.parse(replies[2].result.content[0].text);
  assert.equal(created.ver, 2 - 1);
  assert.ok(created.conv && !('body' in created), 'MCP create 回执应为瘦身摘要、不回显 body');
  assert.ok(!replies[2].result.content[0].text.includes('\n'), 'MCP tools/call JSON 应为紧凑单行以省 token');
  const digest = JSON.parse(replies[3].result.content[0].text);
  assert.equal(digest.items.length, 1);
  assert.equal(digest.items[0].subject, 'mcp hi');
  const spec = JSON.parse(replies[4].result.content[0].text);
  assert.match(spec.text, /WRITE SPEC \(short\)/);
});

// --- 16. HUMAN actor --------------------------------------------------------

test('HUMAN-created conversation has owner HUMAN and no manager powers', () => {
  const d = basic();
  const c = mk(d, { as: 'HUMAN', to: 'dev', subject: 'from human', body: '结论：请处理' });
  assert.equal(c.owner, 'HUMAN');
  assert.equal(c.actor.kind, 'human');
  const dg = cli(d, ['digest', '--agent', 'dev']);
  assert.equal(dg.data.items.length, 1);
  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：no']).code, 6);
  assert.equal(cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'HUMAN', '--body', '结论：human edit']).code, 0);
  const s = cli(d, ['export', '--as', 'HUMAN']);
  const item = s.data.conversations.find((x) => x.conv === c.conv);
  assert.deepEqual(item.acl.revise, ['HUMAN']);
});

// --- 17. diff ---------------------------------------------------------------

test('diff shows field changes and body line diff', () => {
  const d = basic();
  const c = mk(d, { as: 'main', to: 'dev', subject: 'v1 title', body: 'line one\nline two' });
  cli(d, ['revise', '--conv', c.conv, '--base-ver', '1', '--as', 'main', '--subject', 'v2 title', '--body', 'line one\nline TWO\nline three']);
  const r = cli(d, ['diff', c.conv, '1', '2']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(r.data.changes.map((x) => x.field), ['subject']);
  assert.equal(r.data.bodyChanged, true);
  const ops = r.data.bodyDiff.map((l) => l.op).join('');
  assert.ok(ops.includes('-') && ops.includes('+'));
  const text = cli(d, ['diff', c.conv, '1', '2'], { json: false });
  assert.match(text.out, /diff c-\S+ v1 -> v2/);
  assert.match(text.out, /~ subject/);
});

// --- 18. candidate area for context-addressed (toDesc) conversations --------

test('digest candidates: toDesc messages matching context show as [candidate], not unread; ack dismisses; no context => none', () => {
  const d = basic();
  const cand = mk(d, { as: 'main', to: null, toDesc: 'the agent on studio/ep/x t1', subject: 'context only', project: 'studio', branch: 'ep/x', task: 't1' });
  const direct = mk(d, { as: 'main', to: 'dev', subject: 'direct one', project: 'studio', branch: 'ep/x', task: 't1' });

  // no context flags: no candidates, only the addressed unread item
  let r = cli(d, ['digest', '--agent', 'dev']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(r.data.items.length, 1);
  assert.equal(r.data.items[0].conv, direct.conv);
  assert.equal(r.data.candidates.length, 0);
  assert.equal(r.data.candidatesTotal, 0);

  // matching context: candidate appears separately, still not unread
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.items.length, 1);
  assert.equal(r.data.totalUnread, 1);
  assert.equal(r.data.candidates.length, 1);
  assert.equal(r.data.candidatesTotal, 1);
  assert.equal(r.data.candidates[0].conv, cand.conv);
  assert.equal(r.data.candidates[0].candidate, true);
  assert.equal(r.data.candidates[0].unread, false);
  assert.ok(!r.data.candidates.some((b) => b.conv === direct.conv));

  const fullScore = r.data.candidates[0].score;
  const text = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1'], { json: false });
  assert.match(text.out, /\[unread\] .* direct one/);
  assert.match(text.out, /\[candidate\] .* context only · v1 · 0\.\d\d PBT/);
  assert.match(text.out, /candidates 1\/1 \(by score; not unread; ack --conv <id> to dismiss; more: --candidates N\)/);
  assert.ok(fullScore > 0.7 && fullScore < 0.76, `full match score ~0.75, got ${fullScore}`);

  // continuous scoring: a project-only partial match still qualifies but with a lower score
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/other']);
  assert.equal(r.data.candidates.length, 1);
  assert.equal(r.data.candidates[0].rank.match.branch, false);
  assert.equal(r.data.candidates[0].rank.match.project, true);
  assert.ok(r.data.candidates[0].score < fullScore);
  assert.ok(Math.abs(r.data.candidates[0].score - 0.35) < 0.02, `project-only score ~0.35, got ${r.data.candidates[0].score}`);
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--task', 't1']);
  assert.equal(r.data.candidates.length, 1);

  // --candidates 0 turns the candidate area off
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--candidates', '0']);
  assert.equal(r.data.candidates.length, 0);

  // ack --all only acks the addressed unread one; candidate stays
  let ack = cli(d, ['ack', '--agent', 'dev', '--all']);
  assert.deepEqual(ack.data.acked, [{ conv: direct.conv, ver: 1 }]);
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.items.length, 0);
  assert.equal(r.data.candidates.length, 1);
  const emptyText = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1'], { json: false });
  assert.match(emptyText.out, /digest empty/);
  assert.match(emptyText.out, /\[candidate\]/);

  // ack the candidate itself -> dismissed from the candidate area
  ack = cli(d, ['ack', '--agent', 'dev', '--conv', cand.conv]);
  assert.equal(ack.code, 0, ack.out + ack.err);
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.candidates.length, 0);

  // a new version makes it a candidate again
  assert.equal(cli(d, ['revise', '--conv', cand.conv, '--base-ver', '1', '--as', 'main', '--body', '结论：v2']).code, 0);
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.candidates.length, 1);
  assert.equal(r.data.candidates[0].version, 2);

  // deleted -> hidden
  assert.equal(cli(d, ['delete', '--conv', cand.conv, '--base-ver', '2', '--as', 'main']).code, 0);
  r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.candidates.length, 0);

  // unrelated agent with its own context sees nothing
  reg(d, 'other');
  r = cli(d, ['digest', '--agent', 'other', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.data.items.length, 0);
  assert.equal(r.data.candidates.length, 0);
});

test('candidate ranking is continuous: 0.60*context + 0.25*mention + 0.15*recency (half-life 72h, floor 0.30)', () => {
  const d = basic();

  // A: full context match, but 30 days old
  const a = mk(d, { as: 'main', to: null, toDesc: 'for whoever handles studio/ep/x t1', subject: 'old full match', project: 'studio', branch: 'ep/x', task: 't1' });
  {
    const mailPath = path.join(d, 'mail.jsonl');
    const oldTs = new Date(Date.now() - 30 * 86400000).toISOString();
    const rewritten = fs.readFileSync(mailPath, 'utf8').split('\n').map((line) => {
      if (!line.trim()) return line;
      const ev = JSON.parse(line);
      if (ev.conv === a.conv) ev.ts = oldTs;
      return JSON.stringify(ev);
    });
    fs.writeFileSync(mailPath, rewritten.join('\n'), 'utf8');
  }

  // B: project + branch match, task differs, fresh, no mention
  const b = mk(d, { as: 'main', to: null, toDesc: 'the owner of x', subject: 'fresh branch match', project: 'studio', branch: 'ep/x', task: 't999' });

  // C: no context match, but toDesc names dev exactly -> qualifies by mention alone (even without context flags)
  const c = mk(d, { as: 'main', to: null, toDesc: 'ask dev please', subject: 'mention only', project: 'thesis', branch: 'main', task: 'zzz' });

  // D: project-only match with full context given, fresh, no mention -> 0.10 + 0.15 < 0.30, below floor
  const dd = mk(d, { as: 'main', to: null, toDesc: 'unknown helper', subject: 'project only', project: 'studio', branch: 'ep/zzz', task: 't888' });

  const r = cli(d, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  assert.equal(r.code, 0, r.out + r.err);
  const order = r.data.candidates.map((x) => x.conv);
  assert.deepEqual(order, [a.conv, b.conv, c.conv]); // old full 0.60 > fresh branch 0.45 > fresh mention 0.40
  assert.ok(!order.includes(dd.conv)); // project-only ~0.25 < floor
  assert.equal(r.data.candidatesTotal, 3);
  const [ca, cb, cc] = r.data.candidates;
  assert.ok(ca.score > cb.score && cb.score > cc.score);
  assert.ok(Math.abs(ca.score - 0.6) < 0.02, `old full ~0.60, got ${ca.score}`);
  assert.ok(Math.abs(cb.score - 0.45) < 0.02, `branch match fresh ~0.45, got ${cb.score}`);
  assert.ok(Math.abs(cc.score - 0.4) < 0.02, `mention only fresh ~0.40, got ${cc.score}`);
  assert.equal(cb.rank.context, 0.5);
  assert.equal(cb.rank.match.project, true);
  assert.equal(cb.rank.match.branch, true);
  assert.equal(cb.rank.match.task, false);
  assert.equal(cb.rank.match.mention, false);
  assert.equal(cc.rank.match.mention, true);
  assert.equal(cc.rank.match.project, false);
  assert.ok(ca.rank.recency < 0.01, `30d recency must be tiny, got ${ca.rank.recency}`);
  assert.ok(cc.rank.recency > 0.99, `fresh recency must be ~1, got ${cc.rank.recency}`);

  // plain digest without context flags: only the exact-mention candidate survives the floor
  const plain = cli(d, ['digest', '--agent', 'dev']);
  assert.deepEqual(plain.data.candidates.map((x) => x.conv), [c.conv]);

  // partial mention: token hit scores 0.6 (not 1.0); with a context match it ranks high
  reg(d, 'render-ops', ['--name', 'Render Ops', '--role', 'builder']);
  const e = mk(d, { as: 'main', to: null, toDesc: 'the ops person for rendering', subject: 'token mention', project: 'studio', branch: 'ep/x', task: 't1' });
  const r2 = cli(d, ['digest', '--agent', 'render-ops', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  const ce = r2.data.candidates.find((x) => x.conv === e.conv);
  assert.ok(ce, 'token mention candidate should qualify');
  assert.ok(Math.abs(ce.rank.mention - 0.6) < 0.001, `token mention should be 0.6, got ${ce.rank.mention}`);
  assert.equal(ce.rank.match.mention, true);
  assert.ok(ce.score > 0.85, `full context (1.0) + token mention should be > 0.85, got ${ce.score}`);

  // exact mention scores 1.0 and outranks a plain full-context match
  const f = mk(d, { as: 'main', to: null, toDesc: 'render ops please check', subject: 'exact mention', project: 'studio', branch: 'ep/x', task: 't1' });
  const r3 = cli(d, ['digest', '--agent', 'render-ops', '--project', 'studio', '--branch', 'ep/x', '--task', 't1']);
  const cf = r3.data.candidates.find((x) => x.conv === f.conv);
  assert.ok(cf);
  assert.equal(cf.rank.mention, 1);
  assert.ok(cf.score > 0.99, `exact mention + full context should be ~1.0, got ${cf.score}`);
  assert.ok(cf.score > ce.score);
});

// --- 19. identity: BRIDGE_AS env, --from == --as, MCP fixed-agent guard ----

test('identity: BRIDGE_AS fills --as; --from must equal --as; MCP fixed agent rejects a different actor', () => {
  const d = fresh();
  reg(d, 'main');
  reg(d, 'dev');

  // BRIDGE_AS env is used when --as is absent
  const args = ['create', '--to', 'dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'env actor', '--body', '结论：env', '--dir', d, '--json'];
  const r1 = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, BRIDGE_AS: 'main' } });
  assert.equal(r1.status, 0, r1.stderr || r1.stdout);
  const ev = JSON.parse(r1.stdout);
  assert.equal(ev.from, 'main');
  assert.equal(ev.actor.name, 'main');

  // --from alone is not enough: --as (or BRIDGE_AS) is required
  const fromOnly = spawnSync(process.execPath, [BIN, 'create', '--from', 'dev', '--to', 'main', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'no as', '--body', '结论：x', '--dir', d, '--json'], { encoding: 'utf8', env: { ...process.env, BRIDGE_AS: '' } });
  assert.equal(fromOnly.status, 1);
  assert.match(fromOnly.stdout, /missing --as/);

  // --as dev --from main is rejected (exit 6); equal is allowed
  const spoof = cli(d, ['create', '--as', 'dev', '--from', 'main', '--to', 'main', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'spoof', '--body', '结论：spoof']);
  assert.equal(spoof.code, 6);
  assert.equal(spoof.data.error.code, 'E_FORBIDDEN');
  assert.equal(spoof.data.error.details.from, 'main');
  assert.equal(spoof.data.error.details.as, 'dev');
  const ok = cli(d, ['create', '--as', 'dev', '--from', 'dev', '--to', 'main', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'self', '--body', '结论：self']);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal(ok.data.from, 'dev');

  // MCP fixed agent: a different actor/from is refused before coreCreate
  const input = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'bridge_create', arguments: { from: 'main', to: ['dev'], kind: 'task', subject: 'mcp spoof', body: '结论：x', project: 'studio', branch: 'ep/x', task: 't1' } } })}\n`;
  const mr = spawnSync(process.execPath, [BIN, 'mcp', '--dir', d, '--agent', 'dev'], { input, encoding: 'utf8' });
  const reply = JSON.parse(mr.stdout.split('\n').find((l) => l.trim()));
  assert.equal(reply.result.isError, true);
  assert.match(reply.result.content[0].text, /must equal fixed --agent/);
});

test('MCP fixed identity guards heartbeat/register/ack/digest/search', () => {
  const d = fresh();
  reg(d, 'main');
  reg(d, 'dev');
  const call = (id, name, args) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args || {} } });
  const input = [
    call(1, 'bridge_heartbeat', { agent: 'main', status: 'blocked', note: 'mcp spoof' }),
    call(2, 'bridge_heartbeat', { status: 'idle', note: 'ok' }),
    call(3, 'bridge_register', { code: 'eve', role: 'x' }),
    call(4, 'bridge_register', { resume: true }),
    call(5, 'bridge_ack', { agent: 'main', all: true }),
    call(6, 'bridge_ack', { all: true }),
    call(7, 'bridge_digest', { agent: 'main' }),
    call(8, 'bridge_search', { as: 'main', text: 'x' }),
    ''
  ].join('\n');
  const r = spawnSync(process.execPath, [BIN, 'mcp', '--dir', d, '--agent', 'dev'], { input, encoding: 'utf8' });
  const replies = r.stdout.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const res = (i) => replies.find((x) => x.id === i).result;
  const txt = (i) => res(i).content[0].text;

  assert.equal(res(1).isError, true);
  assert.match(txt(1), /agent \(main\) must equal fixed --agent \(dev\)/);
  assert.equal(res(2).isError, false);
  assert.equal(JSON.parse(txt(2)).code, 'dev');
  assert.equal(JSON.parse(txt(2)).status, 'idle');

  assert.equal(res(3).isError, true);
  assert.match(txt(3), /code \(eve\) must equal fixed --agent \(dev\)/);
  assert.equal(res(4).isError, false);
  assert.equal(JSON.parse(txt(4)).code, 'dev');

  assert.equal(res(5).isError, true);
  assert.match(txt(5), /agent \(main\) must equal fixed --agent \(dev\)/);
  assert.equal(res(6).isError, false);

  assert.equal(res(7).isError, true);
  assert.match(txt(7), /must equal fixed --agent/);
  assert.equal(res(8).isError, true);
  assert.match(txt(8), /as \(main\) must equal fixed --agent \(dev\)/);

  // the spoofed heartbeat must not have touched main's status
  const st = cli(d, ['status']);
  const mainRow = st.data.find((x) => x.code === 'main');
  assert.equal(mainRow.status, 'active');
  const devRow = st.data.find((x) => x.code === 'dev');
  assert.equal(devRow.status, 'idle');
});

// --- 20. onboarding: short usage, per-command help, next-step hints --------

test('onboarding: short usage with first steps, help <cmd>, help --all, missing --as and digest-empty hints', () => {
  const d = fresh();
  reg(d, 'dev');

  // default help is short: onboarding steps + pointer to --all / per-command
  const h = cli(d, ['help'], { json: false });
  assert.equal(h.code, 0);
  assert.match(h.out, /First time\? register -> digest -> show -> ack/);
  assert.match(h.out, /help --all \| help <command>/);
  assert.ok(h.out.split('\n').length <= 12, `default help should be short, got ${h.out.split('\n').length} lines`);
  assert.ok(!/revise --conv/.test(h.out), 'default help must not dump every command');

  // per-command help (1-3 lines), also via <cmd> --help; aliases resolve
  const hc = cli(d, ['help', 'create'], { json: false });
  assert.equal(hc.code, 0);
  assert.match(hc.out, /New conversation \(v1\)/);
  assert.ok(hc.out.split('\n').length <= 4);
  const hh = cli(d, ['show', '--help'], { json: false });
  assert.equal(hh.code, 0);
  assert.match(hh.out, /Read by window/);
  const alias = cli(d, ['help', 'send'], { json: false });
  assert.match(alias.out, /New conversation \(v1\)/);

  // full list on help --all
  const hall = cli(d, ['help', '--all'], { json: false });
  assert.equal(hall.code, 0);
  assert.match(hall.out, /revise --conv/);
  assert.match(hall.out, /export --as HUMAN/);
  assert.match(hall.out, /exit: 0 ok/);

  // unknown topic -> structured error, exit 1
  const bad = cli(d, ['help', 'nonsense'], { json: false });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /unknown help topic: nonsense/);

  // digest empty now suggests the next step
  const empty = cli(d, ['digest', '--agent', 'dev'], { json: false });
  assert.equal(empty.code, 0);
  assert.match(empty.out, /digest empty \(no unread; write with: bridge create --as dev — see: bridge spec\)/);

  // missing --as carries an onboarding hint (text)
  const noAs = spawnSync(process.execPath, [BIN, 'create', '--to', 'dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'x', '--body', '结论：x', '--dir', d], { encoding: 'utf8', env: { ...process.env, BRIDGE_AS: '' } });
  assert.equal(noAs.status, 1);
  assert.match(noAs.stderr, /missing --as \(or env BRIDGE_AS\)/);
  assert.match(noAs.stderr, /hint: first run: bridge register --code <name>/);
});

test('snapshot readBy includes HUMAN after HUMAN ack (fixes real-server MailView acked badge & Graph unread filter)', () => {
  const d = fresh();
  reg(d, 'dev');
  const created = cli(d, ['create', '--as', 'dev', '--to', 'HUMAN', '--kind', 'report', '--project', 'studio', '--branch', 'main', '--task', 't', '--subject', 'HUMAN未读测试', '--body', '结论：测试 HUMAN 已读字段']);
  assert.equal(created.code, 0);
  const conv = created.data.conv;
  const before = cli(d, ['export', '--as', 'HUMAN']).data.conversations.find((c) => c.conv === conv);
  assert.ok(!(before.readBy || []).includes('HUMAN'), 'ack 前 readBy 不应含 HUMAN');
  const acked = cli(d, ['ack', '--agent', 'HUMAN', '--conv', conv, '--ver', '1']);
  assert.equal(acked.code, 0);
  const after = cli(d, ['export', '--as', 'HUMAN']).data.conversations.find((c) => c.conv === conv);
  assert.ok(after.readBy.includes('HUMAN'), 'ack 后 snapshot.readBy 必须包含 HUMAN');
});

test('session-bound identity guard: BRIDGE_BOUND_AGENT rejects writes as another agent, allows matching identity and reads', () => {
  const d = fresh();
  reg(d, 'dev');
  reg(d, 'main');
  const created = cli(d, ['create', '--as', 'main', '--to', 'dev', '--kind', 'task', '--project', 'studio', '--branch', 'main', '--task', 't', '--subject', '绑定身份测试', '--body', '结论：测试绑定校验']);
  assert.equal(created.code, 0);
  const conv = created.data.conv;
  const boundEnv = { BRIDGE_BOUND_AGENT: 'dev', BRIDGE_BOUND_SESSION: 'sess-bound-test', BRIDGE_AS: '' };

  const badAck = spawnSync(process.execPath, [BIN, 'ack', '--agent', 'main', '--conv', conv, '--dir', d, '--json'], { encoding: 'utf8', env: { ...process.env, ...boundEnv } });
  assert.notEqual(badAck.status, 0, '绑定 dev 的会话不得替 main 消未读');
  assert.match(badAck.stderr + badAck.stdout, /E_FORBIDDEN/);

  const badCreate = spawnSync(process.execPath, [BIN, 'create', '--as', 'HUMAN', '--to', 'main', '--kind', 'info', '--project', 'studio', '--branch', 'main', '--task', 't', '--subject', '冒充', '--body', 'x', '--dir', d, '--json'], { encoding: 'utf8', env: { ...process.env, ...boundEnv } });
  assert.notEqual(badCreate.status, 0);
  assert.match(badCreate.stderr + badCreate.stdout, /E_FORBIDDEN/);

  const okCreate = spawnSync(process.execPath, [BIN, 'create', '--as', 'dev', '--to', 'main', '--kind', 'info', '--project', 'studio', '--branch', 'main', '--task', 't', '--subject', '本人回信', '--body', '结论：本人身份', '--dir', d, '--json'], { encoding: 'utf8', env: { ...process.env, ...boundEnv } });
  assert.equal(okCreate.status, 0, okCreate.stderr);

  const okAck = spawnSync(process.execPath, [BIN, 'ack', '--agent', 'dev', '--conv', conv, '--ver', '1', '--dir', d, '--json'], { encoding: 'utf8', env: { ...process.env, ...boundEnv } });
  assert.equal(okAck.status, 0, okAck.stderr);

  const okRead = spawnSync(process.execPath, [BIN, 'show', conv, '--full', '--dir', d], { encoding: 'utf8', env: { ...process.env, ...boundEnv } });
  assert.equal(okRead.status, 0, '只读命令不受绑定身份限制');
  assert.match(okRead.stdout, /-- (next \d+ chars:|end of text)/);
});

test('digest footer never points to bare `--all` for more rows; suggests a --limit command that actually expands; omits more when all shown', () => {
  const d = fresh();
  reg(d, 'workbuddy');
  for (let i = 0; i < 10; i += 1) {
    const r = cli(d, ['create', '--as', 'HUMAN', '--to', 'workbuddy', '--kind', 'task', '--project', 'studio', '--branch', 'main', '--task', 't', '--subject', `邮件 ${i}`, '--body', '结论：x']);
    assert.equal(r.code, 0);
  }
  const runText = (args) => spawnSync(process.execPath, [BIN, ...args, '--dir', d], { encoding: 'utf8' }).stdout.trimEnd();
  const page1 = runText(['digest', '--agent', 'workbuddy']);
  assert.match(page1, /unread 10, related 10, shown 4/);
  const m1 = page1.match(/more: digest --agent workbuddy --limit (\d+)/);
  assert.ok(m1, `页脚应给出带 --limit 的续看命令，且不能误导去 --all: ${page1}`);

  const page2 = runText(['digest', ...m1[0].slice('more: digest '.length).split(/\s+/)]);
  assert.match(page2, /unread 10, related 10, shown 10/, '按页脚建议跑后应真的展开全部 10 封，且末尾不再印 more');

  const allPage = runText(['digest', '--agent', 'workbuddy', '--all']);
  assert.match(allPage, /more: digest --agent workbuddy --all --limit \d+/, '--all 模式下未列全时必须保留 --all 并给出有效 --limit');
  assert.ok(!page2.includes('more:'), '已全部显示时不得再印 more');
});
