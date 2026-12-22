/**
 * Typed HTTP client for `bin/serve.mjs` with automatic mock fallback.
 *
 * Mock mode (`?mock=1`, `localStorage['bridge.mock'] === '1'`, or when the very
 * first `health()` probe cannot reach serve) routes every call to
 * `src/api/mock.ts` (in-memory demo data seeded from the real bridge data).
 * `?mock=0` / `localStorage['bridge.mock'] === '0'` forces the live server and
 * disables the automatic fallback.
 *
 * All failures are thrown as `BridgeApiError` (see ./errors.ts).
 */

import type {
  AckRequest,
  AckResult,
  CandidateQuery,
  CandidateResponse,
  ConversationListItem,
  ConversationsQuery,
  ConversationWindow,
  CreateInput,
  DecisionItem,
  DiffResult,
  GrantRequest,
  HealthResponse,
  PermResult,
  PluginAction,
  PluginActionResponse,
  PluginInfo,
  PluginState,
  RequestPermRequest,
  RequestPermResult,
  RestoreInput,
  ReviseInput,
  RevisePatch,
  RevokeRequest,
  SearchQuery,
  SearchResult,
  ShowOptions,
  Snapshot,
  SpecResponse,
  WriteEvent,
} from './types';
import type { BridgeErrorEnvelope } from './types';
import { BridgeApiError, toBridgeApiError } from './errors';
import { mockApi } from './mock';

export { BridgeApiError, isBridgeApiError, toBridgeApiError, errorMessage } from './errors';
export type { BridgeApiErrorInit } from './errors';

/* ------------------------------------------------------------------ */
/* Mock mode detection                                                 */
/* ------------------------------------------------------------------ */

export const MOCK_STORAGE_KEY = 'bridge.mock';

function safeStorageGet(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function queryParam(name: string): string | null {
  try {
    if (typeof location === 'undefined' || !location.search) return null;
    return new URLSearchParams(location.search).get(name);
  } catch {
    return null;
  }
}

function initialMockDetection(): { mock: boolean; allowAutoFallback: boolean } {
  const qp = queryParam('mock');
  if (qp === '1' || qp === 'true') return { mock: true, allowAutoFallback: false };
  if (qp === '0' || qp === 'false') return { mock: false, allowAutoFallback: false };
  const stored = safeStorageGet(MOCK_STORAGE_KEY);
  if (stored === '1') return { mock: true, allowAutoFallback: false };
  if (stored === '0') return { mock: false, allowAutoFallback: false };
  return { mock: false, allowAutoFallback: true };
}

let mockMode: boolean | null = null;
let autoFallbackAllowed: boolean | null = null;

function ensureMode(): void {
  if (mockMode === null || autoFallbackAllowed === null) {
    const d = initialMockDetection();
    if (mockMode === null) mockMode = d.mock;
    if (autoFallbackAllowed === null) autoFallbackAllowed = d.allowAutoFallback;
  }
}

/** True when API calls are routed to the in-memory mock backend. */
export function isMockMode(): boolean {
  ensureMode();
  return mockMode === true;
}

/**
 * Force mock mode on/off. Persists `bridge.mock` ('1' / '0') so the choice
 * survives reloads; `true`/`false` disables automatic fallback probing.
 */
export function setMockMode(on: boolean): void {
  mockMode = Boolean(on);
  autoFallbackAllowed = false;
  safeStorageSet(MOCK_STORAGE_KEY, on ? '1' : '0');
}

/** Internal switch used by the automatic health fallback (not persisted, so a later reload retries serve). */
function setMockModeTransient(on: boolean): void {
  mockMode = Boolean(on);
}

function canAutoMock(): boolean {
  ensureMode();
  return autoFallbackAllowed === true;
}

export interface MockProbeResult {
  ok: boolean;
  mock: boolean;
  health?: HealthResponse;
  error?: string;
}

/**
 * `useMockAuto` — mock-mode helper:
 *  - `enabled()` → current mode
 *  - `set(bool)` → `setMockMode`
 *  - `probe()` → checks `/api/health`; when serve is unreachable and no explicit
 *    `?mock=0` / `bridge.mock='0'` override exists, switches to mock mode.
 */
export const useMockAuto = {
  enabled: isMockMode,
  set: setMockMode,
  probe: async (): Promise<MockProbeResult> => {
    try {
      const health = await api.health();
      return { ok: true, mock: isMockMode(), health };
    } catch (e) {
      const err = toBridgeApiError(e);
      return { ok: false, mock: isMockMode(), error: err.message };
    }
  },
};

/* ------------------------------------------------------------------ */
/* Raw request helper                                                  */
/* ------------------------------------------------------------------ */

type QueryValue = string | number | boolean | undefined | null;

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `${path}?${s}` : path;
}

