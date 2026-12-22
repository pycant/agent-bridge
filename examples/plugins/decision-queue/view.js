/* Decision queue — reference plugin for the agent-bridge Plugin SDK v1.
 *
 * Lists open `decision_request` conversations addressed to HUMAN as cards.
 *  - Open  -> ctx.command('openMail', { conv })           (permission: open-mail)
 *  - Ack   -> ctx.request('actions.ack', { conv })        (permission: ack)
 *  - Preview -> ctx.request('conversations.show', { conv, range: '0-240' }) (read-only)
 * Settings: hideAcked (toggle, default true) hides requests already acknowledged by HUMAN.
 * No direct file/network access: everything goes through the host RPC bridge.
 */
import { definePlugin, escapeHtml } from '/plugin-sdk/v1/bridge-plugin.js';

const esc = escapeHtml;

/* --------------------------------- copy ---------------------------------- */

const COPY = {
  en: {
    kicker: 'plugin · decision-queue',
    title: 'Decision queue',
    sub: 'Open HUMAN decision requests awaiting an answer.',
    loading: 'Loading decisions…',
    refresh: 'Refresh',
    refreshLabel: 'Refresh decisions',
    openTitle: 'Open decision requests not yet acknowledged by HUMAN',
    countOpen: (n) => `${n} open`,
    countHidden: (n) => `${n} acked hidden`,
    hiddenNote: (n) => `${n} acknowledged request${n === 1 ? '' : 's'} hidden by the “Hide acknowledged requests” setting.`,
    emptyTitle: 'No open decisions',
    emptyHint: 'New decision_request conversations addressed to HUMAN show up here.',
    allHiddenHint: (n) => `${n} acknowledged request${n === 1 ? ' is' : 's are'} hidden by the “Hide acknowledged requests” setting.`,
    acked: 'acknowledged',
    untitled: '(no subject)',
    preview: 'Preview',
    hide: 'Hide',
    previewLabel: (s) => `Preview message: ${s}`,
    open: 'Open',
    openLabel: (s) => `Open in Mail: ${s}`,
    ack: 'Ack',
    ackLabel: (s) => `Acknowledge decision request: ${s}`,
    acking: 'Acking…',
    loadingBody: 'Loading message…',
    noBody: 'No message body was returned for this conversation.',
    toastAcked: 'Acknowledged',
    footer: 'Reads go through the plugin API (snapshot.get / conversations.show). Ack writes a HUMAN read receipt.',
    errTitle: 'Could not load decisions',
    retry: 'Retry',
    err: {
      E_FORBIDDEN: 'Permission denied: this plugin was not granted the “ack” permission.',
      E_TIMEOUT: 'The host did not respond in time. Try again.',
      E_NOT_READY: 'The plugin is not connected to the host yet.',
      E_NOT_FOUND: 'This conversation no longer exists.',
      E_VALIDATION: 'The host rejected the request as invalid.',
      E_UNKNOWN: 'The host rejected the request.',
      generic: 'Request failed.',
    },
  },
  'zh-CN': {
    kicker: 'plugin · decision-queue',
    title: '决策队列',
    sub: '等待 HUMAN 答复的未决决策请求。',
    loading: '正在加载决策…',
    refresh: '刷新',
    refreshLabel: '刷新决策列表',
    openTitle: 'HUMAN 尚未确认的决策请求',
    countOpen: (n) => `${n} 条待处理`,
    countHidden: (n) => `${n} 条已确认（已隐藏）`,
    hiddenNote: (n) => `另有 ${n} 条已确认请求，因「隐藏已确认请求」设置而未显示。`,
    emptyTitle: '暂无待处理决策',
    emptyHint: '发给 HUMAN 的 decision_request 对话会显示在这里。',
    allHiddenHint: (n) => `有 ${n} 条已确认请求因「隐藏已确认请求」设置而未显示。`,
    acked: '已确认',
    untitled: '（无主题）',
    preview: '预览',
    hide: '收起',
    previewLabel: (s) => `预览正文：${s}`,
    open: '打开',
    openLabel: (s) => `在 Mail 中打开：${s}`,
    ack: '确认',
    ackLabel: (s) => `确认决策请求：${s}`,
    acking: '确认中…',
    loadingBody: '正在加载正文…',
    noBody: '该对话没有返回正文。',
    toastAcked: '已确认',
    footer: '数据经插件 API（snapshot.get / conversations.show）读取；Ack 会写入 HUMAN 回执。',
    errTitle: '无法加载决策',
    retry: '重试',
    err: {
      E_FORBIDDEN: '权限不足：插件未声明 “ack” 权限。',
      E_TIMEOUT: '宿主响应超时，请重试。',
      E_NOT_READY: '插件尚未与宿主建立连接。',
      E_NOT_FOUND: '该对话已不存在。',
      E_VALIDATION: '宿主判定请求无效。',
      E_UNKNOWN: '宿主拒绝了该请求。',
      generic: '请求失败。',
    },
  },
};

