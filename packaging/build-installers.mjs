#!/usr/bin/env node
/**
 * packaging/build-installers.mjs — builds the two standalone Windows installers:
 *
 *   dist/agent-bridge-cli-0.3.0-setup.exe   (CLI edition; adds `bridge` to user PATH)
 *   dist/agent-bridge-gui-0.3.0-setup.exe   (GUI edition; real desktop app window)
 *
 * Both are single-file Node SEA executables (no Node/Rust/NSIS needed on the
 * target machine): the embedded payload contains a standalone `bridge.exe`
 * (Node SEA of bin/bridge.mjs), web/dist, plugin SDK, reference plugins,
 * launcher/uninstaller and an HTML install wizard served on 127.0.0.1.
 *
 * The GUI edition additionally embeds an Electron runtime (downloaded once and
 * cached under build/electron/) as `<installDir>/gui/`:
 *   gui/agent-bridge-gui.exe            (Electron, own icon + version info)
 *   gui/resources/app/{main.cjs,...}    (desktop shell: starts/reuses bridge.exe serve,
 *                                        then loads http://127.0.0.1:<port>/ in its own window)
 *
 * Requirements (build machine only): Node 22 + web/node_modules (esbuild,
 * postject, resedit, pe-library). Run from the repo root:
 *   node packaging/build-installers.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const WEB = path.join(ROOT, 'web');
const BUILD = path.join(ROOT, 'build');
const SEA_DIR = path.join(BUILD, 'sea');
const INST_DIR = path.join(BUILD, 'installer');
const GZ_DIR = path.join(INST_DIR, 'gz');
const DIST = path.join(ROOT, 'dist');
const ELECTRON_VERSION = '37.0.0';
const ELECTRON_DIR = path.join(BUILD, 'electron');
const ELECTRON_ZIP = path.join(ELECTRON_DIR, `electron-v${ELECTRON_VERSION}-win32-x64.zip`);
const ELECTRON_DIST = path.join(ELECTRON_DIR, 'dist');
const GUI_APP_DIR = path.join(SEA_DIR, 'gui-app');
const TAR_EXE = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe');

const APP_VERSION = '0.3.0';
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
/* 2) Bundle + SEA-build bridge.exe (standalone CLI/runtime)           */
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

/* ------------------------------------------------------------------ */
/* 3) Desktop shell (GUI edition): Electron runtime + app files        */
/* ------------------------------------------------------------------ */
async function ensureElectronZip() {
  mkdirp(ELECTRON_DIR);
  if (fs.existsSync(ELECTRON_ZIP) && fs.statSync(ELECTRON_ZIP).size > 100 * 1048576) {
    log(`using cached ${path.basename(ELECTRON_ZIP)} (${(fs.statSync(ELECTRON_ZIP).size / 1048576).toFixed(1)} MB)`);
    return;
  }
  const urls = [
    `https://npmmirror.com/mirrors/electron/${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-win32-x64.zip`,
    `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-win32-x64.zip`,
  ];
  let lastErr = '';
  for (const u of urls) {
    try {
      log(`downloading ${u} ...`);
      const res = await fetch(u, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100 * 1048576) throw new Error(`unexpected size ${buf.length}`);
      fs.writeFileSync(ELECTRON_ZIP, buf);
      log(`downloaded electron ${ELECTRON_VERSION} (${(buf.length / 1048576).toFixed(1)} MB)`);
      return;
    } catch (e) {
      lastErr = String((e && e.message) || e);
      log(`download failed: ${lastErr}`);
    }
  }
  throw new Error(`could not download Electron ${ELECTRON_VERSION} win32-x64 zip (${lastErr})`);
}

// Rewrite the Electron executable's icon + version resources (pure JS via resedit).
function patchGuiExeResources(exePath, icoPath) {
  const req = createRequire(path.join(WEB, 'package.json'));
  const PELibrary = req('pe-library');
  const ResEdit = req('resedit');
  const exe = PELibrary.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = PELibrary.NtExecutableResource.from(exe);
  const ver = APP_VERSION.split('.').map((n) => Number(n) || 0);
  let iconsChanged = 0;
  let versionsChanged = 0;

  const icoData = fs.readFileSync(icoPath);
  const iconFile = ResEdit.Data.IconFile.from(icoData);
  const iconItems = iconFile.icons.map((item) => item.data);
  for (const group of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, iconItems);
    iconsChanged++;
  }
  for (const vi of ResEdit.Resource.VersionInfo.fromEntries(res.entries)) {
    const langs = typeof vi.getAvailableLanguages === 'function' ? vi.getAvailableLanguages() : [];
    const lang = langs && langs.length ? langs[0] : { lang: 1033, codepage: 1200 };
    const langId = lang.lang || 1033;
    vi.setFileVersion(ver[0], ver[1], ver[2] || 0, 0, langId);
    vi.setProductVersion(ver[0], ver[1], ver[2] || 0, 0, langId);
    vi.setStringValues(lang, {
      CompanyName: 'agent-bridge',
      FileDescription: 'Agent Bridge',
      ProductName: 'Agent Bridge',
      LegalCopyright: 'MIT License',
      OriginalFilename: 'agent-bridge-gui.exe',
      InternalName: 'agent-bridge-gui',
    });
    vi.outputToResourceEntries(res.entries);
    versionsChanged++;
  }
  res.outputResource(exe);
  const out = Buffer.from(exe.generate());
  if (out[0] !== 0x4d || out[1] !== 0x5a) throw new Error('patched exe is not a PE file');
  fs.writeFileSync(exePath, out);
  log(`patched ${path.basename(exePath)} resources (${iconsChanged} icon group(s), ${versionsChanged} version info)`);
}

