/**
 * Candidate ranking (docs/gui/spec.md §7.1a, §8.3) — pure, DOM-free logic.
 *
 * - Safe expression evaluator (whitelist chars/vars/functions, hand-written
 *   tokenizer + recursive-descent parser; never uses eval / new Function).
 * - DEFAULT_PROFILE + per-perspective profile resolution.
 * - rankCandidates(items, profile) → rows with status listed | cut | below floor.
 * - PREVIEW_SAMPLES / previewSamples(profile) for the Settings preview table.
 * - computeMockCandidates(snapshot, perspective, ctxOverride?) mirroring the
 *   core scoring rules for the in-browser mock backend.
 */

import type { CandidateComponents, CandidateItem, Snapshot } from '../api/types';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface CandidateProfile {
  expr: string;
  floor: number;
  topN: number;
  halfLifeH: number;
}

export type CandidateStatus = 'listed' | 'cut' | 'below floor';

export interface CompiledExpression {
  expr: string;
  /** variables referenced by the expression, in order of first appearance */
  uses: string[];
  evaluate(vars: CandidateComponents): number;
}

export interface RankedCandidate<T> {
  item: T;
  conv: string;
  /** raw score produced by the expression (may be outside 0..1) */
  score: number;
  components: CandidateComponents;
  status: CandidateStatus;
  /** 1-based rank among listed rows; null unless listed */
  rank: number | null;
  /** true when the expression was invalid / non-finite and default weights were used */
  fallback: boolean;
}

export interface PreviewSample {
  name: string;
  short: string;
  context: number;
  mention: number;
  ageH: number;
}

export interface PreviewRow {
  name: string;
  short: string;
  ageH: number;
  context: number;
  mention: number;
  recency: number;
  score: number;
  status: CandidateStatus;
  rank: number | null;
  listed: boolean;
  /** true for cut / below floor rows (UI dims them) */
  dim: boolean;
  fallback: boolean;
}

export interface PreviewResult {
  rows: PreviewRow[];
  listedCount: number;
  total: number;
  profile: CandidateProfile;
  fallback: boolean;
}

export interface CandidateSettingsLike {
  defaults?: Partial<CandidateProfile>;
  profiles?: Record<string, Partial<CandidateProfile>>;
  activePerspective?: string;
}

/* ------------------------------------------------------------------ */
/* Expression evaluator                                                */
/* ------------------------------------------------------------------ */

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

export const MAX_EXPR_LENGTH = 200;
export const EXPR_VARIABLES = ['context', 'mention', 'recency'] as const;
export const EXPR_FUNCTIONS = ['min', 'max', 'abs', 'pow', 'exp', 'log'] as const;

const ALLOWED_CHARS = /^[0-9a-zA-Z_+\-*/()., \t]+$/;
const IDENT_START = /[a-zA-Z_]/;
const IDENT_CHAR = /[a-zA-Z0-9_]/;
// Null-prototype table so identifiers like `constructor` / `toString` are not resolved via Object.prototype.
const FUNC_TABLE: Record<string, { min: number; max: number; fn: (...a: number[]) => number }> = Object.assign(Object.create(null) as Record<string, { min: number; max: number; fn: (...a: number[]) => number }>, {
  min: { min: 1, max: Infinity, fn: (...a: number[]) => Math.min(...a) },
  max: { min: 1, max: Infinity, fn: (...a: number[]) => Math.max(...a) },
  abs: { min: 1, max: 1, fn: (x: number) => Math.abs(x) },
  pow: { min: 2, max: 2, fn: (x: number, y: number) => Math.pow(x, y) },
  exp: { min: 1, max: 1, fn: (x: number) => Math.exp(x) },
  log: { min: 1, max: 1, fn: (x: number) => Math.log(x) },
});
const VAR_SET = new Set<string>(EXPR_VARIABLES);

type Token =
  | { t: 'num'; v: number }
  | { t: 'ident'; v: string }
  | { t: 'op'; v: '+' | '-' | '*' | '/' }
  | { t: '(' }
  | { t: ')' }
  | { t: ',' };