function compactQuery(q: Record<string, unknown> | undefined): Record<string, QueryValue> {
  const out: Record<string, QueryValue> = {};
  if (!q) return out;
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else out[k] = JSON.stringify(v);
  }
  return out;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const url = buildUrl(path, opts.query);
  const headers: Record<string, string> = { Accept: 'application/json' };
  let payload: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    if (typeof fetch !== 'function') throw new Error('fetch is not available in this environment');
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  } catch (e) {
    throw BridgeApiError.network('Cannot reach the bridge server', e);
  }
  const ct = (res.headers?.get?.('content-type') ?? '').toLowerCase();
  let json: unknown = null;
  let text: string | null = null;
  if (ct.includes('json')) {
    try { json = await res.json(); } catch { json = null; }
  } else {
    try { text = await res.text(); } catch { text = null; }
  }
  if (!res.ok) {
    const env = json as Partial<BridgeErrorEnvelope> | null;
    if (env && env.error && typeof env.error === 'object' && typeof env.error.code === 'string') {
      throw BridgeApiError.fromBody(env.error, res.status);
    }
    const msg = (text && text.trim().slice(0, 200)) || `HTTP ${res.status} ${res.statusText || ''}`.trim();
    throw new BridgeApiError(res.status >= 500 ? 'E_INTERNAL' : 'E_USAGE', msg, res.status);
  }
  if (json !== null) return json as T;
  if (text !== null && text.trim() !== '') {
    try { return JSON.parse(text) as T; } catch {
      throw new BridgeApiError('E_PARSE', 'Response is not JSON (is `bridge serve` running?)', res.status);
    }
  }
  return undefined as T;
}

function isFallbackEligible(err: BridgeApiError): boolean {
  if (err.code === 'E_NETWORK' || err.code === 'E_PARSE' || err.code === 'E_NOT_IMPLEMENTED' || err.code === 'E_NOT_FOUND') return true;
  return err.httpStatus === 0 || err.httpStatus === 404 || err.httpStatus === 405 || err.httpStatus === 500 || err.httpStatus === 502 || err.httpStatus === 503;
}

/* ------------------------------------------------------------------ */
/* Normalizers                                                         */
/* ------------------------------------------------------------------ */

const enc = encodeURIComponent;

function normalizeTo(to: string[] | string | null | undefined): string[] | undefined {
  if (to === undefined) return undefined;
  if (Array.isArray(to)) return to.map((x) => String(x).trim()).filter(Boolean);
  return String(to ?? '').split(',').map((x) => x.trim()).filter(Boolean);
}

function normalizeCreateInput(input: CreateInput): CreateInput {
  const out: CreateInput = {
    project: input.project,
    branch: input.branch,
    task: input.task,
    kind: input.kind,
    subject: input.subject,
    body: input.body,
    from: 'HUMAN',
  };
  const to = normalizeTo(input.to);
  if (to !== undefined) out.to = to;
  if (input.toDesc !== undefined) out.toDesc = input.toDesc;
  if (input.priority !== undefined) out.priority = input.priority;
  if (input.replyTo !== undefined) out.replyTo = input.replyTo;
  return out;
}

