import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../bin/serve.mjs';
import { core, _internal, _clearStateCache, run } from '../bin/bridge.mjs';
import { validateManifest, validatePluginDir, listPlugins, scaffoldPlugin, PLUGIN_CSP } from '../bin/plugins.mjs';

const BIN = path.resolve(import.meta.dirname, '..', 'bin', 'bridge.mjs');
const PKG = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8'));

function tmpDir(prefix = 'ab-serve-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const NO_WEB = path.join(os.tmpdir(), `ab-no-web-${process.pid}`);

function freshData({ agents = ['main', 'dev', 'rev'] } = {}) {
  const dir = tmpDir();
  core.coreInit(dir);
  const names = { main: ['Main Lead', 'lead'], dev: ['Dev Builder', 'builder'], rev: ['Reviewer', 'reviewer'] };
  for (const code of agents) {
    const [name, role] = names[code] || [code, 'builder'];
    core.coreRegister(dir, { code, name, role, platform: code === 'dev' ? 'codex' : (code === 'rev' ? 'claude-code' : 'workbuddy') });
  }
  return dir;
}

function mk(dir, opts = {}) {
  const input = {
    from: 'main',
    to: ['dev'],
    kind: 'task',
    project: 'studio',
    branch: 'ep/x',
    task: 't1',
    subject: 'hello world',
    body: '结论：ok\n细节：some body',
    ...opts
  };
  return core.coreCreate(dir, input);
}

async function withServer(t, { dir, ...opts }, fn) {
  const srv = await startServer({ dir, port: 0, ...opts });
  try {
    return await fn(srv);
  } finally {
    await srv.close();
  }
}

async function req(srv, method, p, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string') {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      init.headers = { 'content-type': 'application/json', ...init.headers };
    }
  }
  const res = await fetch(srv.url + p, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, json };
}
const get = (srv, p) => req(srv, 'GET', p);
const post = (srv, p, body) => req(srv, 'POST', p, body === undefined ? {} : body);
const put = (srv, p, body) => req(srv, 'PUT', p, body);
const del = (srv, p, body) => req(srv, 'DELETE', p, body);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// 1. health / snapshot
// ---------------------------------------------------------------------------

test('GET /api/health and /api/snapshot; unknown API route -> 404', async () => {
  const dir = freshData();
  const c = mk(dir);
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    const h = await get(srv, '/api/health');
    assert.equal(h.status, 200);
    assert.equal(h.json.ok, true);
    assert.equal(h.json.version, PKG.version);
    assert.equal(path.resolve(h.json.dataDir), path.resolve(dir));
    assert.ok(!Number.isNaN(Date.parse(h.json.generatedAt)));

    const s = await get(srv, '/api/snapshot');
    assert.equal(s.status, 200);
    assert.equal(s.json.schemaVersion, 1);
    assert.equal(s.json.agents.length, 3);
    assert.equal(s.json.conversations.length, 1);
    assert.equal(s.json.conversations[0].conv, c.conv);
    assert.ok(Array.isArray(s.json.reads) && Array.isArray(s.json.perms));

    const nf = await get(srv, '/api/nope');
    assert.equal(nf.status, 404);
    assert.equal(nf.json.error.code, 'E_NOT_FOUND');
    assert.equal(nf.headers.get('content-type'), 'application/json; charset=utf-8');
  });
});

// ---------------------------------------------------------------------------
// 2. conversations list / filters
// ---------------------------------------------------------------------------

test('GET /api/conversations: brief list, filters, unread for HUMAN, ack updates unread', async () => {
  const dir = freshData();
  const a = mk(dir, { to: ['HUMAN'], subject: 'to human', project: 'p1', branch: 'b1', task: 't1' });
  const b = mk(dir, { to: ['dev'], subject: 'to dev', project: 'p1', branch: 'b1', task: 't2' });
  const d = mk(dir, { to: ['dev'], subject: 'deleted one', project: 'p2', branch: 'b2', task: 't3' });
  core.coreDelete(dir, { actor: 'HUMAN', conv: d.conv, baseVer: 1, reason: 'old' });

  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    let r = await get(srv, '/api/conversations');
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 3);
    assert.equal(r.json.items.length, 3);

    const itemA = r.json.items.find((x) => x.conv === a.conv);
    assert.equal(itemA.unread, true);
    assert.equal(itemA.addressed, true);
    assert.equal(itemA.from, 'main');
    assert.deepEqual(itemA.to, ['HUMAN']);
    assert.equal(itemA.version, 1);
    assert.equal(itemA.latestVer, 1);
    assert.equal(itemA.deleted, false);
    assert.equal(itemA.status, 'open');
    assert.equal(itemA.priority, 'normal');
    assert.equal(itemA.kind, 'task');
    assert.equal(itemA.subject, 'to human');
    assert.ok(typeof itemA.updatedAt === 'string' && itemA.updatedAt.length > 0);
    assert.equal(itemA.candidate, false);

    const itemB = r.json.items.find((x) => x.conv === b.conv);
    assert.equal(itemB.addressed, false);
    assert.equal(itemB.unread, false);

    const itemD = r.json.items.find((x) => x.conv === d.conv);
    assert.equal(itemD.deleted, true);
    assert.equal(itemD.status, 'deleted');

    r = await get(srv, '/api/conversations?project=p2');
    assert.deepEqual(r.json.items.map((x) => x.conv), [d.conv]);

    r = await get(srv, '/api/conversations?project=p1&branch=b1&task=t2');
    assert.deepEqual(r.json.items.map((x) => x.conv), [b.conv]);

    r = await get(srv, '/api/conversations?status=open');
    assert.equal(r.json.items.length, 2);
    r = await get(srv, '/api/conversations?status=deleted');
    assert.deepEqual(r.json.items.map((x) => x.conv), [d.conv]);
    r = await get(srv, '/api/conversations?status=all');
    assert.equal(r.json.items.length, 3);
    r = await get(srv, '/api/conversations?status=bogus');
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');

    r = await get(srv, '/api/conversations?q=human');
    assert.deepEqual(r.json.items.map((x) => x.conv), [a.conv]);

    // ack as HUMAN -> addressed+unread false
    const ack = await post(srv, `/api/conversations/${a.conv}/ack`, {});
    assert.equal(ack.status, 200);
    assert.equal(ack.json.agent, 'HUMAN');
    assert.deepEqual(ack.json.acked, [{ conv: a.conv, ver: 1 }]);
    r = await get(srv, '/api/conversations?status=open');
    assert.equal(r.json.items.find((x) => x.conv === a.conv).unread, false);
  });
});

// ---------------------------------------------------------------------------
// 3. show / versions / diff
// ---------------------------------------------------------------------------

