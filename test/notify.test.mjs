import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { core } from '../bin/bridge.mjs';
import { validateManifest, setPluginEnabled, listPlugins } from '../bin/plugins.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const EXAMPLE = path.join(ROOT, 'examples', 'plugins', 'platform-reminder');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-notify-'));
}

function setup() {
  const dir = tmp();
  core.coreInit(dir);
  core.coreRegister(dir, { code: 'sender', name: 'Sender', role: 'lead', platform: 'workbuddy' });
  core.coreRegister(dir, { code: 'codexer', name: 'Codex Dev', role: 'builder', platform: 'codex' });
  core.coreRegister(dir, { code: 'clauder', name: 'Claude Reviewer', role: 'reviewer', platform: 'claude-code' });
  return dir;
}

function installExample(dir, id = 'platform-reminder') {
  const dest = path.join(dir, 'plugins', id);
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(path.join(EXAMPLE, 'manifest.json'), path.join(dest, 'manifest.json'));
  fs.copyFileSync(path.join(EXAMPLE, 'notify.cjs'), path.join(dest, 'notify.cjs'));
  return dest;
}

function mk(dir, opts = {}) {
  return core.coreCreate(dir, {
    from: 'sender',
    to: ['codexer'],
    kind: 'task',
    project: 'proj',
    branch: 'main',
    task: 't1',
    subject: 'hello codex',
    body: '结论：ok\n\n细节：please handle',
    ...opts,
  });
}

function readLog(dir) {
  const p = path.join(dir, 'notify.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

async function waitFor(fn, ms = 8000, label = 'condition') {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('notifier plugin: reminder written for matching agents (entry mode), per-platform files', async () => {
  const dir = setup();
  installExample(dir);
  const ev = mk(dir, { to: ['codexer', 'clauder'] });
  const entries = await waitFor(() => {
    const all = readLog(dir);
    return all.length >= 2 ? all : null;
  }, 8000, 'notify log');
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => e.plugin === 'platform-reminder' && e.ok === true));
  const byAgent = Object.fromEntries(entries.map((e) => [e.agent, e]));
  assert.equal(byAgent.codexer.platform, 'codex');
  assert.equal(byAgent.clauder.platform, 'claude-code');
  assert.equal(byAgent.codexer.unread, 1);
  assert.equal(byAgent.codexer.trigger.conv, ev.conv);
  assert.equal(byAgent.codexer.trigger.type, 'create');

  const codexFile = path.join(dir, 'state', 'reminders', 'codex', 'codexer.json');
  const doc = JSON.parse(fs.readFileSync(codexFile, 'utf8'));
  assert.equal(doc.platform, 'codex');
  assert.equal(doc.agent.code, 'codexer');
  assert.equal(doc.unreadCount, 1);
  assert.equal(doc.conversations[0].conv, ev.conv);
  assert.match(doc.conversations[0].bodyPreview, /结论：ok/);
  assert.ok(fs.existsSync(path.join(dir, 'state', 'reminders', 'claude-code', 'clauder.json')));
  // sender (workbuddy) is not a recipient → no reminder for it
  assert.equal(fs.existsSync(path.join(dir, 'state', 'reminders', 'workbuddy', 'sender.json')), false);
});

test('notifier plugin: revise triggers a reminder with trigger.type=revise', async () => {
  const dir = setup();
  installExample(dir);
  const ev = mk(dir);
  await waitFor(() => readLog(dir).length >= 1, 8000, 'first notification');
  const before = readLog(dir).length;
  core.coreRevise(dir, { actor: 'sender', conv: ev.conv, baseVer: 1, patch: { subject: 'updated subject' } });
  const entries = await waitFor(() => {
    const all = readLog(dir);
    return all.length > before ? all : null;
  }, 8000, 'revise notification');
  const last = entries[entries.length - 1];
  assert.equal(last.trigger.type, 'revise');
  assert.equal(last.agent, 'codexer');
  assert.equal(last.ok, true);
  const doc = JSON.parse(fs.readFileSync(path.join(dir, 'state', 'reminders', 'codex', 'codexer.json'), 'utf8'));
  assert.equal(doc.conversations[0].subject, 'updated subject');
});

test('notifier plugin: platform-specific command plugin runs only for its platform (stdin payload + env)', async () => {
  const dir = setup();
  // a codex-only command notifier
  const pdir = path.join(dir, 'plugins', 'codex-hook');
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, 'capture.cjs'), [
    "'use strict';",
    "const fs = require('node:fs'); const path = require('node:path');",
    "let raw = '';",
    "process.stdin.on('data', (c) => { raw += String(c); });",
    "process.stdin.on('end', () => {",
    "  const out = { stdin: JSON.parse(raw), env: { platform: process.env.BRIDGE_PLATFORM, agent: process.env.BRIDGE_AGENT, unread: process.env.BRIDGE_UNREAD, hasJson: typeof process.env.BRIDGE_NOTIFY_JSON === 'string' } };",
    "  fs.writeFileSync(path.join(process.env.BRIDGE_PLUGIN_DIR, 'captured.json'), JSON.stringify(out));",
    "});",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(pdir, 'manifest.json'), JSON.stringify({
    id: 'codex-hook', name: 'Codex hook', version: '1.0.0', apiVersion: 1, kind: 'notifier',
    platforms: ['codex'],
    command: `"${process.execPath}" "{pluginDir}/capture.cjs"`,
  }, null, 2));

  const ev = mk(dir, { to: ['codexer', 'clauder'] });
  const entries = await waitFor(() => {
    const all = readLog(dir);
    return all.length >= 1 ? all : null;
  }, 8000, 'command notifier log');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].plugin, 'codex-hook');
  assert.equal(entries[0].agent, 'codexer');
  assert.equal(entries[0].platform, 'codex');
  assert.equal(entries[0].ok, true);
  const captured = JSON.parse(fs.readFileSync(path.join(pdir, 'captured.json'), 'utf8'));
  assert.equal(captured.env.platform, 'codex');
  assert.equal(captured.env.agent, 'codexer');
  assert.equal(captured.env.unread, '1');
  assert.equal(captured.env.hasJson, true);
  assert.equal(captured.stdin.event, 'unread-reminder');
  assert.equal(captured.stdin.trigger.conv, ev.conv);
  assert.equal(captured.stdin.conversations[0].subject, 'hello codex');
  // clauder is on claude-code → the codex-only plugin must not run for it
  assert.equal(readLog(dir).filter((e) => e.agent === 'clauder').length, 0);
});

