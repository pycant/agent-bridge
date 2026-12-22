#!/usr/bin/env node
/**
 * packaging/build-installers.mjs — builds the two standalone Windows installers:
 *
 *   dist/agent-bridge-cli-1.0.0-setup.exe   (CLI edition; adds `bridge` to user PATH)
 *   dist/agent-bridge-gui-1.0.0-setup.exe   (GUI edition; desktop/Start Menu launcher)
 *
 * Both are single-file Node SEA executables (no Node/Rust/NSIS needed on the
 * target machine): the embedded payload contains a standalone `bridge.exe`
 * (Node SEA of bin/bridge.mjs), web/dist, plugin SDK, reference plugins,
 * launcher/uninstaller and an HTML install wizard served on 127.0.0.1.
 *
 * Requirements (build machine only): Node 22 + web/node_modules (esbuild, postject).
 * Run from the repo root:  node packaging/build-installers.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web');
const BUILD = path.join(ROOT, 'build');
const SEA_DIR = path.join(BUILD, 'sea');
const INST_DIR = path.join(BUILD, 'installer');
const GZ_DIR = path.join(INST_DIR, 'gz');
const DIST = path.join(ROOT, 'dist');

const APP_VERSION = '1.0.0';
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const NODE_EXE = process.execPath;
const ESBUILD_JS = path.join(WEB, 'node_modules', 'esbuild', 'bin', 'esbuild');
const POSTJECT_JS = path.join(WEB, 'node_modules', 'postject', 'dist', 'cli.js');

function log(msg) { process.stdout.write(`[build] ${msg}\n`); }
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`command failed (${r.status}): ${cmd} ${args.join(' ')}`);
}
function rmrf(p) { fs.rmSync(p, { recursive: true, force: true }); }
function mkdirp(p) { fs.mkdirSync(p, { recursive: true }); }
function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(abs));
    else if (ent.isFile()) out.push(abs);
  }
  return out;
}
function relPosix(abs, base) { return path.relative(base, abs).split(path.sep).join('/'); }
function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

/* ------------------------------------------------------------------ */
/* 1) Build frontend                                                   */
/* ------------------------------------------------------------------ */
if (!fs.existsSync(ESBUILD_JS)) throw new Error('web/node_modules missing: run `npm install` in web/ first');
if (!fs.existsSync(POSTJECT_JS)) throw new Error('postject missing: run `npm install -D postject` in web/ first');
log('building web/dist ...');
run('npm', ['run', 'build'], { cwd: WEB, shell: true });
if (!fs.existsSync(path.join(WEB, 'dist', 'index.html'))) throw new Error('web/dist/index.html missing after build');

/* ------------------------------------------------------------------ */
/* 2) Bundle + SEA-build bridge.exe (standalone CLI/GUI runtime)       */
/* ------------------------------------------------------------------ */
rmrf(SEA_DIR); mkdirp(SEA_DIR);
log('bundling bin/bridge.mjs (+ serve.mjs, plugins.mjs) -> build/sea/bridge.cjs ...');
run(NODE_EXE, [
  ESBUILD_JS,
  path.join(ROOT, 'bin', 'bridge.mjs'),
  '--bundle', '--platform=node', '--format=cjs', '--target=node22',
  `--outfile=${path.join(SEA_DIR, 'bridge.cjs')}`,
  '--log-level=warning',
]);

const bridgeSeaConfig = path.join(SEA_DIR, 'sea-config.json');
fs.writeFileSync(bridgeSeaConfig, JSON.stringify({
  main: path.join(SEA_DIR, 'bridge.cjs'),
  output: path.join(SEA_DIR, 'bridge.blob'),
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
}, null, 2));
log('generating bridge SEA blob ...');
run(NODE_EXE, ['--experimental-sea-config', bridgeSeaConfig], { cwd: SEA_DIR });

