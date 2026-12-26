import fs from 'node:fs';
/**
 * Read-only status aggregator shared by:
 *   - Runner HTTP `GET /status`
 *   - Bridge HTTP `GET /api/workbuddy-trigger/status`
 *   - Management CLI `status` / `watch`
 *
 * Reads state from `<dataDir>/state/workbuddy-trigger/` on disk (so it still works when the Runner is
 * offline) and optionally probes the Runner's loopback `/health` via raw node:http (proxy-safe).
 */
import http from 'node:http';
import path from 'node:path';
import {
  loadConfig,
  readJsonSafe,
  ledgerFile,
  activityFile,
  runnerAuthFilePath,
  inspectRunnerAuth,
  routeConfig,
} from './paths.mjs';

export function probeRunnerHealth(port, timeoutMs = 450) {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: Number(port) || 47831,
      path: '/health',
      method: 'GET',
      timeout: timeoutMs,
      agent: false,
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += String(c); });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.end();
  });
}

export function derivePhase({ route, runner, activity, staleBusyMs, nowMs, headless = true }) {
  if (route.enabled === false) return 'disabled';
  if (!runner || !runner.online) return 'offline';
  const sid = route.sessionId;
  if (sid && Array.isArray(runner.activeSessions) && runner.activeSessions.includes(sid)) return 'running';
  if (headless === false) return 'hook-only';
  if (activity && activity.turnActive === true) {
    const fresh = nowMs - (Number(activity.updatedAt) || 0) < (staleBusyMs || 900000);
    if (fresh) return activity.runnerTurn === true ? 'running' : 'human-busy';
  }
  return 'idle';
}

export const PHASE_LABELS = {
  idle: '空闲就绪',
  running: '后台已激活·处理中',
  'human-busy': '桌面人工对话中·排队等待',
  'hook-only': '无头已关·发话时提醒',
  offline: 'Runner离线·暂停投递',
  disabled: '路由已停用',
};


export function readLiveBatch(stateDir, items, activeRunning = true) {
  const withBatch = items.filter((it) => it && typeof it.batchId === 'string' && /^[a-z0-9]{4,32}$/i.test(it.batchId));
  if (!withBatch.length) return null;
  const runningItems = withBatch.filter((it) => it.status === 'running');
  let chosen = null;
  let running = false;
  if (runningItems.length && activeRunning) {
    chosen = runningItems.sort((a, b) => (b.startedAt || b.updatedAt || 0) - (a.startedAt || a.updatedAt || 0))[0];
    running = true;
  } else {
    chosen = withBatch.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  }
  const file = path.join(path.resolve(stateDir), 'live', `${chosen.batchId}.jsonl`);
  const entries = [];
  try {
    if (fs.existsSync(file)) {
      const fd = fs.openSync(file, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const readLen = Math.min(size, 128 * 1024);
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, Math.max(0, size - readLen));
        const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
        for (const ln of lines.slice(-80)) {
          try { entries.push(JSON.parse(ln)); } catch { /* skip partial first line */ }
        }
      } finally { fs.closeSync(fd); }
    }
  } catch { /* live log optional */ }
  if (!running && entries.length === 0) return null; // don't show an empty live card for pre-liveStream batches
  return { batchId: chosen.batchId, running, agent: chosen.agent, startedAt: chosen.startedAt || null, updatedAt: chosen.updatedAt || 0, entries };
}

export const STATUS_LABELS = {
  pending: '排队中',
  running: '处理中',
  drafted: '已生成草稿',
  sent: '已发待确认',
  done: '已回信确认',
  failed: '失败挂起',
  skipped: '已跳过(保留未读)',
  'cancelled-self-read': '已自读撤单',
  superseded: '已被新版本取代',
};

/**
 * @param {string} dataDir bridge data dir
 * @param {{ stateDir?: string, probeHealth?: boolean, limit?: number, now?: number }} [opts]
 */