test('GET /api/conversations/:conv: windows (default 0-300, range, full), versions, diff, 404', async () => {
  const dir = freshData();
  const c = mk(dir, { subject: 'long one', body: 'A'.repeat(1000) });
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    let r = await get(srv, `/api/conversations/${c.conv}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 1000);
    assert.equal(r.json.start, 0);
    assert.equal(r.json.end, 300);
    assert.equal(r.json.text.length, 300);
    assert.equal(r.json.remaining, 700);

    r = await get(srv, `/api/conversations/${c.conv}?range=600-900`);
    assert.equal(r.status, 200);
    assert.equal(r.json.start, 580);
    assert.equal(r.json.end, 900);
    assert.equal(r.json.overlap, 20);

    r = await get(srv, `/api/conversations/${c.conv}?range=full`);
    assert.equal(r.json.text.length, 1000);
    assert.equal(r.json.remaining, 0);

    r = await get(srv, `/api/conversations/${c.conv}?range=bad`);
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');

    r = await get(srv, '/api/conversations/c-does-not-exist');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');

    const rev = await put(srv, `/api/conversations/${c.conv}`, { baseVer: 1, patch: { subject: 'v2 title', body: 'B'.repeat(10) }, reason: 'edit' });
    assert.equal(rev.status, 200);
    assert.equal(rev.json.ver, 2);
    assert.equal(rev.json.actor.name, 'HUMAN');
    assert.equal(rev.json.reason, 'edit');

    r = await get(srv, `/api/conversations/${c.conv}`);
    assert.equal(r.json.ver, 2);
    assert.equal(r.json.latestVer, 2);
    assert.equal(r.json.text, 'B'.repeat(10));

    r = await get(srv, `/api/conversations/${c.conv}?ver=1`);
    assert.equal(r.json.ver, 1);
    assert.equal(r.json.text.length, 300);

    r = await get(srv, `/api/conversations/${c.conv}/diff?a=1&b=2`);
    assert.equal(r.status, 200);
    assert.equal(r.json.a, 1);
    assert.equal(r.json.b, 2);
    assert.ok(r.json.changes.some((x) => x.field === 'subject'));
    assert.equal(r.json.bodyChanged, true);
    assert.ok(r.json.bodyDiff.some((l) => l.op === '-'));

    r = await get(srv, `/api/conversations/${c.conv}/diff?a=1`);
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');

    r = await get(srv, `/api/conversations/${c.conv}/diff?a=1&b=99`);
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');
  });
});

// ---------------------------------------------------------------------------
// 4. create: validation / forbidden / replyTo
// ---------------------------------------------------------------------------

test('POST /api/conversations: HUMAN actor, validation 400 with details[].field, 403 for agent actor, bad JSON 400', async () => {
  const dir = freshData();
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    const bad = await post(srv, '/api/conversations', { to: ['dev'], kind: 'task', subject: 'x'.repeat(31), body: 'ok' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'E_VALIDATION');
    assert.ok(Array.isArray(bad.json.error.details));
    const fields = bad.json.error.details.map((x) => x.field);
    assert.ok(fields.includes('project') && fields.includes('branch') && fields.includes('task') && fields.includes('subject'));
    assert.equal(bad.json.error.details.find((x) => x.field === 'subject').code, 'too_long');

    const forb = await post(srv, '/api/conversations', { from: 'main', to: ['dev'], kind: 'task', project: 'p', branch: 'b', task: 't', subject: 'spoof', body: 'x' });
    assert.equal(forb.status, 403);
    assert.equal(forb.json.error.code, 'E_FORBIDDEN');

    const notJson = await req(srv, 'POST', '/api/conversations', '{oops');
    assert.equal(notJson.status, 400);
    assert.equal(notJson.json.error.code, 'E_USAGE');

    const arrBody = await req(srv, 'POST', '/api/conversations', '[]');
    assert.equal(arrBody.status, 400);
    assert.equal(arrBody.json.error.code, 'E_USAGE');

    const ok = await post(srv, '/api/conversations', { to: 'dev', kind: 'question', project: 'proj', branch: 'br', task: 'tk', subject: 'human asks', body: '结论：please answer' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ver, 1);
    assert.equal(ok.json.actor.name, 'HUMAN');
    assert.equal(ok.json.actor.kind, 'human');
    assert.equal(ok.json.from, 'HUMAN');
    assert.equal(ok.json.owner, 'HUMAN');
    assert.deepEqual(ok.json.to, ['dev']);

    const reply = await post(srv, '/api/conversations', { toDesc: 'someone', kind: 'info', project: 'proj', branch: 'br', task: 'tk', subject: 'to desc', body: 'x', replyTo: ok.json.conv });
    assert.equal(reply.status, 200);
    assert.equal(reply.json.replyTo, ok.json.conv);
    assert.deepEqual(reply.json.to, []);
    assert.equal(reply.json.toDesc, 'someone');

    const s = await get(srv, '/api/snapshot');
    assert.ok(s.json.conversations.some((x) => x.conv === ok.json.conv));
    assert.ok(s.json.conversations.some((x) => x.conv === reply.json.conv));

    const m = await req(srv, 'PATCH', '/api/conversations');
    assert.equal(m.status, 405);
  });
});

// ---------------------------------------------------------------------------
// 5. revise conflict 409 / delete / restore
// ---------------------------------------------------------------------------

test('PUT conflict 409 (details currentVer/currentActor/currentTs); DELETE tombstone + POST restore', async () => {
  const dir = freshData();
  const c = mk(dir, { subject: 'original', body: '结论：原正文' });
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    const v2 = await put(srv, `/api/conversations/${c.conv}`, { baseVer: 1, subject: 'v2', body: '结论：v2' });
    assert.equal(v2.status, 200);
    assert.equal(v2.json.ver, 2);

    const stale = await put(srv, `/api/conversations/${c.conv}`, { baseVer: 1, subject: 'stale', body: 'x' });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error.code, 'E_CONFLICT');
    assert.equal(stale.json.error.details.currentVer, 2);
    assert.equal(stale.json.error.details.currentActor, 'HUMAN');
    assert.ok(stale.json.error.details.currentTs);

    const noBase = await put(srv, `/api/conversations/${c.conv}`, { body: 'x' });
    assert.equal(noBase.status, 400);
    assert.equal(noBase.json.error.code, 'E_USAGE');

    const badPatch = await put(srv, `/api/conversations/${c.conv}`, { baseVer: 2, patch: 'nope' });
    assert.equal(badPatch.status, 400);

    const d = await del(srv, `/api/conversations/${c.conv}?baseVer=2&reason=expired`);
    assert.equal(d.status, 200);
    assert.equal(d.json.type, 'delete');
    assert.equal(d.json.ver, 3);
    assert.equal(d.json.reason, 'expired');

    let list = await get(srv, '/api/conversations?status=deleted');
    assert.ok(list.json.items.some((x) => x.conv === c.conv));
    list = await get(srv, '/api/conversations?status=open');
    assert.ok(!list.json.items.some((x) => x.conv === c.conv));

    const showDel = await get(srv, `/api/conversations/${c.conv}`);
    assert.equal(showDel.json.deleted, true);
    assert.match(showDel.json.text, /deleted: expired/);

    const revDel = await put(srv, `/api/conversations/${c.conv}`, { baseVer: 3, body: 'nope' });
    assert.equal(revDel.status, 400);
    assert.equal(revDel.json.error.code, 'E_VALIDATION');

    const res = await post(srv, `/api/conversations/${c.conv}/restore`, { baseVer: 3 });
    assert.equal(res.status, 200);
    assert.equal(res.json.type, 'restore');
    assert.equal(res.json.ver, 4);

    const showRes = await get(srv, `/api/conversations/${c.conv}`);
    assert.equal(showRes.json.deleted, false);
    assert.equal(showRes.json.text, '结论：v2');

    const noBaseDel = await del(srv, `/api/conversations/${c.conv}`);
    assert.equal(noBaseDel.status, 400);
    assert.equal(noBaseDel.json.error.code, 'E_USAGE');

    const res2 = await post(srv, `/api/conversations/${c.conv}/restore`, { baseVer: 4 });
    assert.equal(res2.status, 400);
    assert.equal(res2.json.error.code, 'E_VALIDATION');

    // DELETE with JSON body instead of query
    const d2 = await del(srv, `/api/conversations/${c.conv}`, { baseVer: 4, reason: 'second' });
    assert.equal(d2.status, 200);
    assert.equal(d2.json.ver, 5);
    assert.equal(d2.json.reason, 'second');
  });
});

// ---------------------------------------------------------------------------
// 6. grant / revoke / ack / request-perm / decisions / search / spec
// ---------------------------------------------------------------------------

test('grant/revoke, decisions (all=), search, spec, request-perm mapping', async () => {
  const dir = freshData();
  const c = mk(dir, { from: 'dev', to: ['main'], subject: 'owned by dev', body: '结论：alpha content here' });
  const dec = mk(dir, { from: 'dev', to: ['HUMAN'], kind: 'decision_request', subject: 'pick one', body: '结论：要不要 4K' });
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    let r = await post(srv, `/api/conversations/${c.conv}/grant`, { to: 'rev', scope: 'revise', for: '2h', note: 'review' });
    assert.equal(r.status, 200);
    assert.equal(r.json.type, 'grant');
    assert.equal(r.json.grantee, 'rev');
    assert.equal(r.json.by, 'HUMAN');
    assert.ok(r.json.acl.revise.includes('rev'));
    assert.ok(!r.json.acl.delete.includes('rev'));
    assert.ok(r.json.expiresAt);

    r = await get(srv, '/api/snapshot');
    assert.ok(r.json.perms.some((p) => p.conv === c.conv && p.grantee === 'rev' && p.type === 'grant'));

    r = await post(srv, `/api/conversations/${c.conv}/revoke`, { to: 'rev', scope: 'revise' });
    assert.equal(r.status, 200);
    assert.equal(r.json.type, 'revoke');
    assert.ok(!r.json.acl.revise.includes('rev'));

    r = await post(srv, `/api/conversations/${c.conv}/grant`, {});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');
    r = await post(srv, `/api/conversations/${c.conv}/grant`, { to: 'rev', scope: 'bogus' });
    assert.equal(r.status, 400);
    r = await post(srv, `/api/conversations/${c.conv}/grant`, { to: 'ghost', scope: 'revise' });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_VALIDATION');

    // decisions
    let decs = await get(srv, '/api/decisions');
    assert.equal(decs.status, 200);
    assert.ok(Array.isArray(decs.json));
    assert.equal(decs.json.length, 1);
    assert.equal(decs.json[0].conv, dec.conv);
    assert.equal(decs.json[0].acked, false);

    r = await post(srv, `/api/conversations/${dec.conv}/ack`, {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.acked, [{ conv: dec.conv, ver: 1 }]);

    decs = await get(srv, '/api/decisions');
    assert.equal(decs.json.length, 0);
    decs = await get(srv, '/api/decisions?all=1');
    assert.equal(decs.json.length, 1);
    assert.equal(decs.json[0].acked, true);

    // POST /api/ack: all:true acks addressed unread; conv acks one; non-HUMAN agent rejected
    const humanMsg = mk(dir, { from: 'dev', to: ['HUMAN'], kind: 'info', subject: 'for human ack' });
    r = await post(srv, '/api/ack', { all: true, agent: 'HUMAN' });
    assert.equal(r.status, 200);
    assert.equal(r.json.agent, 'HUMAN');
    assert.ok(r.json.acked.some((x) => x.conv === humanMsg.conv && x.ver === 1));
    r = await post(srv, '/api/ack', { conv: c.conv });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.acked, [{ conv: c.conv, ver: 1 }]);
    r = await post(srv, '/api/ack', {});
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');
    r = await post(srv, '/api/ack', { all: true, agent: 'dev' });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'E_FORBIDDEN');

    // search
    r = await get(srv, '/api/search?text=alpha');
    assert.equal(r.status, 200);
    assert.equal(r.json.actor, 'HUMAN');
    assert.equal(r.json.total, 1);
    assert.equal(r.json.items[0].conv, c.conv);
    assert.match(r.json.items[0].snippet, /【alpha】/);
    assert.equal(r.json.items[0].body, undefined);

    r = await get(srv, '/api/search?project=studio&branch=ep/x&task=t1&limit=1');
    assert.equal(r.status, 200);
    assert.equal(r.json.items.length, 1);

    r = await get(srv, '/api/search?text=alpha&status=deleted');
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 0);

    r = await get(srv, '/api/search');
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');

    // spec
    r = await get(srv, '/api/spec');
    assert.equal(r.status, 200);
    assert.equal(r.json.level, 'short');
    assert.match(r.json.text, /WRITE SPEC \(short\)/);
    r = await get(srv, '/api/spec?full=1');
    assert.equal(r.json.level, 'full');
    assert.match(r.json.text, /WRITE SPEC \(full\)/);

    // request-perm as HUMAN is rejected by core validation (exit-style E_VALIDATION -> 400)
    r = await post(srv, `/api/conversations/${c.conv}/request-perm`, { scope: 'revise', note: 'x' });
    assert.equal(r.status, 400);
    assert.match(r.json.error.message, /HUMAN already has full access/);
  });
});

// ---------------------------------------------------------------------------
// 7. candidates (perspective-relative)
// ---------------------------------------------------------------------------

test('GET /api/candidates: perspective-relative scores (HUMAN vs agent), context override, ack/delete exclusion', async () => {
  const dir = freshData();
  // HUMAN default context: latest (here only) conversation involving HUMAN
  mk(dir, { from: 'main', to: ['HUMAN'], subject: 'human ctx', project: 'hproj', branch: 'hbr', task: 'htask' });
  // a direct conversation to dev (not a candidate)
  mk(dir, { to: ['dev'], subject: 'direct, not candidate' });
  await sleep(10);
  // dev default context: latest conversation involving dev -> from dev
  mk(dir, { from: 'dev', to: ['main'], subject: 'dev ctx', project: 'dproj', branch: 'dbr', task: 'dtask' });
  await sleep(10);
  const cand1 = mk(dir, { to: null, toDesc: 'the human should decide on studio/ep/x t1', subject: 'ctx and human', project: 'studio', branch: 'ep/x', task: 't1' });
  const cand2 = mk(dir, { to: null, toDesc: 'ask dev to handle this', subject: 'ask dev', project: 'thesis', branch: 'main', task: 'zzz' });

  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    // HUMAN perspective: default context = hproj/hbr/htask
    let r = await get(srv, '/api/candidates');
    assert.equal(r.status, 200);
    assert.equal(r.json.perspective, 'HUMAN');
    assert.deepEqual(r.json.contextUsed, { project: 'hproj', branch: 'hbr', task: 'htask' });
    assert.deepEqual(r.json.items.map((x) => x.conv), [cand1.conv, cand2.conv]);
    let i1 = r.json.items[0];
    let i2 = r.json.items[1];
    assert.equal(i1.scores.context, 0);
    assert.equal(i1.scores.mention, 1); // toDesc names "the human"
    assert.ok(i1.scores.recency > 0.99);
    assert.ok(Math.abs(i1.score - 0.40) < 0.01, `HUMAN cand1 ~0.40, got ${i1.score}`);
    assert.ok(i2.scores.context === 0 && i2.scores.mention < 0.1);
    assert.ok(i2.score > 0.14 && i2.score < 0.19, `HUMAN cand2 ~0.16, got ${i2.score}`);
    assert.ok(i1.ageHours < 0.1);
    assert.equal(i1.brief.candidate, true);
    assert.equal(i1.brief.unread, false);
    assert.equal(i1.brief.addressed, false);
    for (const it of r.json.items) {
      const recombined = 0.60 * it.scores.context + 0.25 * it.scores.mention + 0.15 * it.scores.recency;
      assert.ok(Math.abs(it.score - recombined) < 0.002, `score must equal weighted components (${it.score} vs ${recombined})`);
    }

    // dev perspective with explicit context override
    r = await get(srv, '/api/candidates?as=dev&project=studio&branch=ep/x&task=t1');
    assert.equal(r.status, 200);
    assert.equal(r.json.perspective, 'dev');
    assert.deepEqual(r.json.contextUsed, { project: 'studio', branch: 'ep/x', task: 't1' });
    assert.deepEqual(r.json.items.map((x) => x.conv), [cand1.conv, cand2.conv]);
    i1 = r.json.items[0];
    i2 = r.json.items[1];
    assert.equal(i1.scores.context, 1);
    assert.ok(i1.scores.mention < 0.2, `dev is not named in cand1, got ${i1.scores.mention}`);
    assert.ok(i1.score > 0.75 && i1.score < 0.80, `dev cand1 ~0.75-0.78, got ${i1.score}`);
    assert.notEqual(i1.scores.mention, 1); // differs from the HUMAN perspective (where mention = 1)
    assert.equal(i2.scores.context, 0);
    assert.equal(i2.scores.mention, 1); // "ask dev ..."
    assert.ok(Math.abs(i2.score - 0.40) < 0.01, `dev cand2 ~0.40, got ${i2.score}`);

    // dev default context (no override) = latest conversation involving dev (dproj/dbr/dtask)
    r = await get(srv, '/api/candidates?as=dev');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.contextUsed, { project: 'dproj', branch: 'dbr', task: 'dtask' });
    assert.equal(r.json.items.find((x) => x.conv === cand1.conv).scores.context, 0);

    // partial context: project+branch match, task mismatch -> task 3 / branch 2 / project 1 => 3/6 = 0.5
    r = await get(srv, '/api/candidates?as=dev&project=studio&branch=ep/x&task=nope');
    const half = r.json.items.find((x) => x.conv === cand1.conv);
    assert.equal(half.scores.context, 0.5);
    assert.ok(Math.abs(half.score - (0.60 * 0.5 + 0.25 * half.scores.mention + 0.15 * half.scores.recency)) < 0.002);

    // HUMAN can also override context explicitly
    r = await get(srv, '/api/candidates?as=HUMAN&project=studio&branch=ep/x&task=t1');
    assert.deepEqual(r.json.contextUsed, { project: 'studio', branch: 'ep/x', task: 't1' });
    assert.equal(r.json.items.find((x) => x.conv === cand1.conv).scores.context, 1);

    // ack as dev (direct core call) -> excluded for dev, still listed for HUMAN
    core.coreAck(dir, { agent: 'dev', convInput: cand1.conv });
    r = await get(srv, '/api/candidates?as=dev&project=studio&branch=ep/x&task=t1');
    assert.ok(!r.json.items.some((x) => x.conv === cand1.conv));
    r = await get(srv, '/api/candidates');
    assert.ok(r.json.items.some((x) => x.conv === cand1.conv));

    // deleted candidate disappears everywhere
    core.coreDelete(dir, { actor: 'HUMAN', conv: cand2.conv, baseVer: 1 });
    r = await get(srv, '/api/candidates?as=dev&project=studio&branch=ep/x&task=t1');
    assert.ok(!r.json.items.some((x) => x.conv === cand2.conv));
    r = await get(srv, '/api/candidates?as=HUMAN');
    assert.ok(!r.json.items.some((x) => x.conv === cand2.conv));

    // new version makes an acked candidate come back
    core.coreRevise(dir, { actor: 'main', conv: cand1.conv, baseVer: 1, patch: { body: 'v2 body' } });
    r = await get(srv, '/api/candidates?as=dev&project=studio&branch=ep/x&task=t1');
    const back = r.json.items.find((x) => x.conv === cand1.conv);
    assert.ok(back);
    assert.equal(back.brief.version, 2);
    assert.equal(back.brief.candidate, true);

    // invalid perspective -> 400
    r = await get(srv, '/api/candidates?as=ghost');
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, 'E_USAGE');
  });
});

// ---------------------------------------------------------------------------
// 8. static hosting (SPA fallback, MIME, traversal, 405, missing dist)
// ---------------------------------------------------------------------------

test('static web hosting: SPA fallback, MIME, traversal blocked, 405; missing web/dist hint', async () => {
  const dir = freshData();
  const webRoot = tmpDir('ab-web-');
  const secretName = `ab-secret-${Date.now()}.txt`;
  fs.writeFileSync(path.join(path.dirname(webRoot), secretName), 'TOP SECRET', 'utf8');
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<!doctype html><html><body><div id="root">AB SPA</div></body></html>', 'utf8');
  fs.mkdirSync(path.join(webRoot, 'assets'));
  fs.writeFileSync(path.join(webRoot, 'assets', 'app.js'), 'console.log("spa");', 'utf8');
  fs.writeFileSync(path.join(webRoot, 'assets', 'style.css'), 'body{color:red}', 'utf8');

  await withServer(null, { dir, webRoot }, async (srv) => {
    let r = await get(srv, '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.text, /AB SPA/);

    r = await get(srv, '/some/deep/route');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.text, /AB SPA/);

    r = await get(srv, '/assets/app.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.match(r.text, /console\.log/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');

    r = await get(srv, '/assets/style.css');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/css/);

    r = await get(srv, '/assets/app.js?v=1');
    assert.equal(r.status, 200);

    r = await get(srv, '/assets/missing.js');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');

    // path traversal (percent-encoded so the URL parser does not collapse it first)
    for (const p of [
      `/assets/%2e%2e%2f%2e%2e%2f${secretName}`,
      `/assets/..%2f..%2f${secretName}`,
      `/%2e%2e%5c${secretName}`
    ]) {
      r = await get(srv, p); // eslint-disable-line no-await-in-loop
      assert.equal(r.status, 400, `${p} should be rejected, got ${r.status}`);
      assert.ok(!r.text.includes('TOP SECRET'));
    }

    r = await req(srv, 'POST', '/');
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('allow'), 'GET, HEAD');

    const head = await fetch(`${srv.url}/assets/app.js`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    // /plugins/ and /plugin-sdk/ are not swallowed by SPA fallback
    r = await get(srv, '/plugins/not-a-plugin/index.html');
    assert.equal(r.status, 404);
  });

  // web/dist not built yet
  const missingRoot = path.join(tmpDir('ab-noweb-'), 'dist');
  await withServer(null, { dir, webRoot: missingRoot }, async (srv) => {
    let r = await get(srv, '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/plain/);
    assert.match(r.text, /Web UI not built: run npm run build in web\//);
    r = await get(srv, '/assets/app.js');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');
    r = await get(srv, '/api/health');
    assert.equal(r.status, 200);
  });

  // ui disabled (--no-ui)
  await withServer(null, { dir, webRoot, ui: false }, async (srv) => {
    const r = await get(srv, '/');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');
  });
});

// ---------------------------------------------------------------------------
// 9. body size limit 413
// ---------------------------------------------------------------------------

test('request body over 1MB -> 413 E_TOO_LARGE; server stays healthy', async () => {
  const dir = freshData();
  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    const big = 'x'.repeat(1024 * 1024 + 256);
    const r = await req(srv, 'POST', '/api/conversations', { to: ['dev'], kind: 'task', project: 'p', branch: 'b', task: 't', subject: 'big', body: big });
    assert.equal(r.status, 413);
    assert.equal(r.json.error.code, 'E_TOO_LARGE');
    const h = await get(srv, '/api/health');
    assert.equal(h.status, 200);
    const list = await get(srv, '/api/conversations');
    assert.equal(list.json.items.length, 0);
  });
});

// ---------------------------------------------------------------------------
// 10. readState signature cache
// ---------------------------------------------------------------------------

test('readState cache: reused while files unchanged, invalidated after data writes', async () => {
  const dir = freshData();
  _clearStateCache();
  const s1 = _internal.readState(dir);
  const s2 = _internal.readState(dir);
  assert.strictEqual(s1, s2, 'unchanged data files should reuse the cached state object');

  const c = mk(dir); // appends mail.jsonl
  const s3 = _internal.readState(dir);
  assert.notStrictEqual(s1, s3);
  assert.equal(s3.convs.has(c.conv), true);

  // agents.json change (heartbeat) invalidates the cache too
  core.coreHeartbeat(dir, { agent: 'dev', status: 'idle' });
  const s4 = _internal.readState(dir);
  assert.notStrictEqual(s3, s4);
  assert.equal(s4.agents.find((a) => a.code === 'dev').status, 'idle');

  await withServer(null, { dir, webRoot: NO_WEB }, async (srv) => {
    let r = await get(srv, '/api/snapshot');
    assert.equal(r.json.conversations.length, 1);

    mk(dir, { subject: 'second conv' }); // direct core write between GETs
    r = await get(srv, '/api/snapshot');
    assert.equal(r.json.conversations.length, 2);

    const created = await post(srv, '/api/conversations', { to: ['dev'], kind: 'info', project: 'p', branch: 'b', task: 't', subject: 'third', body: 'x' });
    assert.equal(created.status, 200);
    r = await get(srv, '/api/snapshot');
    assert.equal(r.json.conversations.length, 3);

    const list = await get(srv, '/api/conversations');
    assert.ok(list.json.items.some((x) => x.conv === created.json.conv));
  });
});

// ---------------------------------------------------------------------------
// 11. plugins host API + static serving
// ---------------------------------------------------------------------------

function writePluginFixture(pluginsDir, dirName, manifest, files = {}) {
  const d = path.join(pluginsDir, dirName);
  fs.mkdirSync(d, { recursive: true });
  if (manifest !== null) {
    fs.writeFileSync(path.join(d, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2), 'utf8');
  }
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(d, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content, 'utf8');
  }
  return d;
}

test('plugins host: GET /api/plugins shape, invalid manifests, enable/disable/reload, state GET/PUT (+64KB 413)', async () => {
  const dir = freshData();
  const pluginsDir = path.join(dir, 'plugins');
  const goodManifest = {
    id: 'good',
    name: 'Good Plugin',
    version: '1.0.0',
    apiVersion: 1,
    description: 'A good plugin',
    author: 'local',
    main: 'index.html',
    icon: 'plug',
    permissions: ['storage', 'ack'],
    contributes: {
      views: [{ key: 'main', title: 'Good', description: 'Main view', icon: 'plug' }],
      settings: [{ id: 'good', title: 'Good', fields: [{ key: 'flag', label: 'Flag', type: 'toggle', default: true }] }],
      commands: [{ id: 'open', title: 'Open Good' }]
    }
  };
  writePluginFixture(pluginsDir, 'good', goodManifest, {
    'index.html': '<!doctype html><html><body><h1>good plugin</h1></body></html>',
    'view.js': 'export const x = 1;',
    'assets/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    'assets/logo.png': 'PNGDATA',
    'notes.txt': 'plain text is not in the MIME whitelist'
  });
  writePluginFixture(pluginsDir, 'bad', { id: 'bad', name: 'Bad', version: '1.0.0', apiVersion: 1, main: '../escape.html' }, { 'index.html': '<p>bad</p>' });
  writePluginFixture(pluginsDir, 'broken', '{not valid json', {});
  writePluginFixture(pluginsDir, 'future', { id: 'future', name: 'Future', version: '0.1.0', apiVersion: 99, main: 'index.html' }, { 'index.html': '<p>future</p>' });
  fs.mkdirSync(path.join(pluginsDir, 'plain'), { recursive: true });
  fs.writeFileSync(path.join(pluginsDir, 'plain', 'readme.md'), 'not a plugin', 'utf8');

  await withServer(null, { dir, pluginsDir, webRoot: NO_WEB }, async (srv) => {
    let r = await get(srv, '/api/plugins');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.plugins.map((p) => p.id), ['bad', 'broken', 'future', 'good']);

    const good = r.json.plugins.find((p) => p.id === 'good');
    assert.equal(good.name, 'Good Plugin');
    assert.equal(good.version, '1.0.0');
    assert.equal(good.apiVersion, 1);
    assert.equal(good.status, 'ok');
    assert.equal(good.enabled, true);
    assert.equal(good.error, undefined);
    assert.deepEqual(good.permissions, ['storage', 'ack']);
    assert.equal(good.views.length, 1);
    assert.equal(good.views[0].key, 'main');
    assert.equal(good.views[0].title, 'Good');
    assert.equal(good.views[0].id, 'plugin:good:main');
    assert.equal(good.settings.length, 1);
    assert.equal(good.settings[0].id, 'good');
    assert.equal(good.commands.length, 1);
    assert.equal(good.commands[0].id, 'open');

    const bad = r.json.plugins.find((p) => p.id === 'bad');
    assert.equal(bad.status, 'error');
    assert.equal(bad.enabled, false);
    assert.ok(typeof bad.error === 'string' && /main/.test(bad.error));
    assert.ok(Array.isArray(bad.errors) && bad.errors.length > 0);

    const broken = r.json.plugins.find((p) => p.id === 'broken');
    assert.equal(broken.status, 'error');
    assert.ok(/JSON/i.test(broken.error));

    const future = r.json.plugins.find((p) => p.id === 'future');
    assert.equal(future.status, 'incompatible');
    assert.equal(future.enabled, false);
    assert.match(future.error, /apiVersion/);

    // disable -> persisted in data/state/plugins.json; enable again
    r = await post(srv, '/api/plugins/good/disable', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.plugin.enabled, false);
    assert.equal(r.json.plugin.status, 'ok');
    assert.ok(Array.isArray(r.json.plugins));
    const stateFile = path.join(dir, 'state', 'plugins.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(stateFile, 'utf8')).enabled, { good: false });
    r = await get(srv, '/api/plugins');
    assert.equal(r.json.plugins.find((p) => p.id === 'good').enabled, false);

    r = await post(srv, '/api/plugins/good/enable', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.plugin.enabled, true);
    r = await get(srv, '/api/plugins');
    assert.equal(r.json.plugins.find((p) => p.id === 'good').enabled, true);

    r = await post(srv, '/api/plugins/good/reload', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.plugin.status, 'ok');

    // unknown plugin -> 404; error plugin can be "enabled" but stays not loadable
    r = await post(srv, '/api/plugins/ghost/enable', {});
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');
    r = await post(srv, '/api/plugins/bad/enable', {});
    assert.equal(r.status, 200);
    assert.equal(r.json.plugin.enabled, false);
    assert.equal(r.json.plugin.status, 'error');

    // enable via GET -> 405
    r = await get(srv, '/api/plugins/good/enable');
    assert.equal(r.status, 405);

    // plugin KV state
    r = await get(srv, '/api/plugins/good/state');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, {});
    const payload = { theme: 'dark', count: 2, nested: { a: [1, 2, 3] } };
    r = await put(srv, '/api/plugins/good/state', payload);
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.ok(r.json.bytes > 0);
    r = await get(srv, '/api/plugins/good/state');
    assert.deepEqual(r.json, payload);
    assert.ok(fs.existsSync(path.join(dir, 'state', 'plugins', 'good.json')));

    // > 64KB -> 413, previous value kept
    r = await put(srv, '/api/plugins/good/state', { blob: 'x'.repeat(65 * 1024) });
    assert.equal(r.status, 413);
    assert.equal(r.json.error.code, 'E_TOO_LARGE');
    r = await get(srv, '/api/plugins/good/state');
    assert.deepEqual(r.json, payload);

    // `{state: ...}` wrapper is unwrapped; GET always returns the bare state object
    r = await put(srv, '/api/plugins/good/state', { state: { wrapped: true, n: 5 } });
    assert.equal(r.status, 200);
    r = await get(srv, '/api/plugins/good/state');
    assert.deepEqual(r.json, { wrapped: true, n: 5 });

    // invalid JSON body -> 400; invalid id -> 400
    r = await req(srv, 'PUT', '/api/plugins/good/state', '{oops');
    assert.equal(r.status, 400);
    r = await get(srv, '/api/plugins/BAD_ID/state');
    assert.equal(r.status, 400);
    r = await post(srv, '/api/plugins/good/state', {});
    assert.equal(r.status, 405);
  });
});

test('plugin static files: CSP + nosniff + no-store, MIME whitelist, traversal blocked, root -> main', async () => {
  const dir = freshData();
  const pluginsDir = path.join(dir, 'plugins');
  writePluginFixture(pluginsDir, 'good', {
    id: 'good', name: 'Good', version: '1.0.0', apiVersion: 1, main: 'index.html', permissions: []
  }, {
    'index.html': '<!doctype html><html><body><h1>good plugin</h1></body></html>',
    'view.js': 'export const x = 1;',
    'assets/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    'assets/logo.png': 'PNGDATA',
    'assets/photo.jpg': 'JPGDATA',
    'notes.txt': 'plain text is not in the MIME whitelist'
  });
  writePluginFixture(pluginsDir, 'bad', { id: 'bad', name: 'Bad', version: '1.0.0', apiVersion: 1, main: '../escape.html' }, { 'index.html': '<p>bad</p>' });
  fs.writeFileSync(path.join(dir, 'secret-outside.json'), '{"secret":true}', 'utf8');

  await withServer(null, { dir, pluginsDir, webRoot: NO_WEB }, async (srv) => {
    let r = await get(srv, '/plugins/good/index.html');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.text, /good plugin/);
    assert.equal(r.headers.get('content-security-policy'), PLUGIN_CSP);
    assert.match(r.headers.get('content-security-policy'), /^default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; base-uri 'none'$/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');

    // directory root resolves to manifest.main
    r = await get(srv, '/plugins/good/');
    assert.equal(r.status, 200);
    assert.match(r.text, /good plugin/);

    r = await get(srv, '/plugins/good/view.js');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /javascript/);
    assert.match(r.text, /export const x/);

    r = await get(srv, '/plugins/good/assets/icon.svg');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /image\/svg\+xml/);

    r = await get(srv, '/plugins/good/assets/logo.png');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');

    r = await get(srv, '/plugins/good/assets/photo.jpg');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/jpeg');

    // non-whitelisted MIME
    r = await get(srv, '/plugins/good/notes.txt');
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, 'E_NOT_FOUND');

    // traversal attempts (encoded so URL parsing keeps them)
    for (const p of [
      '/plugins/good/..%2f..%2fsecret-outside.json',
      '/plugins/good/%2e%2e%5c%2e%2e%5csecret-outside.json',
      '/plugins/good/..%2fmanifest.json',
      '/plugins/good/assets/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret-outside.json'
    ]) {
      r = await get(srv, p); // eslint-disable-line no-await-in-loop
      assert.equal(r.status, 400, `${p} should be rejected, got ${r.status}`);
      assert.ok(!r.text.includes('"secret":true'));
      assert.equal(r.headers.get('content-security-policy'), null);
    }

    // invalid / not-ok / unknown plugins -> 404
    r = await get(srv, '/plugins/bad/index.html');
    assert.equal(r.status, 404);
    r = await get(srv, '/plugins/ghost/index.html');
    assert.equal(r.status, 404);
    r = await get(srv, '/plugins/Good/index.html');
    assert.equal(r.status, 404);
    r = await get(srv, '/plugins/good/missing.js');
    assert.equal(r.status, 404);

    r = await req(srv, 'POST', '/plugins/good/index.html');
    assert.equal(r.status, 405);

    // SDK: served if present (bin/plugin-sdk/v1), otherwise JSON 404
    const sdkPath = path.resolve(import.meta.dirname, '..', 'bin', 'plugin-sdk', 'v1', 'bridge-plugin.js');
    r = await get(srv, '/plugin-sdk/v1/bridge-plugin.js');
    if (fs.existsSync(sdkPath)) {
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /javascript/);
    } else {
      assert.equal(r.status, 404);
      assert.equal(r.json.error.code, 'E_NOT_FOUND');
    }
    r = await get(srv, '/plugin-sdk/v1/..%2f..%2fbridge.mjs');
    assert.equal(r.status, 404);
  });
});

// ---------------------------------------------------------------------------
// 12. plugins.mjs unit tests (validator / scaffold / discovery)
// ---------------------------------------------------------------------------

test('plugins.mjs: manifest validator, validatePluginDir (missing main, >16KB), scaffold, listPlugins dir mismatch', () => {
  const valid = {
    id: 'demo-plugin',
    name: 'Demo',
    version: '1.2.3-beta.1',
    apiVersion: 1,
    main: 'index.html',
    permissions: ['storage', 'ack'],
    contributes: {
      views: [{ key: 'main', title: 'Main' }],
      settings: [{ id: 'demo-plugin', title: 'Demo', fields: [{ key: 'hideAcked', label: 'Hide acknowledged', type: 'toggle', default: true }] }],
      commands: [{ id: 'open', title: 'Open' }]
    }
  };
  let r = validateManifest(valid);
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.id, 'demo-plugin');
  assert.deepEqual(r.errors, []);

  const fieldErrors = (m, field) => {
    const res = validateManifest(m);
    assert.equal(res.ok, false, JSON.stringify(res));
    return res.errors.some((e) => e.field === field);
  };

  assert.ok(fieldErrors({ ...valid, id: 'Bad_ID' }, 'id'));
  assert.ok(fieldErrors({ ...valid, id: 'bridge' }, 'id')); // reserved
  assert.ok(fieldErrors({ ...valid, name: '' }, 'name'));
  assert.ok(fieldErrors({ ...valid, version: '1.0' }, 'version'));
  assert.ok(fieldErrors({ ...valid, apiVersion: 0 }, 'apiVersion'));
  const future = validateManifest({ ...valid, apiVersion: 2 });
  assert.equal(future.ok, false);
  assert.equal(future.status, 'incompatible');
  assert.ok(future.errors.some((e) => e.field === 'apiVersion' && e.code === 'api_version_unsupported'));
  assert.ok(fieldErrors({ ...valid, main: '../evil.html' }, 'main'));
  assert.ok(fieldErrors({ ...valid, main: 'C:/evil.html' }, 'main'));
  assert.ok(fieldErrors({ ...valid, main: '/abs.html' }, 'main'));
  assert.ok(fieldErrors({ ...valid, main: 'a\\b.html' }, 'main'));
  assert.ok(fieldErrors({ ...valid, permissions: ['storage', 'root'] }, 'permissions'));
  assert.ok(fieldErrors({ ...valid, permissions: ['storage', 'storage'] }, 'permissions'));
  assert.ok(fieldErrors({ ...valid, permissions: 'storage' }, 'permissions'));
  assert.ok(fieldErrors({ ...valid, contributes: [] }, 'contributes'));
  assert.ok(fieldErrors({ ...valid, contributes: { views: [{ key: 'Bad Key', title: '' }] } }, 'contributes.views[0].key'));
  assert.ok(fieldErrors({ ...valid, contributes: { views: [{ key: 'Bad Key', title: '' }] } }, 'contributes.views[0].title'));
  assert.ok(fieldErrors({ ...valid, contributes: { views: [{ key: 'a', title: 'A' }, { key: 'a', title: 'B' }] } }, 'contributes.views[1].key'));
  assert.ok(fieldErrors({ ...valid, contributes: { settings: [{ id: 'x', title: 'X', fields: [{ key: 'f', label: 'F', type: 'color' }] }] } }, 'contributes.settings[0].fields[0].type'));
  assert.ok(fieldErrors({ ...valid, contributes: { commands: [{ id: '', title: 'x' }] } }, 'contributes.commands[0].id'));
  assert.ok(fieldErrors({ ...valid, contributes: { commands: [{ id: 'ok', title: '' }] } }, 'contributes.commands[0].title'));
  r = validateManifest(null);
  assert.equal(r.ok, false);
  assert.equal(r.status, 'error');
  assert.ok(r.errors.some((e) => e.field === 'manifest'));

  // filesystem-backed checks
  const dir = freshData();
  const pluginsDir = path.join(dir, 'plugins');
  const scaffolded = scaffoldPlugin(pluginsDir, 'my-widget');
  assert.equal(scaffolded.id, 'my-widget');
  assert.deepEqual(scaffolded.files.slice().sort(), ['README.md', 'index.html', 'manifest.json', 'view.js']);
  for (const f of scaffolded.files) assert.ok(fs.existsSync(path.join(scaffolded.dir, f)), f);
  let vr = validatePluginDir(scaffolded.dir);
  assert.equal(vr.ok, true);
  assert.equal(vr.status, 'ok');
  assert.equal(vr.id, 'my-widget');
  assert.equal(vr.manifest.apiVersion, 1);
  assert.ok(Array.isArray(vr.manifest.permissions));

  assert.throws(() => scaffoldPlugin(pluginsDir, 'Bad'), /invalid plugin id/);
  assert.throws(() => scaffoldPlugin(pluginsDir, 'my-widget'), /already exists/);

  // missing main
  const noMain = path.join(pluginsDir, 'no-main');
  fs.mkdirSync(noMain);
  fs.writeFileSync(path.join(noMain, 'manifest.json'), JSON.stringify({ ...valid, id: 'no-main' }), 'utf8');
  vr = validatePluginDir(noMain);
  assert.equal(vr.ok, false);
  assert.ok(vr.errors.some((e) => e.field === 'main' && e.code === 'not_found'));

  // manifest > 16KB
  const huge = path.join(pluginsDir, 'huge');
  fs.mkdirSync(huge);
  fs.writeFileSync(path.join(huge, 'manifest.json'), JSON.stringify({ ...valid, id: 'huge', description: 'x'.repeat(17 * 1024) }), 'utf8');
  vr = validatePluginDir(huge);
  assert.equal(vr.ok, false);
  assert.ok(vr.errors.some((e) => e.code === 'too_large'));

  // invalid JSON manifest
  const broken = path.join(pluginsDir, 'broken');
  fs.mkdirSync(broken);
  fs.writeFileSync(path.join(broken, 'manifest.json'), '{nope', 'utf8');
  vr = validatePluginDir(broken);
  assert.equal(vr.ok, false);
  assert.ok(vr.errors.some((e) => e.code === 'invalid_json'));

  // directory name mismatch is reported by listPlugins
  const mismatch = path.join(pluginsDir, 'wrong-dir');
  fs.mkdirSync(mismatch);
  fs.writeFileSync(path.join(mismatch, 'manifest.json'), JSON.stringify({ ...valid, id: 'other-id' }), 'utf8');
  fs.writeFileSync(path.join(mismatch, 'index.html'), '<p>x</p>', 'utf8');

  const list = listPlugins({ pluginsDir, dataDir: dir });
  const byId = Object.fromEntries(list.plugins.map((p) => [p.id, p]));
  assert.equal(byId['my-widget'].status, 'ok');
  assert.equal(byId['my-widget'].enabled, true);
  assert.equal(byId['no-main'].status, 'error');
  assert.equal(byId['huge'].status, 'error');
  assert.equal(byId['broken'].status, 'error');
  assert.equal(byId['wrong-dir'].status, 'error');
  assert.ok(byId['wrong-dir'].errors.some((e) => e.code === 'dir_mismatch'));

  // missing plugins dir -> empty list
  assert.deepEqual(listPlugins({ pluginsDir: path.join(dir, 'nope'), dataDir: dir }), { plugins: [] });
});

// ---------------------------------------------------------------------------
// 13. CLI wiring: `bridge plugins ...` and `bridge serve --port 0` process smoke
// ---------------------------------------------------------------------------

test('CLI: bridge plugins list/validate/scaffold/enable/disable; bridge serve spawns and serves /api/health', async () => {
  const dir = freshData();
  const runCapture = async (argv) => {
    const out = [];
    const err = [];
    const res = await run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t) });
    return { res, out: out.join(''), err: err.join('') };
  };

  let r = await runCapture(['plugins', 'list', '--dir', dir, '--json']);
  assert.equal(r.res.code, 0);
  assert.deepEqual(JSON.parse(r.out), { plugins: [] });

  r = await runCapture(['plugins', 'scaffold', 'cli-widget', '--dir', dir, '--json']);
  assert.equal(r.res.code, 0);
  assert.equal(JSON.parse(r.out).id, 'cli-widget');

  r = await runCapture(['plugins', 'validate', 'cli-widget', '--dir', dir, '--json']);
  assert.equal(r.res.code, 0);
  assert.equal(JSON.parse(r.out).ok, true);

  r = await runCapture(['plugins', 'disable', 'cli-widget', '--dir', dir, '--json']);
  assert.equal(r.res.code, 0);
  assert.equal(JSON.parse(r.out).enabled, false);
  r = await runCapture(['plugins', 'list', '--dir', dir, '--json']);
  assert.equal(JSON.parse(r.out).plugins[0].enabled, false);

  r = await runCapture(['plugins', 'enable', 'cli-widget', '--dir', dir, '--json']);
  assert.equal(r.res.code, 0);
  assert.equal(JSON.parse(r.out).enabled, true);

  r = await runCapture(['plugins', 'enable', 'ghost', '--dir', dir, '--json']);
  assert.equal(r.res.ok, false);
  assert.equal(r.res.code, 4);
  assert.equal(r.res.errorCode, 'E_NOT_FOUND');

  r = await runCapture(['plugins', 'nonsense', '--dir', dir, '--json']);
  assert.equal(r.res.ok, false);
  assert.equal(r.res.code, 1);
  assert.equal(r.res.errorCode, 'E_USAGE');

  // invalid manifest -> exit 1 with details (field-level errors)
  const badDir = path.join(dir, 'plugins', 'bad-one');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'manifest.json'), JSON.stringify({ id: 'bad-one', name: 'Bad', version: '1.0.0', apiVersion: 1, main: 'missing.html' }), 'utf8');
  r = await runCapture(['plugins', 'validate', 'bad-one', '--dir', dir, '--json']);
  assert.equal(r.res.ok, false);
  assert.equal(r.res.code, 1);
  assert.equal(r.res.errorCode, 'E_VALIDATION');
  const errJson = JSON.parse(r.out);
  assert.ok(errJson.error.details.some((e) => e.field === 'main' && e.code === 'not_found'));

  r = await runCapture(['plugins', '--help']);
  assert.equal(r.res.code, 0);
  assert.match(r.out, /plugins list \| validate/);
  r = await runCapture(['help', 'serve']);
  assert.equal(r.res.code, 0);
  assert.match(r.out, /--plugins-dir/);
  r = await runCapture(['help', '--all']);
  assert.match(r.out, /plugins list \| validate/);

  // serve CLI: ephemeral port, in-process spawned child
  const child = spawn(process.execPath, [BIN, 'serve', '--dir', dir, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`serve did not print its URL in time; output: ${buf}`)), 15000);
      child.stdout.on('data', (chunk) => {
        buf += String(chunk);
        const m = /agent-bridge serve: (http:\/\/127\.0\.0\.1:\d+)/.exec(buf);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
      child.stderr.on('data', (chunk) => { buf += String(chunk); });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`serve exited early (${code}): ${buf}`)); });
    });
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);

    const health = await fetch(`${url}/api/health`);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(body.version, PKG.version);

    const plugins = await (await fetch(`${url}/api/plugins`)).json();
    assert.ok(plugins.plugins.some((p) => p.id === 'cli-widget' && p.status === 'ok' && p.enabled === true));

    // default web root: either built SPA or the "not built" hint (both are 200)
    const root = await fetch(`${url}/`);
    assert.equal(root.status, 200);
    assert.match(root.headers.get('content-type'), /text\/plain|text\/html/);
  } finally {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const t = setTimeout(resolve, 3000);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }
});

// 14. fresh machine: `bridge serve` (what the desktop app spawns) creates a missing data dir
test('serve auto-initializes a missing data dir (desktop app first launch)', async () => {
  const dir = path.join(os.tmpdir(), `ab-fresh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  assert.equal(fs.existsSync(dir), false);
  const child = spawn(process.execPath, [BIN, 'serve', '--dir', dir, '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const url = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`serve did not print its URL in time; output: ${buf}`)), 15000);
      child.stdout.on('data', (chunk) => {
        buf += String(chunk);
        const m = /agent-bridge serve: (http:\/\/127\.0\.0\.1:\d+)/.exec(buf);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
      child.stderr.on('data', (chunk) => { buf += String(chunk); });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`serve exited early (${code}): ${buf}`)); });
    });
    const health = await fetch(`${url}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(fs.existsSync(path.join(dir, 'agents.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'mail.jsonl')), true);
    assert.equal(fs.existsSync(path.join(dir, 'reads.jsonl')), true);
    assert.equal(fs.existsSync(path.join(dir, 'perms.jsonl')), true);
  } finally {
    child.kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const t = setTimeout(resolve, 3000);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
