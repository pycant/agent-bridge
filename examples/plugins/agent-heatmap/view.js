/* Agent heatmap — reference plugin for the agent-bridge Plugin SDK v1.
 *
 * Reads the read-only snapshot (snapshot.get / snapshot events) and buckets conversations
 * per agent per local day over a configurable window (settings.days, default 12).
 * An agent is counted for a conversation when it appears in `from` or `to`; deleted
 * conversations are ignored. Cells are coloured with var(--bp-accent) opacity.
 * Clicking a cell or an agent row updates the detail card; the detail's primary action
 * opens the latest conversation of that agent/day via ctx.command('openMail', { conv }).
 * The selected agent is remembered through storage.get / storage.set (permission: storage).
 * No write actions, no network: everything goes through the host RPC bridge.
 */
import { definePlugin, escapeHtml } from '/plugin-sdk/v1/bridge-plugin.js';

const esc = escapeHtml;

/* --------------------------------- copy ---------------------------------- */

const WEEKDAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  'zh-CN': ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
};

const COPY = {
  en: {
    kicker: 'plugin · agent-heatmap',
    pluginBadge: 'plugin',
    title: 'Agent heatmap',
    sub: (days) => `Message density per agent over the last ${days} days.`,
    loading: 'Loading activity…',
    refresh: 'Refresh',
    refreshLabel: 'Refresh activity data',
    windowBadge: (days) => `${days} days`,
    agentBadge: (n) => `${n} agent${n === 1 ? '' : 's'}`,
    gridLabel: 'Daily message counts per agent',
    today: 'today',
    less: 'Less',
    more: 'More',
    scaleNote: (n) => `peak ${n}/day`,
    cellTitle: (agent, date, count) => `${agent} · ${date} · ${count} message${count === 1 ? '' : 's'}`,
    cellAria: (agent, date, count) => `${agent}, ${date}: ${count} message${count === 1 ? '' : 's'}. Show details`,
    agentTitle: (agent, total) => `${agent} · ${total} message${total === 1 ? '' : 's'} in window`,
    agentAria: (agent, total) => `${agent}, ${total} message${total === 1 ? '' : 's'} in window. Select agent`,
    detailLabel: 'Selected day details',
    count: (n) => `${n} message${n === 1 ? '' : 's'}`,
    noneDay: 'No messages for this agent on this day.',
    openLatest: 'Open latest mail',
    openLabel: (s) => `Open latest mail in Mail: ${s}`,
    untitled: '(no subject)',
    emptyTitle: (days) => `No agent activity in the last ${days} days`,
    emptyHint: 'Extend the window in Settings → Agent heatmap, or wait for new conversations.',
    footer: 'Counts conversations per agent per local day (from / to participants, by updatedAt) from snapshot.get. The selected agent is remembered via storage.set.',
    errTitle: 'Could not load activity',
    retry: 'Retry',
    err: {
      E_TIMEOUT: 'The host did not respond in time. Try again.',
      E_NOT_READY: 'The plugin is not connected to the host yet.',
      E_UNKNOWN: 'The host rejected the request.',
      generic: 'Request failed.',
    },
    meta: (c) => {
      const from = c.from || 'unknown';
      let to = '—';
      if (Array.isArray(c.to) && c.to.length) to = c.to.join(', ');
      else if (typeof c.to === 'string' && c.to) to = c.to;
      else if (c.toDesc) to = `(${c.toDesc})`;
      const path = [c.project, c.branch, c.task]
        .filter((v) => v !== undefined && v !== null && String(v) !== '')
        .join('/');
      const time = fmtTime(c.updatedAt || c.createdAt);
      return `${from} → ${to}${path ? ' · ' + path : ''}${time ? ' · ' + time : ''}`;
    },
  },
  'zh-CN': {
    kicker: 'plugin · agent-heatmap',
    pluginBadge: 'plugin',
    title: 'Agent 热力图',
    sub: (days) => `各 agent 近 ${days} 天的消息密度。`,
    loading: '正在加载活动数据…',
    refresh: '刷新',
    refreshLabel: '刷新活动数据',
    windowBadge: (days) => `近 ${days} 天`,
    agentBadge: (n) => `${n} 个 agent`,
    gridLabel: '各 agent 每日消息数',
    today: '今天',
    less: '少',
    more: '多',
    scaleNote: (n) => `峰值 ${n}/天`,
    cellTitle: (agent, date, count) => `${agent} · ${date} · ${count} 条消息`,
    cellAria: (agent, date, count) => `${agent}，${date}：${count} 条消息。查看详情`,
    agentTitle: (agent, total) => `${agent} · 窗口内共 ${total} 条消息`,
    agentAria: (agent, total) => `${agent}，窗口内共 ${total} 条消息。选中该 agent`,
    detailLabel: '选中日期详情',
    count: (n) => `${n} 条消息`,
    noneDay: '该 agent 当天没有消息。',
    openLatest: '打开最新邮件',
    openLabel: (s) => `在 Mail 中打开最新邮件：${s}`,
    untitled: '（无主题）',
    emptyTitle: (days) => `近 ${days} 天暂无 agent 活动`,
    emptyHint: '可在设置中扩大时间窗口（Agent heatmap），或等待新对话。',
    footer: '按本地日期统计每个 agent 每日参与的对话数（from / to，按 updatedAt），数据来自 snapshot.get；选中的 agent 通过 storage.set 记忆。',
    errTitle: '无法加载活动数据',
    retry: '重试',
    err: {
      E_TIMEOUT: '宿主响应超时，请重试。',
      E_NOT_READY: '插件尚未与宿主建立连接。',
      E_UNKNOWN: '宿主拒绝了该请求。',
      generic: '请求失败。',
    },
    meta: (c) => {
      const from = c.from || 'unknown';
      let to = '—';
      if (Array.isArray(c.to) && c.to.length) to = c.to.join(', ');
      else if (typeof c.to === 'string' && c.to) to = c.to;
      else if (c.toDesc) to = `(${c.toDesc})`;
      const path = [c.project, c.branch, c.task]
        .filter((v) => v !== undefined && v !== null && String(v) !== '')
        .join('/');
      const time = fmtTime(c.updatedAt || c.createdAt);
      return `${from} → ${to}${path ? ' · ' + path : ''}${time ? ' · ' + time : ''}`;
    },
  },
};

