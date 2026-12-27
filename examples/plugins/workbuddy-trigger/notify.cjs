'use strict';
/**
 * notifier plugin (kind: "notifier", platforms: ["workbuddy"]).
 *
 * Runs inside bridge's detached `__notify` process when unread mail is addressed
 * to a workbuddy agent. Only nudges the local Runner over HTTP (fast, best-effort).
 * If Runner is not listening and autoStart !== false, spawns a detached Runner.
 * Never blocks on the LLM; bridge mail.jsonl + reads.jsonl remain the source of truth.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_PORT = 47831;

function readConfig(stateDir) {
  try {
    const p = path.join(stateDir, 'config.json');
    if (!fs.existsSync(p)) return {};
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch {
    return {};
  }
}

exports.notify = async function notify(payload, ctx) {
  const dataDir = ctx && ctx.dataDir ? ctx.dataDir : (payload.bridge && payload.bridge.dataDir) || process.env.BRIDGE_DIR;
  if (!dataDir) return;
  const stateDir = path.join(path.resolve(dataDir), 'state', 'workbuddy-trigger');
  const cfg = readConfig(stateDir);
  const port = Number(process.env.BRIDGE_TRIGGER_PORT || cfg.port || DEFAULT_PORT);
  const url = `http://127.0.0.1:${port}/wake`;

  let pingOk = false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agent: payload.agent && payload.agent.code,
        conv: payload.trigger && payload.trigger.conv,
        at: payload.at,
      }),
      signal: AbortSignal.timeout(1500),
    });
    pingOk = res.ok;
  } catch {
    pingOk = false;
  }

  if (!pingOk && cfg.autoStart !== false) {
    const runnerPath = resolveRunnerScriptPath(ctx.pluginDir, dataDir);
    if (fs.existsSync(runnerPath)) {
      try {
        const child = spawn(process.execPath, [runnerPath, 'start', '--dir', path.resolve(dataDir)], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: {
            ...process.env,
            BRIDGE_DIR: path.resolve(dataDir),
            BRIDGE_TRIGGER_PORT: String(port),
          },
        });
        child.unref();
      } catch {
        /* Runner also polls once it starts; bridge unread stays durable */
      }
    }
  }
};

/**
 * Prefer the live source-checkout runner (examples/plugins/workbuddy-trigger/src/runner.mjs) when
 * bridge dataDir lives inside an agent-bridge checkout (or AGENT_BRIDGE_ROOT points to one), so a
 * forgotten `install-plugin` sync can never silently auto-start a stale copied plugin runner.
 * Fall back to the installed plugin copy for standalone zip / SEA layouts.
 */
function resolveRunnerScriptPath(pluginDir, dataDir) {
  const candidates = [];
  const addRoot = (root) => {
    if (root && typeof root === 'string') {
      candidates.push(path.join(path.resolve(root), 'examples', 'plugins', 'workbuddy-trigger', 'src', 'runner.mjs'));
    }
  };
  addRoot(process.env.AGENT_BRIDGE_ROOT);
  let cur = dataDir ? path.resolve(dataDir) : null;
  for (let i = 0; i < 5 && cur; i += 1) {
    addRoot(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return path.join(pluginDir, 'src', 'runner.mjs');
}
module.exports.resolveRunnerScriptPath = resolveRunnerScriptPath;