type Node =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'neg'; a: Node }
  | { k: 'bin'; op: '+' | '-' | '*' | '/'; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t') { i += 1; continue; }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let j = i;
      while (j < src.length && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) j += 1;
      const text = src.slice(i, j);
      if (text === '.' || (text.match(/\./g) || []).length > 1) throw new ExpressionError(`Invalid number: ${text}`);
      const v = Number(text);
      if (!Number.isFinite(v)) throw new ExpressionError(`Invalid number: ${text}`);
      tokens.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < src.length && IDENT_CHAR.test(src[j])) j += 1;
      tokens.push({ t: 'ident', v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') { tokens.push({ t: 'op', v: ch }); i += 1; continue; }
    if (ch === '(' || ch === ')' || ch === ',') { tokens.push({ t: ch }); i += 1; continue; }
    throw new ExpressionError(`Unsupported character: ${ch}`);
  }
  return tokens;
}

function parseTokens(tokens: Token[]): Node {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function parseExpr(): Node {
    let left = parseTerm();
    for (;;) {
      const tk = peek();
      if (tk && tk.t === 'op' && (tk.v === '+' || tk.v === '-')) {
        next();
        left = { k: 'bin', op: tk.v, a: left, b: parseTerm() };
      } else break;
    }
    return left;
  }
  function parseTerm(): Node {
    let left = parseUnary();
    for (;;) {
      const tk = peek();
      if (tk && tk.t === 'op' && (tk.v === '*' || tk.v === '/')) {
        next();
        left = { k: 'bin', op: tk.v, a: left, b: parseUnary() };
      } else break;
    }
    return left;
  }
  function parseUnary(): Node {
    const tk = peek();
    if (tk && tk.t === 'op' && (tk.v === '+' || tk.v === '-')) {
      next();
      const a = parseUnary();
      return tk.v === '-' ? { k: 'neg', a } : a;
    }
    return parsePrimary();
  }
  function parsePrimary(): Node {
    const tk = next();
    if (!tk) throw new ExpressionError('Unexpected end of expression');
    if (tk.t === 'num') return { k: 'num', v: tk.v };
    if (tk.t === '(') {
      const inner = parseExpr();
      const close = next();
      if (!close || close.t !== ')') throw new ExpressionError('Missing closing parenthesis');
      return inner;
    }
    if (tk.t === 'ident') {
      const name = tk.v;
      if (VAR_SET.has(name)) {
        const after = peek();
        if (after && after.t === '(') throw new ExpressionError(`${name} is a variable, not a function`);
        return { k: 'var', name };
      }
      const fn = FUNC_TABLE[name];
      if (!fn) throw new ExpressionError(`Unknown identifier: ${name}`);
      const open = next();
      if (!open || open.t !== '(') throw new ExpressionError(`Expected ( after ${name}`);
      const args: Node[] = [];
      const first = peek();
      if (first && first.t === ')') { next(); }
      else {
        for (;;) {
          args.push(parseExpr());
          const sep = next();
          if (sep && sep.t === ',') continue;
          if (sep && sep.t === ')') break;
          throw new ExpressionError(`Expected , or ) in ${name}(...)`);
        }
      }
      if (args.length < fn.min || args.length > fn.max) {
        throw new ExpressionError(`${name} expects ${fn.min === fn.max ? fn.min : `${fn.min}+`} argument(s), got ${args.length}`);
      }
      return { k: 'call', name, args };
    }
    throw new ExpressionError(`Unexpected token: ${describeToken(tk)}`);
  }
  function describeToken(tk: Token): string {
    if (tk.t === 'op' || tk.t === 'ident') return String(tk.v);
    return tk.t;
  }

  const root = parseExpr();
  if (pos < tokens.length) throw new ExpressionError(`Unexpected token: ${describeToken(tokens[pos])}`);
  return root;
}

function evalNode(node: Node, vars: CandidateComponents): number {
  switch (node.k) {
    case 'num': return node.v;
    case 'var': {
      const v = vars[node.name as keyof CandidateComponents];
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new ExpressionError(`Variable ${node.name} is not a finite number`);
      return v;
    }
    case 'neg': return -evalNode(node.a, vars);
    case 'bin': {
      const a = evalNode(node.a, vars);
      const b = evalNode(node.b, vars);
      if (node.op === '+') return a + b;
      if (node.op === '-') return a - b;
      if (node.op === '*') return a * b;
      return a / b;
    }
    case 'call': {
      const args = node.args.map((x) => evalNode(x, vars));
      return FUNC_TABLE[node.name].fn(...args);
    }
  }
}