/* --------------------------------- state --------------------------------- */

const state = {
  ctx: null,
  snapshot: null,
  settings: { days: 12 },
  loading: true,
  banner: null,
  selectedAgent: null,
  selectedDay: null, // local date key YYYY-MM-DD
  storedAgent: null,
  userChose: false,
};

const app = document.getElementById('app');

/* -------------------------------- helpers -------------------------------- */

function isObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function T() {
  const loc = state.ctx && state.ctx.locale === 'zh-CN' ? 'zh-CN' : 'en';
  return COPY[loc] || COPY.en;
}

function clampDays(value) {
  const n = typeof value === 'number' ? value : parseInt(value, 10);
  if (!Number.isFinite(n)) return 12;
  return Math.max(1, Math.min(60, Math.round(n)));
}

function normalizeSettings(raw) {
  const s = isObj(raw) ? raw : {};
  return { days: clampDays(s.days === undefined || s.days === null ? 12 : s.days) };
}

function normalizeSnapshot(snap) {
  if (typeof snap === 'string') {
    try { snap = JSON.parse(snap); } catch (_) { return null; }
  }
  if (isObj(snap) && !('conversations' in snap) && isObj(snap.snapshot)) snap = snap.snapshot;
  if (Array.isArray(snap)) return snap;
  return isObj(snap) ? snap : null;
}

/** True when the value carries a full conversation list (not just a summary/delta). */
function isFullSnapshot(snap) {
  if (Array.isArray(snap)) return true;
  return isObj(snap) && ('conversations' in snap || 'convs' in snap);
}

/** settings.get may return the values object directly or wrapped as {settings}/{values}. */
function unwrapSettings(res) {
  if (isObj(res)) {
    if (isObj(res.settings)) return res.settings;
    if (isObj(res.values)) return res.values;
  }
  return res;
}