const bridgeExe = path.join(SEA_DIR, 'bridge.exe');
fs.copyFileSync(NODE_EXE, bridgeExe);
log('injecting SEA blob into bridge.exe ...');
run(NODE_EXE, [POSTJECT_JS, bridgeExe, 'NODE_SEA_BLOB', path.join(SEA_DIR, 'bridge.blob'), '--sentinel-fuse', FUSE], { cwd: SEA_DIR });

// smoke test the standalone bridge.exe
{
  const r = spawnSync(bridgeExe, ['--help'], { encoding: 'utf8', env: { ...process.env, BRIDGE_DATA_DIR: path.join(BUILD, 'test-data') } });
  if (r.status !== 0 || !/First time\? register|usage: bridge/.test(r.stdout || '')) {
    throw new Error('built bridge.exe failed --help smoke test: ' + (r.stderr || r.stdout || '').slice(0, 300));
  }
  log(`bridge.exe ready (${(fs.statSync(bridgeExe).size / 1048576).toFixed(1)} MB)`);
}

// GUI edition launcher: same runtime, PE subsystem set to GUI (no console window).
// (Started as agent-bridge-gui.exe the runtime opens/reuses the local service and the UI.)
const guiExe = path.join(SEA_DIR, 'agent-bridge-gui.exe');
fs.copyFileSync(bridgeExe, guiExe);
const prevGuiSub = patchSubsystemToGui(guiExe);
log(`agent-bridge-gui.exe ready (PE subsystem ${prevGuiSub} -> 2 GUI)`);

/* ------------------------------------------------------------------ */
/* 3) Collect + gzip payload                                           */
/* ------------------------------------------------------------------ */
rmrf(GZ_DIR); mkdirp(GZ_DIR);
function addGz(assets, logicalKey, absPath) {
  const data = fs.readFileSync(absPath);
  const gz = zlib.gzipSync(data, { level: 6 });
  const safe = logicalKey.replace(/[^A-Za-z0-9._-]/g, '_');
  const out = path.join(GZ_DIR, safe + '.gz');
  fs.writeFileSync(out, gz);
  assets[logicalKey + '.gz'] = out;
  return gz.length;
}

const assets = {};
let rawBytes = 0, gzBytes = 0;
function add(logicalKey, absPath) {
  const size = fs.statSync(absPath).size;
  const gz = addGz(assets, logicalKey, absPath);
  rawBytes += size; gzBytes += gz;
}
add('payload/bridge.exe', bridgeExe);
add('payload/package.json', path.join(ROOT, 'package.json'));
for (const f of walkFiles(path.join(WEB, 'dist'))) add('payload/web/' + relPosix(f, path.join(WEB, 'dist')), f);
for (const f of walkFiles(path.join(ROOT, 'bin', 'plugin-sdk', 'v1'))) add('payload/bin/plugin-sdk/v1/' + relPosix(f, path.join(ROOT, 'bin', 'plugin-sdk', 'v1')), f);
for (const f of walkFiles(path.join(ROOT, 'examples', 'plugins'))) add('payload/examples/plugins/' + relPosix(f, path.join(ROOT, 'examples', 'plugins')), f);
add('payload/icon.ico', path.join(HERE, 'assets', 'icon.ico'));
add('payload/README.txt', path.join(HERE, 'assets', 'README.txt'));
add('payload/agent-bridge-gui.exe', guiExe);
add('payload/uninstall.ps1', path.join(HERE, 'launcher', 'uninstall.ps1'));
add('payload/uninstall.cmd', path.join(HERE, 'launcher', 'uninstall.cmd'));
// wizard stays plain text (served directly by the installer HTTP server)
const wizardPath = path.join(HERE, 'installer', 'wizard.html');
assets['installer/wizard.html'] = wizardPath;
log(`payload: ${Object.keys(assets).length} assets, raw ${(rawBytes / 1048576).toFixed(1)} MB -> gz ${(gzBytes / 1048576).toFixed(1)} MB`);