function collectUses(node: Node, out: string[]): void {
  switch (node.k) {
    case 'var': if (!out.includes(node.name)) out.push(node.name); break;
    case 'neg': collectUses(node.a, out); break;
    case 'bin': collectUses(node.a, out); collectUses(node.b, out); break;
    case 'call': for (const a of node.args) collectUses(a, out); break;
    default: break;
  }
}

const PROBE_POINTS: CandidateComponents[] = [
  { context: 0.5, mention: 0.5, recency: 0.5 },
  { context: 0, mention: 0, recency: 0 },
  { context: 1, mention: 1, recency: 1 },
  { context: 0.25, mention: 0.75, recency: 0.5 },
  { context: 0.67, mention: 0.6, recency: 0.4 },
];

/**
 * Compile a candidate score expression. Throws ExpressionError when the text is
 * empty, too long, contains characters outside the whitelist, references
 * unknown identifiers / wrong arity, has syntax errors, or does not evaluate to
 * a finite number at the probe points.
 */
export function compileExpression(expr: string): CompiledExpression {
  if (typeof expr !== 'string') throw new ExpressionError('Expression must be a string');
  const text = expr.trim();
  if (!text) throw new ExpressionError('Expression is empty');
  if (text.length > MAX_EXPR_LENGTH) throw new ExpressionError(`Expression is too long (max ${MAX_EXPR_LENGTH} characters)`);
  if (!ALLOWED_CHARS.test(text)) {
    throw new ExpressionError('Unsupported characters (allowed: numbers, context, mention, recency, + - * / ( ) , and min max abs pow exp log)');
  }
  const ast = parseTokens(tokenize(text));
  const uses: string[] = [];
  collectUses(ast, uses);
  for (const p of PROBE_POINTS) {
    const v = evalNode(ast, p);
    if (!Number.isFinite(v)) throw new ExpressionError('Expression must evaluate to a finite number');
  }
  return {
    expr: text,
    uses,
    evaluate: (vars) => evalNode(ast, vars),
  };
}

export interface ExpressionValidation {
  ok: boolean;
  error?: string;
}