function conversationList(snap) {
  if (!snap) return [];
  let raw;
  if (Array.isArray(snap)) raw = snap;
  else if (snap.conversations !== undefined) raw = snap.conversations;
  else if (snap.convs !== undefined) raw = snap.convs;
  if (Array.isArray(raw)) return raw.filter(isObj);
  if (isObj(raw)) return Object.values(raw).filter(isObj);
  return [];
}

function parseTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value) {
    const ts = Date.parse(value);
    return Number.isFinite(ts) ? ts : 0;
  }
  if (value instanceof Date) {
    const ts = value.getTime();
    return Number.isFinite(ts) ? ts : 0;
  }
  return 0;
}

function dateKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtTime(value) {
  const ts = parseTime(value);
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function weekdayOf(key, locale) {
  const parts = String(key).split('-').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const names = WEEKDAYS[locale === 'zh-CN' ? 'zh-CN' : 'en'];
  return names[d.getDay()] || '';
}

function errorText(err, t) {
  const code = err && err.code ? String(err.code) : '';
  const map = t.err || {};
  if (code && Object.prototype.hasOwnProperty.call(map, code)) return map[code];
  const msg = err && err.message ? String(err.message) : '';
  if (code && msg) return `${code}: ${msg}`;
  if (msg) return msg;
  return map.generic || 'Request failed.';
}

function unwrapValue(res) {
  if (isObj(res) && Object.prototype.hasOwnProperty.call(res, 'value')) return res.value;
  return res;
}

function opacityFor(count, maxCount) {
  if (!count) return 0;
  const ratio = Math.sqrt(count / Math.max(1, maxCount));
  return Math.round((0.14 + 0.81 * ratio) * 100) / 100; // 0.14 .. 0.95
}

/** Build the per-agent daily count grid for the last `days` local days (oldest → today). */
function buildModel(snap, days) {
  const n = clampDays(days);
  const now = new Date();
  const dayKeys = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1 - i));
    dayKeys.push(dateKey(d));
  }
  const dayIndex = new Map(dayKeys.map((k, i) => [k, i]));

  const meta = new Map();
  if (Array.isArray(snap && snap.agents)) {
    for (const a of snap.agents) {
      if (a && a.code) meta.set(String(a.code), a);
    }
  }

  const rows = new Map(); // agent -> row
  function rowFor(agent) {
    let row = rows.get(agent);
    if (!row) {
      const info = meta.get(agent);
      row = {
        agent,
        role: info && info.role ? String(info.role) : '',
        counts: new Array(n).fill(0),
        total: 0,
        latest: new Array(n).fill(null),
      };
      rows.set(agent, row);
    }
    return row;
  }

  let events = 0;
  for (const c of conversationList(snap)) {
    if (c.status === 'deleted' || c.deleted) continue;
    const ts = parseTime(c.updatedAt || c.createdAt);
    if (!ts) continue;
    const idx = dayIndex.get(dateKey(ts));
    if (idx === undefined) continue; // outside the window (or in the future)
    events += 1;

    const participants = new Set();
    if (c.from) participants.add(String(c.from));
    if (Array.isArray(c.to)) {
      for (const to of c.to) if (to) participants.add(String(to));
    } else if (typeof c.to === 'string' && c.to) {
      for (const to of c.to.split(',')) {
        const trimmed = to.trim();
        if (trimmed) participants.add(trimmed);
      }
    }
    for (const agent of participants) {
      const row = rowFor(agent);
      row.counts[idx] += 1;
      row.total += 1;
      const prev = row.latest[idx];
      if (!prev || parseTime(prev.updatedAt || prev.createdAt) <= ts) row.latest[idx] = c;
    }
  }

  const list = Array.from(rows.values());
  let maxCount = 0;
  for (const row of list) {
    for (const count of row.counts) if (count > maxCount) maxCount = count;
  }
  list.sort((a, b) => b.total - a.total || a.agent.localeCompare(b.agent));
  return { days: n, dayKeys, rows: list, maxCount, events };
}

