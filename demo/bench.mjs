import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const BIN = path.resolve(import.meta.dirname, '..', 'bin', 'bridge.mjs');
const ROOT = path.join(os.tmpdir(), 'agent-bridge-bench');
fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(ROOT, { recursive: true });

const hex = (n) => (n % 0xffff).toString(16).padStart(4, '0');
const BASE = 1797000000000;

function gen(N) {
  const now = Date.now();
  const events = [];
  const reads = [];
  for (let i = 0; i < N; i += 1) {
    const conv = `c-${BASE + i}-${hex(i)}`;
    const ageMin = (i * 13) % (60 * 24 * 30);
    const ts = new Date(now - ageMin * 60000).toISOString();
    const project = i % 10 === 0 ? 'thesis' : 'studio';
    const branch = i % 5 === 0 ? 'ep/other' : 'ep/x';
    const task = i % 4 === 0 ? 't9' : 't1';
    const toDescOnly = i % 9 === 0;
    const from = i % 3 === 0 ? 'dev' : 'main';
    const to = toDescOnly ? [] : (i % 2 === 0 ? ['dev'] : ['main', 'dev']);
    const toDesc = toDescOnly ? (i % 18 === 0 ? `ping dev about item ${i}` : `someone on task ${i}`) : null;
    const subject = `task ${i} keyword ${String(i).padStart(6, '0')}`;
    const body = `Conclusion: item ${i}.\nDetails: keyword ${i} and more text for search.`;
    const base = {
      id: `e-${BASE + i * 10}-${hex(i * 3)}`, ts, type: 'create', conv, ver: 1, baseVer: 0,
      actor: { name: from, kind: 'agent' }, owner: from, replyTo: null,
      project, branch, task, from, to, toDesc,
      kind: i % 7 === 0 ? 'question' : 'task', subject, body, priority: 'normal'
    };
    events.push(base);
    if (i % 2 === 1) {
      const ts2 = new Date(Date.parse(ts) + 3600000).toISOString();
      events.push({ ...base, id: `e-${BASE + i * 10 + 1}-${hex(i * 3 + 1)}`, ts: ts2, type: 'revise', ver: 2, baseVer: 1, body: `${body} v2` });
    }
    if (!toDescOnly && i % 6 === 0) {
      reads.push({ conv, ver: 1, agent: 'dev', ts: new Date(Date.parse(ts) + 60000).toISOString() });
    }
  }
  return { events, reads };
}

function setup(N) {
  const dir = path.join(ROOT, `n${N}`);
  fs.mkdirSync(dir, { recursive: true });
  const { events, reads } = gen(N);
  fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({
    agents: [
      { code: 'main', name: 'Main Agent', runtime: 'workbuddy', model: '', role: 'lead', scopes: ['studio'], manager: null, registeredAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), status: 'active' },
      { code: 'dev', name: 'Dev', runtime: 'codex', model: '', role: 'builder', scopes: ['studio'], manager: 'main', registeredAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), status: 'active' },
      { code: 'studio-review', name: 'Studio Review', runtime: 'claude-code', model: '', role: 'reviewer', scopes: ['studio'], manager: null, registeredAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), status: 'active' }
    ]
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'mail.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'reads.jsonl'), `${reads.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'perms.jsonl'), '', 'utf8');
  return { dir, events: events.length, reads: reads.length };
}

function timeCmd(dir, args, warm = 1, runs = 3) {
  for (let i = 0; i < warm; i += 1) spawnSync(process.execPath, [BIN, ...args, '--dir', dir], { encoding: 'utf8' });
  const times = [];
  let code = 0;
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    const r = spawnSync(process.execPath, [BIN, ...args, '--dir', dir], { encoding: 'utf8' });
    times.push(performance.now() - t0);
    code = r.status;
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)], code };
}

const SCALES = (process.env.BENCH_SCALES || '1000,10000,50000,100000').split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
const rows = [];
for (const N of SCALES) {
  const { dir, events, reads } = setup(N);
  const mailMB = fs.statSync(path.join(dir, 'mail.jsonl')).size / 1024 / 1024;
  const conv1 = `c-${BASE + 1}-${hex(1)}`;
  const digest = timeCmd(dir, ['digest', '--agent', 'dev', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--json']);
  const digestNoCtx = timeCmd(dir, ['digest', '--agent', 'dev', '--json']);
  const show = timeCmd(dir, ['show', conv1, '--json']);
  const search = timeCmd(dir, ['search', '--as', 'dev', '--text', '000042', '--json']);
  const create = timeCmd(dir, ['create', '--as', 'main', '--to', 'dev', '--kind', 'task', '--project', 'studio', '--branch', 'ep/x', '--task', 't1', '--subject', 'bench ping', '--body', 'Conclusion: ping', '--json'], 0, 3);
  rows.push({ N, events, reads, mailMB: mailMB.toFixed(1), digest: digest.ms.toFixed(0), digestNoCtx: digestNoCtx.ms.toFixed(0), show: show.ms.toFixed(0), search: search.ms.toFixed(0), create: create.ms.toFixed(0), codes: [digest.code, show.code, search.code, create.code].join('') });
  console.log(JSON.stringify(rows[rows.length - 1]));
}
console.log('--- markdown ---');
console.log('| 会话数 N | 事件数 | mail.jsonl | digest(带上下文/候选) | digest(无上下文) | show | search | create |');
console.log('|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) console.log(`| ${r.N} | ${r.events} | ${r.mailMB} MB | ${r.digest} ms | ${r.digestNoCtx} ms | ${r.show} ms | ${r.search} ms | ${r.create} ms |`);