/* --------------------------------- state --------------------------------- */

const state = {
  ctx: null,
  snapshot: null,
  settings: { hideAcked: true },
  loading: true,
  banner: null,
  expanded: new Map(), // conv -> { open, status: 'loading'|'ready'|'error', body, error }
  errors: new Map(), // conv -> message
  acking: new Set(), // conv ids with an in-flight ack
  titleText: 'Decision queue',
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

function normalizeSettings(raw) {
  const s = isObj(raw) ? raw : {};
  const next = { hideAcked: true };
  if (s.hideAcked === false || s.hideAcked === 'false' || s.hideAcked === 0 || s.hideAcked === '0') next.hideAcked = false;
  return next;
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

/** Snapshot.conversations is an array in v1, but accept an object map defensively. */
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

function hasHumanAck(c) {
  return Array.isArray(c && c.readBy) && c.readBy.includes('HUMAN');
}

function updatedMs(c) {
  const ts = Date.parse(c.updatedAt || c.createdAt || '');
  return Number.isFinite(ts) ? ts : 0;
}

function versionOf(c) {
  if (c.latestVer !== undefined && c.latestVer !== null) return c.latestVer;
  if (Array.isArray(c.versions) && c.versions.length) {
    const last = c.versions[c.versions.length - 1];
    if (last && last.ver !== undefined) return last.ver;
  }
  if (c.version !== undefined) return c.version;
  return null;
}

function metaLine(c) {
  const from = c.from || 'unknown';
  const path = [c.project, c.branch, c.task]
    .filter((v) => v !== undefined && v !== null && String(v) !== '')
    .join('/');
  return path ? `${from} → HUMAN · ${path}` : `${from} → HUMAN`;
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

function extractBody(data) {
  if (typeof data === 'string') return data;
  if (!isObj(data)) return '';
  if (typeof data.body === 'string') return data.body;
  if (typeof data.text === 'string') return data.text;
  if (isObj(data.version) && typeof data.version.body === 'string') return data.version.body;
  if (isObj(data.window) && typeof data.window.body === 'string') return data.window.body;
  if (isObj(data.latest) && typeof data.latest.body === 'string') return data.latest.body;
  if (Array.isArray(data.messages)) {
    return data.messages.map((m) => (m && typeof m.body === 'string' ? m.body : '')).filter(Boolean).join('\n\n');
  }
  if (Array.isArray(data.versions) && data.versions.length) {
    const last = data.versions[data.versions.length - 1];
    if (last && typeof last.body === 'string') return last.body;
  }
  return '';
}

/* --------------------------------- render -------------------------------- */

function headerHtml(t, openCount, hiddenCount) {
  const counts = [];
  if (openCount !== undefined) {
    counts.push(`<span class="bp-badge" title="${esc(t.openTitle)}">${esc(t.countOpen(openCount))}</span>`);
    if (hiddenCount > 0) counts.push(`<span class="bp-badge plug">${esc(t.countHidden(hiddenCount))}</span>`);
  }
  return (
    `<header class="bp-head">` +
      `<div class="bp-kicker">${esc(t.kicker)}</div>` +
      `<h1 class="bp-title">${esc(t.title)}</h1>` +
      `<p class="bp-sub">${esc(t.sub)}</p>` +
    `</header>` +
    (openCount === undefined
      ? ''
      : `<div class="bp-toolbar">${counts.join('')}<span class="bp-spacer"></span>` +
        `<button type="button" class="bp-btn sm" data-act="refresh" aria-label="${esc(t.refreshLabel)}">${esc(t.refresh)}</button></div>`)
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

function cardHtml(c, t) {
  const conv = String(c.conv || '');
  const subject = String(c.subject || t.untitled);
  const acked = hasHumanAck(c);
  const acking = state.acking.has(conv);
  const err = state.errors.get(conv) || '';
  const exp = state.expanded.get(conv);
  const expanded = !!exp && exp.open === true;
  const ver = versionOf(c);

  const badges = [`<span class="bp-badge"><i class="bp-dot accent"></i>decision_request</span>`];
  if (acked) badges.push(`<span class="bp-badge ok">${esc(t.acked)}</span>`);
  if (c.priority === 'high') badges.push(`<span class="bp-badge warn">high</span>`);
  if (ver !== null) badges.push(`<span class="bp-badge">v${esc(ver)}</span>`);

  let preview = '';
  if (expanded) {
    if (exp.status === 'loading') {
      preview = `<div class="dec-preview" data-role="preview"><div class="dec-loading" role="status">${esc(t.loadingBody)}</div></div>`;
    } else if (exp.status === 'error') {
      preview = `<div class="dec-preview" data-role="preview"><div class="bp-error-text" role="alert">${esc(exp.error)}</div></div>`;
    } else {
      preview = `<div class="dec-preview" data-role="preview"><pre class="bp-pre">${esc(exp.body || t.noBody)}</pre></div>`;
    }
  }

  const ackBtn = acked
    ? `<button type="button" class="bp-btn sm" disabled>${esc(t.acked)}</button>`
    : `<button type="button" class="bp-btn sm primary" data-act="ack"${acking ? ' disabled' : ''} aria-label="${esc(t.ackLabel(subject))}">${esc(acking ? t.acking : t.ack)}</button>`;

  return (
    `<article class="bp-card dec-card${acked ? ' is-acked' : ''}" role="listitem" data-conv="${esc(conv)}">` +
      `<div class="dec-top">${badges.join('')}</div>` +
      `<div class="dec-body">` +
        `<div class="dec-main">` +
          `<h2 class="dec-subject">${esc(subject)}</h2>` +
          `<div class="dec-meta">${esc(metaLine(c))}</div>` +
        `</div>` +
        `<div class="dec-actions">` +
          `<button type="button" class="bp-btn sm" data-act="preview" aria-expanded="${expanded ? 'true' : 'false'}" aria-label="${esc(t.previewLabel(subject))}">${esc(expanded ? t.hide : t.preview)}</button>` +
          `<button type="button" class="bp-btn sm" data-act="open" aria-label="${esc(t.openLabel(subject))}">${esc(t.open)}</button>` +
          ackBtn +
        `</div>` +
      `</div>` +
      preview +
      (err ? `<div class="dec-err bp-error-text" role="alert">${esc(err)}</div>` : '') +
    `</article>`
  );
}

function render() {
  if (!app) return;
  const t = T();

  if (state.loading && !state.snapshot) {
    app.innerHTML =
      headerHtml(t) +
      `<div class="bp-empty" role="status">${esc(t.loading)}</div>`;
    return;
  }

  const decisions = conversationList(state.snapshot).filter(
    (c) => c.kind === 'decision_request' && (c.status === undefined || c.status === 'open') && c.status !== 'deleted'
  );
  const unacked = decisions.filter((c) => !hasHumanAck(c));
  const hideAcked = state.settings.hideAcked !== false;
  const shown = (hideAcked ? unacked : decisions).slice().sort((a, b) => updatedMs(b) - updatedMs(a));
  const hiddenCount = hideAcked ? decisions.length - unacked.length : 0;

  // Keep the tab title in sync with the number of requests still awaiting HUMAN.
  const title = unacked.length > 0 ? `${t.title} (${unacked.length})` : t.title;
  if (state.ctx && title !== state.titleText) {
    state.titleText = title;
    state.ctx.command('setTitle', { text: title });
  }

  let html = headerHtml(t, unacked.length, hiddenCount);
  if (state.banner) html += bannerHtml(t, state.banner);

  if (shown.length === 0) {
    const hint = hiddenCount > 0 ? t.allHiddenHint(hiddenCount) : t.emptyHint;
    html += `<div class="bp-empty"><span>${esc(t.emptyTitle)}</span><small>${esc(hint)}</small></div>`;
  } else {
    html += `<div class="bp-list" role="list" aria-label="${esc(t.title)}">${shown.map((c) => cardHtml(c, t)).join('')}</div>`;
    if (hiddenCount > 0) html += `<p class="bp-note">${esc(t.hiddenNote(hiddenCount))}</p>`;
  }
  html += `<p class="bp-note">${esc(t.footer)}</p>`;
  app.innerHTML = html;
}

/* -------------------------------- actions -------------------------------- */

async function refresh() {
  const ctx = state.ctx;
  if (!ctx) return;
  try {
    const snap = await ctx.request('snapshot.get');
    state.snapshot = normalizeSnapshot(snap);
    state.banner = null;
  } catch (err) {
    state.banner = errorText(err, T());
  }
  state.loading = false;
  render();
}

function markAckedLocally(conv) {
  const c = conversationList(state.snapshot).find((x) => String(x.conv) === conv);
  if (!c) return;
  try {
    if (!Array.isArray(c.readBy)) c.readBy = [];
    if (!c.readBy.includes('HUMAN')) c.readBy.push('HUMAN');
  } catch (_) { /* frozen snapshot: the refresh below will bring the ack */ }
}

async function ack(conv) {
  const ctx = state.ctx;
  const t = T();
  if (!ctx || !conv || state.acking.has(conv)) return;
  state.acking.add(conv);
  state.errors.delete(conv);
  render();
  try {
    await ctx.request('actions.ack', { conv });
    state.acking.delete(conv);
    markAckedLocally(conv);
    ctx.command('toast', { kind: 'ok', text: t.toastAcked });
    render();
    await refresh();
  } catch (err) {
    state.acking.delete(conv);
    const message = errorText(err, t);
    state.errors.set(conv, message);
    render();
    ctx.command('toast', { kind: 'error', text: message });
  }
}

async function togglePreview(conv) {
  const ctx = state.ctx;
  if (!ctx || !conv) return;
  const existing = state.expanded.get(conv);
  if (existing && existing.open) {
    existing.open = false;
    render();
    return;
  }
  const t = T();
  const exp = { open: true, status: 'loading', body: '', error: '' };
  state.expanded.set(conv, exp);
  render();
  try {
    const data = await ctx.request('conversations.show', { conv, range: '0-240' });
    exp.body = extractBody(data);
    exp.status = 'ready';
  } catch (err) {
    exp.error = errorText(err, t);
    exp.status = 'error';
  }
  render();
}

/* --------------------------------- boot ---------------------------------- */

if (app) {
  app.addEventListener('click', (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('button[data-act]') : null;
    if (!el || !app.contains(el)) return;
    const act = el.getAttribute('data-act');
    const card = el.closest('[data-conv]');
    const conv = card ? card.getAttribute('data-conv') || '' : '';
    if (act === 'refresh') {
      refresh();
      return;
    }
    if (!conv || !state.ctx) return;
    if (act === 'open') state.ctx.command('openMail', { conv });
    else if (act === 'ack') ack(conv);
    else if (act === 'preview') togglePreview(conv);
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

    let snapshotFailed = null;
    try {
      const [snap, settings] = await Promise.all([
        ctx.request('snapshot.get'),
        ctx.request('settings.get').catch(() => null),
      ]);
      state.snapshot = normalizeSnapshot(snap) || state.snapshot;
      if (isObj(settings)) state.settings = normalizeSettings(unwrapSettings(settings));
    } catch (err) {
      snapshotFailed = errorText(err, T());
    }
    if (snapshotFailed) state.banner = snapshotFailed;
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
    if (name === 'open-decisions' || name === 'refresh') refresh();
  },
});