function latestActiveDay(model) {
  const last = model.dayKeys.length - 1;
  for (let i = last; i >= 0; i--) {
    if (model.rows.some((row) => row.counts[i] > 0)) return model.dayKeys[i];
  }
  return last >= 0 ? model.dayKeys[last] : '';
}

/** Latest day with activity for one agent, falling back to the latest active day overall. */
function latestDayFor(model, agent) {
  const row = model.rows.find((r) => r.agent === agent);
  if (row) {
    for (let i = model.dayKeys.length - 1; i >= 0; i--) {
      if (row.counts[i] > 0) return model.dayKeys[i];
    }
  }
  return latestActiveDay(model);
}

function ensureSelection(model) {
  let agent = state.userChose ? state.selectedAgent : (state.storedAgent || state.selectedAgent);
  if (!agent || !model.rows.some((row) => row.agent === agent)) {
    agent = model.rows.length ? model.rows[0].agent : null;
  }
  state.selectedAgent = agent;
  if (!state.selectedDay || !model.dayKeys.includes(state.selectedDay)) {
    state.selectedDay = latestDayFor(model, agent);
  }
}

/* --------------------------------- render -------------------------------- */

function headerHtml(t, model) {
  const days = model ? model.days : clampDays(state.settings.days);
  const badges = model
    ? `<span class="bp-badge">${esc(t.windowBadge(days))}</span><span class="bp-badge">${esc(t.agentBadge(model.rows.length))}</span>`
    : '';
  return (
    `<header class="bp-head">` +
      `<div class="bp-kicker hm-kicker">${esc(t.kicker)}<span class="bp-badge plug">${esc(t.pluginBadge)}</span></div>` +
      `<h1 class="bp-title">${esc(t.title)}</h1>` +
      `<p class="bp-sub">${esc(t.sub(days))}</p>` +
    `</header>` +
    `<div class="bp-toolbar">${badges}<span class="bp-spacer"></span>` +
      `<button type="button" class="bp-btn sm" data-act="refresh" aria-label="${esc(t.refreshLabel)}">${esc(t.refresh)}</button>` +
    `</div>`
  );
}

function bannerHtml(t, message) {
  return (
    `<div class="bp-banner" role="alert">` +
      `<span><b>${esc(t.errTitle)}:</b> ${esc(message)}</span>` +
      `<button type="button" class="bp-btn sm" data-act="refresh">${esc(t.retry)}</button>` +
    `</div>`
  );
}

function gridHtml(model, t) {
  const n = model.days;
  const todayKey = model.dayKeys[n - 1];
  const loc = state.ctx && state.ctx.locale === 'zh-CN' ? 'zh-CN' : 'en';

  let grid = `<div class="hm-grid" aria-label="${esc(t.gridLabel)}" style="grid-template-columns: minmax(88px, max-content) repeat(${n}, minmax(14px, 1fr))">`;
  grid += `<div class="hm-corner" aria-hidden="true"></div>`;
  for (const key of model.dayKeys) {
    const isToday = key === todayKey;
    grid += `<div class="hm-day${isToday ? ' is-today' : ''}" title="${esc(key)}${isToday ? ' · ' + esc(t.today) : ''}">${esc(key.slice(8))}</div>`;
  }
  for (const row of model.rows) {
    const selectedRow = row.agent === state.selectedAgent;
    grid +=
      `<button type="button" class="hm-agent" data-act="select-agent" data-agent="${esc(row.agent)}"` +
        ` aria-pressed="${selectedRow ? 'true' : 'false'}"` +
        ` title="${esc(t.agentTitle(row.agent, row.total))}" aria-label="${esc(t.agentAria(row.agent, row.total))}">` +
        `<span class="hm-name">${esc(row.agent)}</span><span class="hm-total">${esc(String(row.total))}</span>` +
      `</button>`;
    for (let i = 0; i < n; i++) {
      const key = model.dayKeys[i];
      const count = row.counts[i];
      const selected = selectedRow && key === state.selectedDay;
      const opacity = opacityFor(count, model.maxCount);
      grid +=
        `<button type="button" class="hm-cell" data-act="select-cell" data-agent="${esc(row.agent)}" data-day="${esc(key)}"` +
          ` aria-pressed="${selected ? 'true' : 'false'}"` +
          ` aria-label="${esc(t.cellAria(row.agent, key, count))}" title="${esc(t.cellTitle(row.agent, key, count))}">` +
          `<i style="--o:${opacity}"></i>` +
        `</button>`;
    }
  }
  grid += `</div>`;

  const swatches = [0.12, 0.32, 0.52, 0.72, 0.95].map((o) => `<i class="hm-swatch" style="--o:${o}"></i>`).join('');
  return (
    `<div class="bp-card hm-card">` +
      `<div class="hm-scroll">${grid}</div>` +
      `<div class="hm-legend" aria-hidden="true">` +
        `<span>${esc(t.less)}</span>${swatches}<span>${esc(t.more)}</span>` +
        `<span class="hm-legend-pad"></span>` +
        `<span class="hm-scale">${esc(t.scaleNote(model.maxCount))}</span>` +
      `</div>` +
    `</div>`
  );
}