function normalizePatch(patch: RevisePatch): RevisePatch {
  const out: RevisePatch = {};
  for (const [k, v] of Object.entries(patch) as [keyof RevisePatch, unknown][]) {
    if (v === undefined) continue;
    if (k === 'to') out.to = normalizeTo(v as string[] | string);
    else if (k === 'toDesc') out.toDesc = v === null ? null : String(v);
    else if (k === 'replyTo') out.replyTo = v === null || v === '' ? null : String(v);
    else (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

const REVISE_FLAT_KEYS: (keyof RevisePatch)[] = ['project', 'branch', 'task', 'to', 'toDesc', 'kind', 'subject', 'body', 'priority', 'replyTo'];

function normalizeReviseInput(body: ReviseInput): ReviseInput {
  const flat: RevisePatch = {};
  for (const k of REVISE_FLAT_KEYS) {
    if (body[k] !== undefined) (flat as Record<string, unknown>)[k] = body[k];
  }
  const out: ReviseInput = { baseVer: Number(body.baseVer) };
  if (body.reason !== undefined) out.reason = body.reason;
  if (body.patch !== undefined) out.patch = normalizePatch(body.patch);
  const nf = normalizePatch(flat);
  for (const [k, v] of Object.entries(nf)) {
    if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Health probe (with one-shot mock fallback)                          */
/* ------------------------------------------------------------------ */

async function probeHealth(): Promise<HealthResponse> {
  if (isMockMode()) return mockApi.health();
  if (!canAutoMock()) {
    return request<HealthResponse>('/api/health');
  }
  try {
    const h = await request<HealthResponse>('/api/health');
    if (!h || h.ok !== true) throw new BridgeApiError('E_PARSE', 'health check did not return {ok:true}', 0);
    return h;
  } catch (e) {
    const err = toBridgeApiError(e);
    if (isFallbackEligible(err)) {
      // serve is absent → demo mode (in-memory, not persisted)
      setMockModeTransient(true);
      return mockApi.health();
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Typed API surface                                                   */
/* ------------------------------------------------------------------ */

export const api = {
  /** `GET /api/health` — also performs the one-shot mock fallback when serve is unreachable. */
  health(): Promise<HealthResponse> {
    return probeHealth();
  },

  /** `GET /api/snapshot` */
  snapshot(): Promise<Snapshot> {
    if (isMockMode()) return mockApi.snapshot();
    return request<Snapshot>('/api/snapshot');
  },

  /** `GET /api/conversations` → brief list (server returns `{items,total}`; bare arrays are accepted too). */
  async conversations(query: ConversationsQuery = {}): Promise<ConversationListItem[]> {
    if (isMockMode()) return (await mockApi.conversations(query)).items;
    const res = await request<{ items?: ConversationListItem[]; total?: number } | ConversationListItem[]>('/api/conversations', { query: compactQuery(query as unknown as Record<string, unknown>) });
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.items) ? res.items : [];
  },

  /** `GET /api/candidates?as=&project=&branch=&task=` (no floor/topN applied server-side — use `rankCandidates`). */
  candidates(query: CandidateQuery = {}): Promise<CandidateResponse> {
    if (isMockMode()) return mockApi.candidates(query);
    return request<CandidateResponse>('/api/candidates', {
      query: compactQuery({ as: query.as ?? 'HUMAN', project: query.project, branch: query.branch, task: query.task } as Record<string, unknown>),
    });
  },

  /** `GET /api/conversations/:conv?ver=&range=` — body window (default 0–300 chars). */
  show(conv: string, opts: ShowOptions = {}): Promise<ConversationWindow> {
    if (isMockMode()) return mockApi.show(conv, opts);
    return request<ConversationWindow>(`/api/conversations/${enc(conv)}`, { query: compactQuery({ ver: opts.ver, range: opts.range }) });
  },

  /** `GET /api/conversations/:conv/diff?a=&b=` */
  diff(conv: string, a: number, b: number): Promise<DiffResult> {
    if (isMockMode()) return mockApi.diff(conv, a, b);
    return request<DiffResult>(`/api/conversations/${enc(conv)}/diff`, { query: compactQuery({ a, b }) });
  },

  /** `POST /api/conversations` — create or reply (`replyTo`); actor is always HUMAN. */
  create(input: CreateInput): Promise<WriteEvent> {
    const payload = normalizeCreateInput(input);
    if (isMockMode()) return mockApi.create(payload);
    return request<WriteEvent>('/api/conversations', { method: 'POST', body: payload });
  },

  /** `PUT /api/conversations/:conv` — revise (append a version); `baseVer` mandatory → E_CONFLICT on mismatch. */
  revise(conv: string, body: ReviseInput): Promise<WriteEvent> {
    const payload = normalizeReviseInput(body);
    if (isMockMode()) return mockApi.revise(conv, payload);
    return request<WriteEvent>(`/api/conversations/${enc(conv)}`, { method: 'PUT', body: payload });
  },

  /** `DELETE /api/conversations/:conv` — tombstone version (`baseVer` + optional `reason`). */
  remove(conv: string, baseVer: number, reason?: string): Promise<WriteEvent> {
    if (isMockMode()) return mockApi.remove(conv, baseVer, reason);
    const body: Record<string, unknown> = { baseVer };
    if (reason !== undefined && reason !== '') body.reason = reason;
    return request<WriteEvent>(`/api/conversations/${enc(conv)}`, { method: 'DELETE', body });
  },

  /** `POST /api/conversations/:conv/restore` */
  restore(conv: string, baseVer: number): Promise<WriteEvent> {
    if (isMockMode()) return mockApi.restore(conv, baseVer);
    const body: RestoreInput = { baseVer };
    return request<WriteEvent>(`/api/conversations/${enc(conv)}/restore`, { method: 'POST', body });
  },

  /** `POST /api/conversations/:conv/grant` */
  grant(conv: string, req: GrantRequest): Promise<PermResult> {
    if (isMockMode()) return mockApi.grant(conv, req);
    return request<PermResult>(`/api/conversations/${enc(conv)}/grant`, { method: 'POST', body: { to: req.to, scope: req.scope, for: req.for, note: req.note } });
  },

  /** `POST /api/conversations/:conv/revoke` */
  revoke(conv: string, req: RevokeRequest): Promise<PermResult> {
    if (isMockMode()) return mockApi.revoke(conv, req);
    const body: Record<string, unknown> = { to: req.to };
    if (req.scope !== undefined) body.scope = req.scope;
    if (req.note !== undefined) body.note = req.note;
    return request<PermResult>(`/api/conversations/${enc(conv)}/revoke`, { method: 'POST', body });
  },

  /**
   * Ack as HUMAN: `POST /api/conversations/:conv/ack` `{agent:'HUMAN', ver?}`
   * or, for `{all:true}` / `conv == null`, `POST /api/ack` `{all:true, agent:'HUMAN'}`.
   */
  ack(conv: string | null | undefined, opts: AckRequest = {}): Promise<AckResult> {
    if (isMockMode()) return mockApi.ack(conv, { ...opts, agent: 'HUMAN' });
    if (opts.all || !conv) {
      return request<AckResult>('/api/ack', { method: 'POST', body: { all: true, agent: 'HUMAN' } });
    }
    const body: Record<string, unknown> = { agent: 'HUMAN' };
    if (opts.ver !== undefined) body.ver = opts.ver;
    return request<AckResult>(`/api/conversations/${enc(conv)}/ack`, { method: 'POST', body });
  },

  /** Convenience: ack every unread conversation addressed to HUMAN. */
  ackAll(): Promise<AckResult> {
    return api.ack(null, { all: true });
  },

  /** `POST /api/conversations/:conv/request-perm` (HUMAN → E_VALIDATION; kept for completeness). */
  requestPerm(conv: string, req: RequestPermRequest = {}): Promise<RequestPermResult> {
    if (isMockMode()) return mockApi.requestPerm(conv, req);
    return request<RequestPermResult>(`/api/conversations/${enc(conv)}/request-perm`, { method: 'POST', body: { scope: req.scope, note: req.note } });
  },

  /** `GET /api/search` — pass a plain text query or a full SearchQuery. */
  search(query: string | SearchQuery): Promise<SearchResult> {
    const q: SearchQuery = typeof query === 'string' ? { text: query } : (query ?? {});
    if (isMockMode()) return mockApi.search(q);
    return request<SearchResult>('/api/search', { query: compactQuery(q as Record<string, unknown>) });
  },

  /** `GET /api/decisions?all=` — HUMAN decision_request conversations (open, or all when `all=true`). */
  async decisions(all = false): Promise<DecisionItem[]> {
    if (isMockMode()) return mockApi.decisions(all);
    const res = await request<DecisionItem[] | { items?: DecisionItem[] }>('/api/decisions', { query: all ? { all: 1 } : {} });
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.items) ? res.items : [];
  },

  /** `GET /api/spec?full=` — writing spec text (+ schema when the server includes it). */
  spec(full = false): Promise<SpecResponse> {
    if (isMockMode()) return mockApi.spec(full);
    return request<SpecResponse>('/api/spec', { query: full ? { full: 1 } : {} });
  },

  /** `GET /api/plugins` → plugin list. */
  async plugins(): Promise<PluginInfo[]> {
    if (isMockMode()) return (await mockApi.plugins()).plugins;
    const res = await request<{ plugins?: PluginInfo[] } | PluginInfo[]>('/api/plugins');
    if (Array.isArray(res)) return res;
    return Array.isArray(res?.plugins) ? res.plugins : [];
  },

  /** `POST /api/plugins/:id/enable|disable|reload` */
  pluginAction(id: string, action: PluginAction): Promise<PluginActionResponse> {
    if (isMockMode()) return mockApi.pluginAction(id, action);
    return request<PluginActionResponse>(`/api/plugins/${enc(id)}/${action}`, { method: 'POST', body: {} });
  },

  /** `GET /api/plugins/:id/state` → plugin KV state object (unwraps `{state}` when present). */
  async pluginState(id: string): Promise<PluginState> {
    if (isMockMode()) return mockApi.pluginState(id);
    const res = await request<unknown>(`/api/plugins/${enc(id)}/state`);
    if (res && typeof res === 'object' && !Array.isArray(res) && 'state' in (res as Record<string, unknown>)) {
      const inner = (res as { state?: unknown }).state;
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) return inner as PluginState;
    }
    return (res && typeof res === 'object' && !Array.isArray(res) ? res : {}) as PluginState;
  },

  /** `PUT /api/plugins/:id/state` → persists the whole KV object (≤ 64KB). */
  savePluginState(id: string, state: PluginState): Promise<{ ok: boolean; state: PluginState }> {
    if (isMockMode()) return mockApi.savePluginState(id, state);
    return request<{ ok: boolean; state: PluginState }>(`/api/plugins/${enc(id)}/state`, { method: 'PUT', body: { state } });
  },
};

export default api;