test('notifier plugin: disabled notifier is skipped; ALL broadcast notifies active non-sender agents', async () => {
  const dir = setup();
  const pdir = installExample(dir);
  const disabled = mk(dir, { to: ['clauder'] });
  await waitFor(() => readLog(dir).length >= 1, 8000, 'first notification');
  assert.equal(readLog(dir).length, 1);
  setPluginEnabled(dir, 'platform-reminder', false);
  const after = readLog(dir).length;
  mk(dir, { to: ['clauder'], subject: 'while disabled' });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(readLog(dir).length, after, 'disabled notifier must not run');
  // re-enable and broadcast to ALL
  setPluginEnabled(dir, 'platform-reminder', true);
  const all = mk(dir, { to: ['ALL'], subject: 'broadcast' });
  const entries = await waitFor(() => {
    const l = readLog(dir);
    return l.length >= after + 2 ? l.slice(after) : null;
  }, 8000, 'broadcast notifications');
  assert.deepEqual(entries.map((e) => e.agent).sort(), ['clauder', 'codexer']);
  assert.ok(entries.every((e) => e.trigger.conv === all.conv));
  assert.ok(fs.existsSync(path.join(pdir, 'manifest.json')));
  assert.ok(disabled && disabled.conv);
});

test('notifier manifest validation: platforms + entry/command required; view plugins still need main', () => {
  const base = { id: 'n1', name: 'N1', version: '1.0.0', apiVersion: 1, kind: 'notifier' };
  let r = validateManifest(base);
  assert.equal(r.ok, false);
  const fields = r.errors.map((e) => e.field);
  assert.ok(fields.includes('platforms'));
  assert.ok(fields.includes('entry'));
  assert.ok(!fields.includes('main'), 'notifier plugins must not be asked for main');
  r = validateManifest({ ...base, platforms: ['Bad Platform'], entry: 'notify.cjs' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.field === 'platforms' && e.code === 'invalid'));
  r = validateManifest({ ...base, platforms: ['*'], command: 'echo hi' });
  assert.equal(r.ok, true);
  r = validateManifest({ ...base, platforms: ['codex', 'workbuddy'], entry: 'notify.cjs' });
  assert.equal(r.ok, true);
  // kind defaults to view and still requires main
  r = validateManifest({ id: 'v1', name: 'V1', version: '1.0.0', apiVersion: 1 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.field === 'main' && e.code === 'required'));
  // listPlugins summarizes the example notifier
  const dir = setup();
  installExample(dir);
  const { plugins } = listPlugins({ pluginsDir: path.join(dir, 'plugins'), dataDir: dir });
  const p = plugins.find((x) => x.id === 'platform-reminder');
  assert.equal(p.kind, 'notifier');
  assert.deepEqual(p.platforms, ['*']);
  assert.equal(p.entry, 'notify.cjs');
  assert.equal(p.status, 'ok');
});