/** `validateExpression(expr)` → `{ok, error?}`; never throws. */
export function validateExpression(expr: string): ExpressionValidation {
  try {
    compileExpression(expr);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const compiledCache = new Map<string, CompiledExpression | ExpressionError>();

function compileCached(expr: string): CompiledExpression {
  const key = String(expr ?? '');
  let hit = compiledCache.get(key);
  if (!hit) {
    try { hit = compileExpression(key); } catch (e) { hit = e instanceof ExpressionError ? e : new ExpressionError(String(e)); }
    if (compiledCache.size > 64) compiledCache.clear();
    compiledCache.set(key, hit);
  }
  if (hit instanceof ExpressionError) throw hit;
  return hit;
}

/**
 * Evaluate a score expression at `comps`. Returns a finite number or throws
 * ExpressionError (invalid expression, non-finite result). Use
 * `evaluateScoreSafe` when a fallback is wanted instead of an exception.
 */
export function evaluateScore(expr: string | CompiledExpression, comps: CandidateComponents): number {
  const c = typeof expr === 'string' ? compileCached(expr) : expr;
  const v = c.evaluate(comps);
  if (!Number.isFinite(v)) throw new ExpressionError('Expression result is not finite');
  return v;
}

export interface SafeScore {
  score: number;
  /** true when the expression was invalid / non-finite → default weights were used */
  fallback: boolean;
  error: string | null;
}

/** Like evaluateScore, but falls back to the default weights instead of throwing. */
export function evaluateScoreSafe(expr: string | CompiledExpression, comps: CandidateComponents): SafeScore {
  try {
    return { score: evaluateScore(expr, comps), fallback: false, error: null };
  } catch (e) {
    const score = DEFAULT_WEIGHTS.context * comps.context + DEFAULT_WEIGHTS.mention * comps.mention + DEFAULT_WEIGHTS.recency * comps.recency;
    return { score, fallback: true, error: e instanceof Error ? e.message : String(e) };
  }
}

/* ------------------------------------------------------------------ */
/* Weight sliders <-> expression                                       */
/* ------------------------------------------------------------------ */

export const DEFAULT_WEIGHTS = { context: 0.6, mention: 0.25, recency: 0.15 } as const;

export function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** UI display format for scores (matches the mockup: two decimals). */
export function formatScore(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '—';
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Clamp slider weights to 0..1 (step 0.01) and round to 2 decimals. */
export function normalizeWeights(w: Partial<{ context: number; mention: number; recency: number }>): { context: number; mention: number; recency: number } {
  const one = (x: unknown) => Math.round(clamp01(typeof x === 'number' ? x : Number(x)) * 100) / 100;
  return { context: one(w.context), mention: one(w.mention), recency: one(w.recency) };
}

/** Build the linear expression string edited by the three weight sliders. */
export function formatWeightExpression(w: { context: number; mention: number; recency: number }): string {
  const n = normalizeWeights(w);
  return `${n.context.toFixed(2)} * context + ${n.mention.toFixed(2)} * mention + ${n.recency.toFixed(2)} * recency`;
}

/**
 * Extract linear weights from an expression (for slider <-> expression sync).
 * Returns `null` when the expression is not a linear combination of
 * context/mention/recency (or is invalid), in which case sliders keep their
 * last manual value.
 */
export function extractWeights(expr: string | CompiledExpression): { context: number; mention: number; recency: number; constant: number } | null {
  try {
    const c = typeof expr === 'string' ? compileCached(expr) : expr;
    const f = (x: number, y: number, z: number) => c.evaluate({ context: x, mention: y, recency: z });
    const c0 = f(0, 0, 0);
    const cx = f(1, 0, 0) - c0;
    const cy = f(0, 1, 0) - c0;
    const cz = f(0, 0, 1) - c0;
    if (![c0, cx, cy, cz].every(Number.isFinite)) return null;
    const samples: [number, number, number][] = [[0.3, 0.6, 0.9], [0.67, 0.25, 0.5], [0.11, 0.42, 0.73], [2, 3, 4], [-1, 0.5, 0.2]];
    for (const [x, y, z] of samples) {
      const expected = c0 + cx * x + cy * y + cz * z;
      const got = f(x, y, z);
      if (!Number.isFinite(got) || Math.abs(got - expected) > 1e-6) return null;
    }
    return { context: cx, mention: cy, recency: cz, constant: c0 };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

export const DEFAULT_PROFILE_EXPR = '0.60 * context + 0.25 * mention + 0.15 * recency';

export const DEFAULT_PROFILE: CandidateProfile = Object.freeze({
  expr: DEFAULT_PROFILE_EXPR,
  floor: 0.3,
  topN: 3,
  halfLifeH: 72,
});

export const PROFILE_LIMITS = {
  floor: { min: 0, max: 1, step: 0.05 },
  topN: { min: 0, max: 20, step: 1 },
  halfLifeH: { min: 6, max: 168, step: 6 },
} as const;

/** Clamp / default a (possibly partial) profile. Invalid expr is kept as-is (it shows the inline error and falls back at scoring time). */
export function sanitizeProfile(p: Partial<CandidateProfile> | null | undefined, base: CandidateProfile = DEFAULT_PROFILE): CandidateProfile {
  const src = p ?? {};
  const expr = typeof src.expr === 'string' && src.expr.trim() ? src.expr : base.expr;
  const floorN = Number(src.floor);
  const floor = Number.isFinite(floorN) ? Math.min(1, Math.max(0, floorN)) : base.floor;
  const topN = Number.isFinite(Number(src.topN)) ? Math.min(50, Math.max(0, Math.round(Number(src.topN)))) : base.topN;
  const halfN = Number(src.halfLifeH);
  const halfLifeH = Number.isFinite(halfN) ? Math.min(168, Math.max(6, halfN)) : base.halfLifeH;
  return { expr, floor, topN, halfLifeH };
}

function isFullSettings(s: unknown): s is { candidates?: CandidateSettingsLike } {
  return Boolean(s) && typeof s === 'object' && 'candidates' in (s as Record<string, unknown>);
}

/**
 * Resolve the effective profile for a perspective:
 * `{...DEFAULT_PROFILE, ...settings.defaults, ...settings.profiles[perspective]}`.
 * Accepts either the candidate settings slice or the whole Settings object.
 */
export function getProfileSettings(settings: CandidateSettingsLike | { candidates?: CandidateSettingsLike } | null | undefined, perspective?: string | null): CandidateProfile {
  const slice: CandidateSettingsLike = isFullSettings(settings) ? (settings.candidates ?? {}) : ((settings as CandidateSettingsLike) ?? {});
  const base = sanitizeProfile({ ...DEFAULT_PROFILE, ...(slice.defaults ?? {}) }, DEFAULT_PROFILE);
  const override = perspective ? slice.profiles?.[perspective] : undefined;
  return override ? sanitizeProfile({ ...base, ...override }, base) : base;
}

/* ------------------------------------------------------------------ */
/* Ranking                                                             */
/* ------------------------------------------------------------------ */

export interface RankableCandidate {
  conv: string;
  scores: CandidateComponents;
}

/**
 * Rank candidate items with a profile:
 * 1. score = expr(context, mention, recency)  (invalid / non-finite → default weights)
 * 2. sort by score desc (ties keep input order)
 * 3. score < floor → 'below floor'
 * 4. passing rows: first `topN` → 'listed' (rank 1..n), rest → 'cut'  (topN = 0 → nothing listed)
 */
export function rankCandidates<T extends RankableCandidate>(items: T[], profile: CandidateProfile): RankedCandidate<T>[] {
  const prof = sanitizeProfile(profile);
  const scored = items.map((item, idx) => {
    const comps: CandidateComponents = {
      context: clamp01(item.scores?.context ?? 0),
      mention: clamp01(item.scores?.mention ?? 0),
      recency: clamp01(item.scores?.recency ?? 0),
    };
    const r = evaluateScoreSafe(prof.expr, comps);
    return { item, conv: item.conv, score: r.score, raw: r.score, components: comps, fallback: r.fallback, idx };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  let listed = 0;
  const rows: RankedCandidate<T>[] = scored.map((s) => {
    let status: CandidateStatus;
    let rank: number | null = null;
    if (s.score < prof.floor) status = 'below floor';
    else if (prof.topN > 0 && listed < prof.topN) { status = 'listed'; listed += 1; rank = listed; }
    else status = 'cut';
    return { item: s.item, conv: s.conv, score: s.score, components: s.components, status, rank, fallback: s.fallback };
  });
  return rows;
}

/** Count rows with status 'listed' (rows: anything with a status). */
export function countListed(rows: { status: CandidateStatus }[]): number {
  let n = 0;
  for (const r of rows) if (r.status === 'listed') n += 1;
  return n;
}

/* ------------------------------------------------------------------ */
/* Settings preview samples                                            */
/* ------------------------------------------------------------------ */

export const PREVIEW_SAMPLES: PreviewSample[] = [
  { name: 'A · exact context match', short: '0a2f', context: 1, mention: 0, ageH: 1 },
  { name: 'B · partial context match', short: 'c40e', context: 0.67, mention: 0, ageH: 26 },
  { name: 'C · mentioned by role', short: 'b8d1', context: 0.33, mention: 0.6, ageH: 40 },
];

/**
 * Evaluate the 3 fixed samples with a profile:
 * recency = 0.5^(ageH / halfLifeH); score via the expression (fallback to
 * default weights when invalid); status per floor / topN; sorted by score desc.
 */
export function previewSamples(profile: CandidateProfile): PreviewResult {
  const prof = sanitizeProfile(profile);
  let fallback = false;
  const scored = PREVIEW_SAMPLES.map((s, idx) => {
    const recency = Math.pow(0.5, s.ageH / prof.halfLifeH);
    const comps: CandidateComponents = { context: s.context, mention: s.mention, recency };
    const r = evaluateScoreSafe(prof.expr, comps);
    if (r.fallback) fallback = true;
    return { s, recency, score: r.score, idx };
  });
  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  let listed = 0;
  const rows: PreviewRow[] = scored.map((x) => {
    let status: CandidateStatus;
    let rank: number | null = null;
    if (x.score < prof.floor) status = 'below floor';
    else if (prof.topN > 0 && listed < prof.topN) { status = 'listed'; listed += 1; rank = listed; }
    else status = 'cut';
    return {
      name: x.s.name,
      short: x.s.short,
      ageH: x.s.ageH,
      context: x.s.context,
      mention: x.s.mention,
      recency: x.recency,
      score: x.score,
      status,
      rank,
      listed: status === 'listed',
      dim: status !== 'listed',
      fallback,
    };
  });
  return { rows, listedCount: listed, total: rows.length, profile: prof, fallback };
}

/* ------------------------------------------------------------------ */
/* Mock candidate computation (spec §8.3 component rules; mock backend) */
/* ------------------------------------------------------------------ */

export const MOCK_HUMAN_CONTEXT = { project: 'studio', branch: 'gui/user-view', task: 'v0' } as const;

export interface MockContextHint {
  project?: string;
  branch?: string;
  task?: string;
  /** mock-only: floor for the mention component (reproduces the mockup's 0.82 for studio-dev) */
  mention?: number;
}

/**
 * Per-perspective mock context. The mockup shows viewer-relative scores:
 * HUMAN / main / studio-review share studio/gui/user-view/v0 → 0a2f = 0.75;
 * studio-dev adds a mention hint 0.30 → 0.82; workbuddy sits in
 * agent-bridge/main/audit-doc → 0.15 (below floor 0.30).
 */
export const MOCK_PERSPECTIVE_CONTEXTS: Record<string, MockContextHint> = {
  HUMAN: { ...MOCK_HUMAN_CONTEXT },
  main: { ...MOCK_HUMAN_CONTEXT },
  'studio-dev': { ...MOCK_HUMAN_CONTEXT, mention: 0.3 },
  'studio-review': { ...MOCK_HUMAN_CONTEXT },
  workbuddy: { project: 'agent-bridge', branch: 'main', task: 'audit-doc' },
};

const MENTION_STOP_TOKENS = new Set(['agent', 'agents', 'assistant', 'the', 'and', 'for', 'bot']);

function bigramsOf(s: string): string[] {
  const cps = Array.from(String(s ?? '').toLowerCase());
  const out: string[] = [];
  for (let i = 0; i < cps.length - 1; i += 1) out.push(cps[i] + cps[i + 1]);
  return out;
}

export function bigramDice(a: string, b: string): number {
  const ga = bigramsOf(a);
  const gb = bigramsOf(b);
  if (!ga.length || !gb.length) return 0;
  const counts = new Map<string, number>();
  for (const g of ga) counts.set(g, (counts.get(g) || 0) + 1);
  let common = 0;
  for (const g of gb) {
    const c = counts.get(g) || 0;
    if (c > 0) { common += 1; counts.set(g, c - 1); }
  }
  return (2 * common) / (ga.length + gb.length);
}

function containsTerm(hay: string, term: string): boolean {
  if (!term) return false;
  if (/^[a-z0-9_-]+$/.test(term)) {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(hay);
  }
  return hay.includes(term);
}

function tokensOf(term: string): string[] {
  return String(term ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !MENTION_STOP_TOKENS.has(t));
}

export interface MentionIdentity {
  code: string;
  name: string;
  role: string;
}

/** Core rule: exact code/name/role hit = 1, token hit = 0.6, else 0.8 * bigram Dice. Rounded to 3 decimals. */
export function mentionScore(toDesc: string, who: MentionIdentity): number {
  const d = String(toDesc ?? '').toLowerCase();
  if (!d) return 0;
  const terms: string[] = [];
  for (const v of [who.code, who.name, who.role]) {
    const s = String(v ?? '').trim().toLowerCase();
    if (s.length >= 2) terms.push(s);
  }
  let best = 0;
  for (const t of terms) {
    if (containsTerm(d, t)) { best = 1; continue; }
    best = Math.max(best, 0.8 * bigramDice(d, t));
    for (const tok of tokensOf(t)) {
      if (containsTerm(d, tok)) best = Math.max(best, 0.6);
    }
  }
  return Math.min(1, round3(best));
}

/** Core rule: weights task=3 > branch=2 > project=1 over the fields present in ctx. */
export function contextScore(ctx: { project?: string; branch?: string; task?: string } | null | undefined, conv: { project?: string; branch?: string; task?: string } | null | undefined): { score: number; match: { project: boolean; branch: boolean; task: boolean } } {
  const w = { project: 1, branch: 2, task: 3 } as const;
  let possible = 0;
  let earned = 0;
  const match = { project: false, branch: false, task: false };
  for (const f of ['project', 'branch', 'task'] as const) {
    const want = ctx?.[f];
    if (!want) continue;
    possible += w[f];
    if ((conv?.[f] ?? '') === want) { earned += w[f]; match[f] = true; }
  }
  return { score: possible ? earned / possible : 0, match };
}

function latestConvOfAgent(snapshot: Snapshot, perspective: string): { project: string; branch: string; task: string } | null {
  let best: { ts: number; project: string; branch: string; task: string } | null = null;
  for (const c of snapshot.conversations) {
    if (c.status === 'deleted') continue;
    const involved = c.from === perspective || c.owner === perspective || (Array.isArray(c.to) && c.to.includes(perspective));
    if (!involved) continue;
    const ts = Date.parse(c.updatedAt || c.createdAt || '') || 0;
    if (!best || ts > best.ts) best = { ts, project: c.project ?? '', branch: c.branch ?? '', task: c.task ?? '' };
  }
  return best ? { project: best.project, branch: best.branch, task: best.task } : null;
}

function hasOverride(override: MockContextHint | null | undefined): override is MockContextHint {
  return Boolean(override) && (override!.project !== undefined || override!.branch !== undefined || override!.task !== undefined);
}

/** Resolve the context triple used for a mock perspective (query override wins over per-perspective defaults). */
export function mockPerspectiveContext(snapshot: Snapshot | null | undefined, perspective: string, override?: MockContextHint | null): { project: string; branch: string; task: string } {
  if (hasOverride(override)) return { project: override.project ?? '', branch: override.branch ?? '', task: override.task ?? '' };
  if (perspective === 'HUMAN') return { ...MOCK_HUMAN_CONTEXT };
  const preset = MOCK_PERSPECTIVE_CONTEXTS[perspective];
  if (preset) return { project: preset.project ?? '', branch: preset.branch ?? '', task: preset.task ?? '' };
  if (snapshot) {
    const latest = latestConvOfAgent(snapshot, perspective);
    if (latest) return latest;
  }
  return { project: '', branch: '', task: '' };
}

function mockMentionHint(perspective: string, override?: MockContextHint | null): number {
  const fromPreset = MOCK_PERSPECTIVE_CONTEXTS[perspective]?.mention;
  const fromOverride = typeof override?.mention === 'number' ? override.mention : undefined;
  const hint = fromOverride ?? fromPreset ?? 0;
  return Number.isFinite(hint) ? clamp01(hint) : 0;
}

function mentionIdentityFor(snapshot: Snapshot, perspective: string): MentionIdentity {
  if (perspective === 'HUMAN') return { code: 'HUMAN', name: 'user', role: 'human' };
  const a = snapshot.agents.find((x) => x.code === perspective);
  return { code: a?.code ?? perspective, name: a?.name ?? '', role: a?.role ?? '' };
}

function maxReadVer(snapshot: Snapshot, conv: string, agent: string): number {
  let max = -1;
  for (const r of snapshot.reads) {
    if (r.conv !== conv || r.agent !== agent) continue;
    const v = Number(r.ver);
    if (Number.isFinite(v) && v > max) max = v;
  }
  return max;
}

function shortOf(conv: string): string {
  return conv.length > 4 ? conv.slice(-4) : conv;
}

export interface MockCandidatesOptions {
  nowMs?: number;
  halfLifeH?: number;
  /** override for contextUsed (used when query params are passed) */
  contextUsed?: { project: string | null; branch: string | null; task: string | null };
}

/**
 * Compute candidate items for a perspective from a snapshot, using the spec's
 * component rules:
 * - eligible: open, toDesc-only, not acked (read max ver) by the perspective;
 * - context: weighted task 3 / branch 2 / project 1 normalized;
 * - mention: toDesc vs perspective code/name/role (exact 1 / token 0.6 / 0.8·bigramDice)
 *   plus the mock-only per-perspective hint (studio-dev = 0.30);
 * - recency: 0.5 ^ (ageHours / halfLifeH), half-life 72h, age from updatedAt;
 * - score: round3(0.60·context + 0.25·mention + 0.15·recency);
 * sorted by score desc, then updatedAt desc, then conv asc. No floor / topN here
 * (rankCandidates applies the user profile).
 */
export function computeMockCandidates(
  snapshot: Snapshot,
  perspective: string = 'HUMAN',
  ctxOverride?: MockContextHint | null,
  opts: MockCandidatesOptions = {},
): CandidateItem[] {
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const halfLifeH = opts.halfLifeH && opts.halfLifeH > 0 ? opts.halfLifeH : DEFAULT_PROFILE.halfLifeH;
  const persp = perspective || 'HUMAN';
  const ctx = mockPerspectiveContext(snapshot, persp, ctxOverride);
  const identity = mentionIdentityFor(snapshot, persp);
  const hint = mockMentionHint(persp, ctxOverride);
  const out: CandidateItem[] = [];

  for (const c of snapshot.conversations) {
    if (c.status !== 'open') continue;
    if (Array.isArray(c.to) && c.to.length > 0) continue;
    const toDesc = c.toDesc === null || c.toDesc === undefined ? '' : String(c.toDesc).trim();
    if (!toDesc) continue;
    if (c.latestVer <= maxReadVer(snapshot, c.conv, persp)) continue;

    const ctxRaw = contextScore(ctx, c);
    const context = round3(ctxRaw.score);
    const computedMention = mentionScore(toDesc, identity);
    const mention = round3(Math.max(computedMention, hint));
    const ts = Date.parse(c.updatedAt || c.createdAt || '');
    const ageHoursRaw = Number.isFinite(ts) ? Math.max(0, (nowMs - ts) / 3600000) : 0;
    const ageHours = Math.round(ageHoursRaw * 100) / 100;
    const recency = round3(Math.pow(0.5, ageHours / halfLifeH));
    const score = round3(0.6 * context + 0.25 * mention + 0.15 * recency);
    const short = shortOf(c.conv);
    out.push({
      conv: c.conv,
      brief: {
        conv: c.conv,
        short,
        ts: c.updatedAt,
        updatedAt: c.updatedAt,
        createdAt: c.createdAt,
        project: c.project ?? '',
        branch: c.branch ?? '',
        task: c.task ?? '',
        from: c.from ?? '',
        to: Array.isArray(c.to) ? c.to : [],
        toDesc: c.toDesc ?? null,
        replyTo: c.replyTo ?? null,
        kind: c.kind ?? '',
        priority: c.priority ?? 'normal',
        subject: c.subject ?? '',
        version: c.latestVer,
        latestVer: c.latestVer,
        deleted: false,
        status: 'open',
        addressed: false,
        unread: false,
        readBy: c.readBy ?? [],
        owner: c.owner,
        acl: c.acl,
        candidate: true,
        score,
        rank: {
          context,
          mention,
          recency,
          match: { project: ctxRaw.match.project, branch: ctxRaw.match.branch, task: ctxRaw.match.task, mention: computedMention > 0 },
        },
        perm: c.perm ?? null,
      },
      scores: { context, mention, recency },
      score,
      ageHours,
    });
  }

  const tsOf = (it: CandidateItem) => Date.parse(it.brief.updatedAt || it.brief.ts || '') || 0;
  out.sort((a, b) => (b.score - a.score) || (tsOf(b) - tsOf(a)) || a.conv.localeCompare(b.conv));
  return out;
}

/** contextUsed for `GET /api/candidates` responses (null for empty fields). */
export function mockContextUsed(snapshot: Snapshot | null | undefined, perspective: string, override?: MockContextHint | null): { project: string | null; branch: string | null; task: string | null } {
  const ctx = snapshot ? mockPerspectiveContext(snapshot, perspective, override) : { project: override?.project ?? '', branch: override?.branch ?? '', task: override?.task ?? '' };
  return { project: ctx.project || null, branch: ctx.branch || null, task: ctx.task || null };
}