export async function buildTriggerStatus(dataDir, opts = {}) {
  const stateDir = opts.stateDir || path.join(path.resolve(dataDir), 'state', 'workbuddy-trigger');
  const nowMs = opts.now || Date.now();
  const cfg = loadConfig(stateDir);
  const ledger = readJsonSafe(ledgerFile(stateDir), { items: {} });
  const itemsObj = (ledger && ledger.items && typeof ledger.items === 'object') ? ledger.items : {};

  let health = null;
  if (opts.probeHealth !== false) health = await probeRunnerHealth(cfg.port || 47831);
  const runner = {
    online: !!(health && health.ok),
    pid: health && health.pid || null,
    port: Number(cfg.port) || 47831,
    activeSessions: Array.isArray(health && health.activeSessions) ? health.activeSessions : [],
    counts: (health && health.counts) || null,
  };

  const authRaw = inspectRunnerAuth(runnerAuthFilePath(stateDir, cfg));
  const auth = { ok: authRaw.ok, code: authRaw.code || null, reason: authRaw.reason || null, path: authRaw.path };

  const counts = {};
  const allItems = Object.values(itemsObj).filter(Boolean);
  for (const it of allItems) counts[it.status] = (counts[it.status] || 0) + 1;

  const live = readLiveBatch(stateDir, allItems, Boolean(runner.online));
  const routes = [];
  for (const [agentCode, routeRaw] of Object.entries(cfg.routes || {})) {
    const route = routeRaw || {};
    const rcfg = routeConfig(cfg, route);
    const activity = route.sessionId ? readJsonSafe(activityFile(stateDir, route.sessionId), null) : null;
    const phase = derivePhase({ route, runner, activity, staleBusyMs: Number(cfg.staleBusyMs) || 900000, nowMs, headless: rcfg.headless !== false });
    const agentItems = allItems.filter((it) => it.agent === agentCode);
    routes.push({
      agent: agentCode,
      label: route.label || agentCode,
      platform: route.platform || 'workbuddy',
      enabled: route.enabled !== false,
      sessionId: route.sessionId || null,
      cwd: route.cwd || null,
      phase,
      phaseLabel: PHASE_LABELS[phase] || phase,
      model: rcfg.model || null,
      modelLabel: rcfg.model ? `固定 ${rcfg.model}` : '跟随会话最近模型',
      triggerMode: rcfg.triggerMode || 'signal',
      headless: rcfg.headless !== false,
      allowedTools: rcfg.allowedTools || '',
      activity: activity ? { turnActive: !!activity.turnActive, runnerTurn: !!activity.runnerTurn, updatedAt: activity.updatedAt || 0 } : null,
      pendingCount: agentItems.filter((it) => it.status === 'pending').length,
      failedCount: agentItems.filter((it) => it.status === 'failed').length,
    });
  }

  const headlessByAgent = {};
  for (const [code, r] of Object.entries(cfg.routes || {})) {
    headlessByAgent[code] = routeConfig(cfg, r || {}).headless !== false;
  }

  const items = allItems
    .sort((a, b) => (Number(b.updatedAt) || Number(b.queuedAt) || 0) - (Number(a.updatedAt) || Number(a.queuedAt) || 0))
    .slice(0, opts.limit || 50)
    .map((it) => ({
      key: it.key,
      agent: it.agent,
      sessionId: it.sessionId || null,
      conv: it.conv,
      ver: it.ver,
      from: it.from,
      kind: it.kind,
      subject: it.subject || '',
      status: it.status,
      headless: headlessByAgent[it.agent] !== false,
      statusLabel: (it.status === 'pending' && headlessByAgent[it.agent] === false)
        ? '待处理(无头关)'
        : (it.status === 'done' && it.note === 'acked-externally' ? '已确认(外部处理)' : (STATUS_LABELS[it.status] || it.status)),
      skipReason: it.skipReason || null,
      note: it.note || null,
      attempts: Number(it.attempts) || 0,
      model: it.model || null,
      lastError: it.lastError || null,
      replyConv: it.replyConv || null,
      queuedAt: it.queuedAt || 0,
      startedAt: it.startedAt || 0,
      doneAt: it.doneAt || null,
      updatedAt: it.updatedAt || 0,
      durationMs: it.durationMs || (it.startedAt && it.updatedAt && ['done', 'failed'].includes(it.status) ? it.updatedAt - it.startedAt : null),
    }));

  return {
    ok: true,
    generatedAt: nowMs,
    headless: cfg.headless !== false,
    liveStream: cfg.liveStream !== false,
    live,
    stateDir,
    runner,
    auth,
    counts,
    routes,
    items,
  };
}
