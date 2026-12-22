/**
 * BridgeApiError — thrown by `src/api/client.ts` and the mock backend for every
 * failed call. Mirrors the serve error envelope
 * `{error:{code,message,hint?,details?,spec?,specFailCount?}}`.
 *
 * UI branching (docs/user-view-api.md §2.2):
 *  - E_CONFLICT     → conflict modal (details: {conv,currentVer,currentActor,currentTs}, 3 choices)
 *  - E_VALIDATION   → mark fields via details[].field (+ message/expected/hint)
 *  - E_FORBIDDEN    → guide to request-perm / show details.owner
 *  - others         → generic error bar / toast
 */

import type {
  BridgeErrorBody,
  ConflictDetails,
  ForbiddenDetails,
  ValidationDetail,
} from './types';

export interface BridgeApiErrorInit {
  hint?: string;
  details?: unknown;
  spec?: unknown;
  specFailCount?: number;
  cause?: unknown;
}

export class BridgeApiError extends Error {
  code: string;
  httpStatus: number;
  hint?: string;
  details?: unknown;
  spec?: unknown;
  specFailCount?: number;

  constructor(code: string, message: string, httpStatus = 0, extra: BridgeApiErrorInit = {}) {
    super(message);
    this.name = 'BridgeApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    if (extra.hint !== undefined) this.hint = extra.hint;
    if (extra.details !== undefined) this.details = extra.details;
    if (extra.spec !== undefined) this.spec = extra.spec;
    if (extra.specFailCount !== undefined) this.specFailCount = extra.specFailCount;
  }

  /** True when this is a version conflict (offer Reload / Save as new on latest / Discard). */
  get isConflict(): boolean {
    return this.code === 'E_CONFLICT';
  }

  get isValidation(): boolean {
    return this.code === 'E_VALIDATION';
  }

  get isForbidden(): boolean {
    return this.code === 'E_FORBIDDEN';
  }

  /** `E_VALIDATION.details[]` as `{field, code, message, expected?, got?, hint?}[]` (empty when absent). */
  get validationDetails(): ValidationDetail[] {
    return Array.isArray(this.details) ? (this.details as ValidationDetail[]) : [];
  }

  /** `E_CONFLICT.details` (`currentVer / currentActor / currentTs`) or null. */
  get conflictDetails(): ConflictDetails | null {
    if (!this.details || typeof this.details !== 'object') return null;
    const d = this.details as Partial<ConflictDetails>;
    if (typeof d.currentVer !== 'number') return null;
    return {
      conv: typeof d.conv === 'string' ? d.conv : undefined,
      currentVer: d.currentVer,
      currentActor: d.currentActor ?? null,
      currentTs: typeof d.currentTs === 'string' ? d.currentTs : '',
    };
  }

  /** `E_FORBIDDEN.details` (`owner / manager / actor`) or null. */
  get forbiddenDetails(): ForbiddenDetails | null {
    if (!this.details || typeof this.details !== 'object') return null;
    return this.details as ForbiddenDetails;
  }

  /** Build from a parsed `{error:{...}}` envelope. */
  static fromBody(body: BridgeErrorBody | null | undefined, httpStatus: number, fallbackMessage = 'Request failed'): BridgeApiError {
    const code = body && typeof body.code === 'string' && body.code ? body.code : 'E_INTERNAL';
    const message = body && typeof body.message === 'string' && body.message ? body.message : fallbackMessage;
    return new BridgeApiError(code, message, httpStatus, {
      hint: body?.hint,
      details: body?.details,
      spec: body?.spec,
      specFailCount: body?.specFailCount,
    });
  }

  /** Network/parse failure talking to serve (not an API error envelope). */
  static network(message = 'Cannot reach the bridge server', cause?: unknown): BridgeApiError {
    return new BridgeApiError('E_NETWORK', message, 0, {
      hint: 'Run `bridge serve` and reload, or open with ?mock=1 for demo data.',
      cause,
    });
  }
}

export function isBridgeApiError(e: unknown): e is BridgeApiError {
  return e instanceof BridgeApiError || (Boolean(e) && typeof e === 'object' && (e as { name?: string }).name === 'BridgeApiError' && typeof (e as { code?: unknown }).code === 'string');
}

/** Normalize any thrown value into a BridgeApiError. */
export function toBridgeApiError(e: unknown): BridgeApiError {
  if (isBridgeApiError(e)) return e as BridgeApiError;
  if (e instanceof Error) return new BridgeApiError('E_INTERNAL', e.message || 'Unexpected error', 0, { cause: e });
  return new BridgeApiError('E_INTERNAL', String(e ?? 'Unexpected error'), 0);
}

/** Human-readable one-liner for toasts. */
export function errorMessage(e: unknown): string {
  const err = toBridgeApiError(e);
  return err.hint ? `${err.message} — ${err.hint}` : err.message;
}