function detailHtml(model, t) {
  const row = model.rows.find((r) => r.agent === state.selectedAgent);
  const dayIdx = model.dayKeys.indexOf(state.selectedDay);
  if (!row || dayIdx < 0) return '';
  const key = model.dayKeys[dayIdx];
  const count = row.counts[dayIdx];
  const latest = row.latest[dayIdx];
  const weekday = weekdayOf(key, state.ctx && state.ctx.locale === 'zh-CN' ? 'zh-CN' : 'en');
  const subject = latest ? String(latest.subject || t.untitled) : '';
  const conv = latest && latest.conv !== undefined && latest.conv !== null ? String(latest.conv) : '';

  let html = `<section class="bp-card hm-detail" aria-live="polite" aria-label="${esc(t.detailLabel)}">`;
  html +=
    `<div class="hm-detail-head">` +
      `<span class="bp-badge"><i class="bp-dot accent"></i>${esc(row.agent)}</span>` +
      `<span class="bp-badge">${esc(key)}${weekday ? ' · ' + esc(weekday) : ''}</span>` +
      `<span class="hm-detail-count">${esc(t.count(count))}</span>` +
    `</div>`;
  if (latest) {
    html +=
      `<div class="hm-latest">` +
        `<div class="hm-latest-subject">${esc(subject)}</div>` +
        `<div class="hm-latest-meta">${esc(t.meta(latest))}</div>` +
      `</div>`;
  } else {
    html += `<div class="hm-none bp-muted">${esc(t.noneDay)}</div>`;
  }
  html +=
    `<div class="hm-detail-actions">` +
      `<button type="button" class="bp-btn sm primary" data-act="open-latest" data-conv="${esc(conv)}"${latest && conv ? '' : ' disabled'}` +
        `${latest && conv ? ` aria-label="${esc(t.openLabel(subject))}"` : ''}>${esc(t.openLatest)}</button>` +
    `</div>`;
  html += `</section>`;
  return html;
}

function render() {
  if (!app) return;
  const t = T();

  if (state.loading && !state.snapshot) {
    app.innerHTML = headerHtml(t, null) + `<div class="bp-empty" role="status">${esc(t.loading)}</div>`;
    return;
  }

  const model = buildModel(state.snapshot, state.settings.days);
  ensureSelection(model);

  let html = headerHtml(t, model);
  if (state.banner) html += bannerHtml(t, state.banner);

  if (model.rows.length === 0) {
    html +=
      `<div class="bp-empty"><span>${esc(t.emptyTitle(model.days))}</span>` +
      `<small>${esc(t.emptyHint)}</small></div>` +
      `<p class="bp-note">${esc(t.footer)}</p>`;
  } else {
    html += gridHtml(model, t) + detailHtml(model, t) + `<p class="bp-note">${esc(t.footer)}</p>`;
  }
  app.innerHTML = html;
}

/* -------------------------------- actions -------------------------------- */