async function assembleGuiApp() {
  await ensureElectronZip();
  rmrf(ELECTRON_DIST);
  mkdirp(ELECTRON_DIST);
  log('extracting Electron runtime ...');
  const r = spawnSync(TAR_EXE, ['-xf', ELECTRON_ZIP, '-C', ELECTRON_DIST], { stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
    throw new Error('failed to extract Electron zip with ' + TAR_EXE);
  }

  rmrf(GUI_APP_DIR);
  mkdirp(GUI_APP_DIR);
  const KEEP_LOCALES = new Set(['en-US.pak', 'zh-CN.pak']);
  // Copy Electron dist -> gui-app, pruning unneeded files and renaming the main exe.
  const walk = (srcDir, destDir) => {
    for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const src = path.join(srcDir, ent.name);
      const rel = relPosix(src, ELECTRON_DIST);
      const dest = path.join(destDir, ent.name);
      if (ent.isDirectory()) {
        if (rel === 'resources') { mkdirp(dest); continue; } // app files added below
        mkdirp(dest);
        walk(src, dest);
      } else if (ent.isFile()) {
        if (rel === 'licenses.chromium.html' || rel === 'LICENSES.chromium.html') continue;
        if (rel === 'electron.exe') { fs.copyFileSync(src, path.join(destDir, 'agent-bridge-gui.exe')); continue; }
        if (rel.startsWith('locales/')) {
          const loc = path.basename(rel);
          if (loc !== 'locales' && !KEEP_LOCALES.has(loc)) continue;
        }
        fs.copyFileSync(src, dest);
      }
    }
  };
  walk(ELECTRON_DIST, GUI_APP_DIR);

  // resources/app: desktop shell + assets
  const appDir = path.join(GUI_APP_DIR, 'resources', 'app');
  mkdirp(path.join(appDir, 'assets'));
  const shellDir = path.join(HERE, 'gui-electron');
  for (const f of ['main.cjs', 'preload.cjs', 'splash.html', 'error.html']) {
    fs.copyFileSync(path.join(shellDir, f), path.join(appDir, f));
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(shellDir, 'package.json'), 'utf8'));
  pkg.version = APP_VERSION;
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  fs.copyFileSync(path.join(HERE, 'assets', 'icon.ico'), path.join(appDir, 'assets', 'icon.ico'));
  fs.copyFileSync(path.join(HERE, 'assets', 'icon.png'), path.join(appDir, 'assets', 'icon.png'));

  const guiExe = path.join(GUI_APP_DIR, 'agent-bridge-gui.exe');
  patchGuiExeResources(guiExe, path.join(HERE, 'assets', 'icon.ico'));

  let total = 0, count = 0;
  for (const f of walkFiles(GUI_APP_DIR)) { total += fs.statSync(f).size; count++; }
  log(`desktop shell ready: ${count} files, ${(total / 1048576).toFixed(0)} MB (Electron ${ELECTRON_VERSION})`);
  return guiExe;
}

const guiExe = await assembleGuiApp();

/* ------------------------------------------------------------------ */
/* 4) Collect + gzip payload                                           */
/* ------------------------------------------------------------------ */
rmrf(GZ_DIR); mkdirp(GZ_DIR);
let gzSeq = 0;
function addGz(assets, logicalKey, absPath) {
  const data = fs.readFileSync(absPath);
  const gz = zlib.gzipSync(data, { level: 6 });
  const safe = logicalKey.replace(/[^A-Za-z0-9._-]/g, '_');
  const out = path.join(GZ_DIR, `${String(gzSeq++).padStart(3, '0')}_${safe}.gz`);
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
add('payload/uninstall.ps1', path.join(HERE, 'launcher', 'uninstall.ps1'));
add('payload/uninstall.cmd', path.join(HERE, 'launcher', 'uninstall.cmd'));
const guiFiles = walkFiles(GUI_APP_DIR);
for (const f of guiFiles) add('payload/gui/' + relPosix(f, GUI_APP_DIR), f);
// wizard stays plain text (served directly by the installer HTTP server)
const wizardPath = path.join(HERE, 'installer', 'wizard.html');
assets['installer/wizard.html'] = wizardPath;
log(`payload: ${Object.keys(assets).length} assets, raw ${(rawBytes / 1048576).toFixed(1)} MB -> gz ${(gzBytes / 1048576).toFixed(1)} MB`);

// GUI-only assets are only embedded into the GUI installer (keeps the CLI installer small).
const cliAssets = {};
for (const [k, v] of Object.entries(assets)) {
  if (k.startsWith('payload/gui/')) continue;
  cliAssets[k] = v;
}

/* ------------------------------------------------------------------ */
/* 5) Build installer exes (one per edition)                           */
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
    assets: edition === 'gui' ? assets : cliAssets,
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
/* 6) Dist metadata                                                    */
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
  `agent-bridge-gui-${APP_VERSION}-setup.exe   GUI edition   — installs the desktop app (Electron window, own icon, desktop/Start Menu shortcuts) + CLI runtime`,
  '',
  'Both are single-file installers (no admin rights, no Node/Rust needed on the target machine).',
  'Double-click an installer: the GUI installer opens its own setup window (native Electron window, local port);',
  'the CLI installer opens the same wizard in your default browser (127.0.0.1, ephemeral port).',
  'The desktop app window is NOT a browser tab: it runs in its own Electron window with its own taskbar entry/icon.',
  'Shared data folder: %LOCALAPPDATA%\\agent-bridge\\data',
  'Uninstall: Windows Settings → Apps, or <install dir>\\uninstall.cmd',
  '',
].join('\n'));
log('done. Outputs in dist/:');
for (const f of fs.readdirSync(DIST)) log('  dist/' + f);