/* ------------------------------------------------------------------ */
/* 4) Build installer exes (one per edition)                           */
/* ------------------------------------------------------------------ */
function patchSubsystemToGui(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error('not a PE file');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(pe) !== 0x00004550) throw new Error('PE signature not found');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x20b && magic !== 0x10b) throw new Error('unknown optional header magic');
  const off = opt + 0x44; // Subsystem
  const before = buf.readUInt16LE(off);
  buf.writeUInt16LE(2, off); // IMAGE_SUBSYSTEM_WINDOWS_GUI
  fs.writeFileSync(exePath, buf);
  return before;
}

function buildEdition(edition) {
  log(`--- building ${edition.toUpperCase()} installer ---`);
  const edDir = path.join(INST_DIR, edition);
  rmrf(edDir); mkdirp(edDir);
  const cjs = path.join(edDir, 'installer.cjs');
  run(NODE_EXE, [
    ESBUILD_JS,
    path.join(HERE, 'installer', 'install-core.cjs'),
    '--bundle', '--platform=node', '--format=cjs', '--target=node22',
    `--outfile=${cjs}`,
    `--define:__EDITION__=${JSON.stringify(edition)}`,
    `--define:__APP_VERSION__=${JSON.stringify(APP_VERSION)}`,
    '--log-level=warning',
  ]);
  const cfgPath = path.join(edDir, 'sea-config.json');
  const cfg = {
    main: cjs,
    output: path.join(edDir, 'installer.blob'),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  log('generating installer SEA blob (may take a few seconds) ...');
  run(NODE_EXE, ['--experimental-sea-config', cfgPath], { cwd: edDir });

  const consoleExe = path.join(edDir, 'setup-console.exe');
  fs.copyFileSync(NODE_EXE, consoleExe);
  log('injecting installer blob ...');
  run(NODE_EXE, [POSTJECT_JS, consoleExe, 'NODE_SEA_BLOB', path.join(edDir, 'installer.blob'), '--sentinel-fuse', FUSE], { cwd: edDir });

  const finalExe = path.join(DIST, `agent-bridge-${edition}-${APP_VERSION}-setup.exe`);
  fs.copyFileSync(consoleExe, finalExe);
  const prevSub = patchSubsystemToGui(finalExe);
  log(`patched PE subsystem ${prevSub} -> 2 (GUI, no console window)`);
  return { finalExe, consoleExe };
}

rmrf(DIST); mkdirp(DIST);
const cli = buildEdition('cli');
const gui = buildEdition('gui');

/* ------------------------------------------------------------------ */
/* 5) Dist metadata                                                    */
/* ------------------------------------------------------------------ */
const lines = [];
for (const [name, file] of [
  [`agent-bridge-cli-${APP_VERSION}-setup.exe`, cli.finalExe],
  [`agent-bridge-gui-${APP_VERSION}-setup.exe`, gui.finalExe],
]) {
  const size = fs.statSync(file).size;
  const hash = sha256(file);
  lines.push(`${hash}  ${name}  (${(size / 1048576).toFixed(1)} MB)`);
  log(`${name}: ${(size / 1048576).toFixed(1)} MB  sha256=${hash.slice(0, 16)}...`);
}
fs.writeFileSync(path.join(DIST, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
fs.writeFileSync(path.join(DIST, 'README.txt'), [
  'agent-bridge installers',
  '=======================',
  '',
  `agent-bridge-cli-${APP_VERSION}-setup.exe   CLI edition   — installs bridge.exe + web UI + adds \`bridge\` to your user PATH`,
  `agent-bridge-gui-${APP_VERSION}-setup.exe   GUI edition   — installs desktop app (launcher, desktop/Start Menu shortcuts)`,
  '',
  'Both are single-file installers (no admin rights, no Node/Rust needed on the target machine).',
  'Double-click an installer: a local wizard opens in your browser (127.0.0.1, ephemeral port).',
  'Shared data folder: %LOCALAPPDATA%\\agent-bridge\\data',
  'Uninstall: Windows Settings → Apps, or <install dir>\\uninstall.cmd',
  '',
].join('\n'));
log('done. Outputs in dist/:');
for (const f of fs.readdirSync(DIST)) log('  dist/' + f);