async function refresh() {
  const ctx = state.ctx;
  if (!ctx) return;
  try {
    const snap = await ctx.request('snapshot.get');
    state.snapshot = normalizeSnapshot(snap) || state.snapshot;
    state.banner = null;
  } catch (err) {
    state.banner = errorText(err, T());
  }
  state.loading = false;
  render();
}

async function storeSelection(agent) {
  const ctx = state.ctx;
  if (!ctx || !agent) return;
  try {
    await ctx.request('storage.set', { key: 'selectedAgent', value: agent });
  } catch (_) {
    // storage is optional for this view: selection simply is not remembered.
  }
}

function restoreFocus(kind, agent, day) {
  if (!app) return;
  const buttons = app.querySelectorAll('button[data-act]');
  for (const btn of buttons) {
    const act = btn.getAttribute('data-act');
    if (kind === 'cell' && act === 'select-cell' && btn.getAttribute('data-agent') === agent && btn.getAttribute('data-day') === day) {
      try { btn.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      return;
    }
    if (kind === 'agent' && act === 'select-agent' && btn.getAttribute('data-agent') === agent) {
      try { btn.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      return;
    }
  }
}

function select(agent, day, focusKind) {
  if (!agent) return;
  const changedAgent = agent !== state.selectedAgent;
  state.selectedAgent = agent;
  // A concrete cell click pins that day; selecting an agent row jumps to its latest active day.
  state.selectedDay = day || null;
  state.userChose = true;
  render();
  if (focusKind === 'cell') restoreFocus('cell', state.selectedAgent, state.selectedDay);
  else restoreFocus('agent', state.selectedAgent, state.selectedDay);
  if (changedAgent) storeSelection(state.selectedAgent);
}

/* --------------------------------- boot ---------------------------------- */

if (app) {
  app.addEventListener('click', (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('button[data-act]') : null;
    if (!el || !app.contains(el)) return;
    const act = el.getAttribute('data-act');
    if (act === 'refresh') {
      refresh();
      return;
    }
    if (act === 'open-latest') {
      const conv = el.getAttribute('data-conv');
      if (conv && state.ctx) state.ctx.command('openMail', { conv });
      return;
    }
    if (act === 'select-agent') {
      select(el.getAttribute('data-agent'), null, 'agent');
      return;
    }
    if (act === 'select-cell') {
      select(el.getAttribute('data-agent'), el.getAttribute('data-day'), 'cell');
    }
  });
}

definePlugin({
  async onInit(ctx) {
    state.ctx = ctx;
    ctx.applyTheme();
    state.settings = normalizeSettings(ctx.settings);
    if (ctx.initialSnapshot) {
      state.snapshot = normalizeSnapshot(ctx.initialSnapshot);
      state.loading = false;
      render();
    } else {
      render();
    }

    const [snapRes, settingsRes, storedRes] = await Promise.all([
      ctx.request('snapshot.get').then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
      ctx.request('settings.get').catch(() => null),
      ctx.request('storage.get', { key: 'selectedAgent' }).catch(() => null),
    ]);

    if (snapRes.ok) {
      state.snapshot = normalizeSnapshot(snapRes.v) || state.snapshot;
      state.banner = null;
    } else {
      state.banner = errorText(snapRes.e, T());
    }
    if (isObj(settingsRes)) {
      state.settings = normalizeSettings(unwrapSettings(settingsRes));
    }
    const stored = unwrapValue(storedRes);
    if (typeof stored === 'string' && stored) state.storedAgent = stored;

    state.loading = false;
    render();
  },

  onEvent(event, payload) {
    if (event === 'snapshot') {
      const next = normalizeSnapshot(payload);
      if (isFullSnapshot(next)) {
        state.snapshot = next;
        state.loading = false;
        state.banner = null;
        render();
      } else {
        // A snapshot summary/delta carry no conversation list: ask the host for the full one.
        refresh();
      }
    }
  },

  onTheme() {
    // ctx.applyTheme() already wrote the CSS variables; nothing else to do.
  },

  onSettings(settings) {
    state.settings = normalizeSettings(settings);
    render();
  },

  onLocale() {
    render();
  },

  onCommand(name) {
    if (name === 'open-heatmap' || name === 'refresh') refresh();
  },
});
