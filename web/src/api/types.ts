/**
 * agent-bridge GUI — shared API / domain types (single source of truth).
 *
 * Wire shapes mirror `docs/user-view-api.md` §2 and the live `serve` responses
 * (see web/CONTRACTS.md for the full HTTP contract). Feature modules should
 * import types from here only; do not redeclare them.
 */

/* ------------------------------------------------------------------ */
/* Icons (docs/gui/plugin-spec.md §2 ICON vocabulary)                  */
/* ------------------------------------------------------------------ */

export type IconName =
  | 'mail'
  | 'graph'
  | 'timeline'
  | 'edit'
  | 'details'
  | 'folder'
  | 'funnel'
  | 'people'
  | 'plug'
  | 'custom';

/* ------------------------------------------------------------------ */
/* Core domain                                                         */
/* ------------------------------------------------------------------ */

export type Kind = 'info' | 'question' | 'report' | 'task' | 'decision_request' | 'ack';
export type Priority = 'normal' | 'high';
export type AgentStatus = 'active' | 'idle' | 'blocked' | 'done' | 'retired';
export type Scope = 'revise' | 'delete';
export type ConvStatus = 'open' | 'deleted';
export type ActorKind = 'agent' | 'human' | 'system';

export interface Actor {
  name: string;
  kind: ActorKind | string;
}

export interface Agent {
  code: string;
  name: string;
  runtime: string;
  /** Platform the agent runs on (workbuddy / claude-code / codex / custom); legacy rows may be ''. */
  platform?: string;
  model: string;
  role: string;
  scopes: string[];
  manager: string | null;
  status: AgentStatus | string;
  registeredAt: string;
  lastSeenAt: string;
  note?: string | null;
  retiredAt?: string;
}

export interface VersionInfo {
  ver: number;
  ts: string;
  type: 'create' | 'revise' | 'delete' | 'restore' | string;
  actor: Actor | null;
  chars: number;
  subject: string | null;
  deleted: boolean;
}

export interface Acl {
  owner: string;
  manager: string | null;
  revise: string[];
  delete: string[];
}

/** `perm` is set on a `perm request` question created by `coreRequestPerm` / `requestPerm`. */
export interface PermRef {
  conv: string;
  scope: Scope;
}

export interface Conversation {
  conv: string;
  owner: string;
  project: string;
  branch: string;
  task: string;
  subject: string;
  from: string;
  to: string[];
  toDesc: string | null;
  replyTo: string | null;
  kind: Kind | string;
  priority: Priority | string;
  status: ConvStatus | string;
  latestVer: number;
  createdAt: string;
  updatedAt: string;
  readBy: string[];
  acl: Acl;
  versions: VersionInfo[];
  /** present on perm-request questions (additive; may be absent from older snapshots) */
  perm?: PermRef | null;
}

export interface Read {
  conv: string;
  ver: number;
  agent: string;
  ts: string;
}

export interface Perm {
  ts: string;
  type: 'grant' | 'revoke' | string;
  conv: string;
  grantee: string;
  scopes: Scope[] | string[];
  by: string;
  note: string | null;
  expiresAt: string | null;
}

export interface Snapshot {
  schemaVersion: number;
  generatedAt: string;
  agents: Agent[];
  conversations: Conversation[];
  reads: Read[];
  perms: Perm[];
}

/* ------------------------------------------------------------------ */
/* Brief list item (digest / search / decisions / candidates)          */
/* ------------------------------------------------------------------ */

export interface BriefRank {
  context: number;
  mention: number;
  recency: number;
  match: { project: boolean; branch: boolean; task: boolean; mention: boolean };
}

/**
 * One row of the mail list. `serve` returns a superset of core's briefOf();
 * `version`/`latestVer` are both present depending on the producer.
 */
export interface BriefItem {
  conv: string;
  short?: string;
  ts: string;
  updatedAt?: string;
  createdAt?: string;
  project: string;
  branch: string;
  task: string;
  from: string;
  to: string[];
  toDesc: string | null;
  replyTo?: string | null;
  kind: Kind | string;
  priority?: Priority | string;
  subject: string;
  version?: number;
  latestVer?: number;
  chars?: number;
  deleted: boolean;
  status?: ConvStatus | string;
  addressed: boolean;
  unread: boolean;
  readBy?: string[];
  owner?: string;
  acl?: Acl;
  /** search rows */
  score?: number;
  snippet?: string | null;
  /** decisions rows */
  acked?: boolean;
  /** candidate rows */
  candidate?: boolean;
  rank?: BriefRank;
  perm?: PermRef | null;
}

/** Brief item used by `/api/conversations` (server-labelled superset). */
export interface ConversationListItem extends BriefItem {
  version: number;
  latestVer: number;
  chars: number;
  status: ConvStatus;
  readBy: string[];
  owner: string;
  acl: Acl;
  candidate?: boolean;
}

/* ------------------------------------------------------------------ */
/* Candidates (docs/gui/spec.md §7.1a, §8.3)                           */
/* ------------------------------------------------------------------ */

export interface CandidateComponents {
  /** context match 0..1 (viewer-relative) */
  context: number;
  /** toDesc mention 0..1 (viewer-relative) */
  mention: number;
  /** recency 0..1 (viewer-independent) */
  recency: number;
}

export interface CandidateItem {
  conv: string;
  brief: BriefItem;
  scores: CandidateComponents;
  score: number;
  ageHours: number;
}

export interface CandidateQuery {
  as?: string;
  project?: string;
  branch?: string;
  task?: string;
}

export interface CandidateResponse {
  perspective: string;
  contextUsed: { project: string | null; branch: string | null; task: string | null } | null;
  items: CandidateItem[];
}

/* ------------------------------------------------------------------ */
/* Conversations: show / diff / brief list query                       */
/* ------------------------------------------------------------------ */

/** `GET /api/conversations/:conv` (coreShow window). */
export interface ConversationWindow {
  conv: string;
  ver: number;
  latestVer: number;
  versions: number;
  subject: string;
  type: 'create' | 'revise' | 'delete' | 'restore' | string;
  total: number;
  start: number;
  end: number;
  requestedFrom: number;
  overlap: number;
  text: string;
  remaining: number;
  next: { from: number; to: number } | null;
  prevVer: number | null;
  deleted: boolean;
  perm?: PermRef | null;
}

export interface ShowOptions {
  ver?: number;
  /** `A-B` char range or `full` / `next` (default 0-300) */
  range?: string;
}

export interface DiffChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface DiffLine {
  op: ' ' | '+' | '-' | string;
  line: string;
}

export interface DiffResult {
  conv: string;
  a: number;
  b: number;
  changes: DiffChange[];
  bodyChanged: boolean;
  bodyDiff: DiffLine[];
}

export interface ConversationsQuery {
  project?: string;
  branch?: string;
  task?: string;
  status?: ConvStatus | 'all';
  q?: string;
  from?: string;
  to?: string;
  kind?: Kind | string;
  agent?: string;
}

export interface ConversationsResponse {
  items: ConversationListItem[];
  total: number;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

export type RecipientInput = string[] | string;

export interface CreateInput {
  project: string;
  branch: string;
  task: string;
  to?: RecipientInput;
  toDesc?: string | null;
  kind: Kind;
  subject: string;
  body: string;
  priority?: Priority;
  replyTo?: string | null;
  /** GUI always writes as HUMAN; the client forces `from: 'HUMAN'`. */
  from?: string;
}

export type RevisePatch = Partial<{
  project: string;
  branch: string;
  task: string;
  to: RecipientInput;
  toDesc: string | null;
  kind: Kind;
  subject: string;
  body: string;
  priority: Priority;
  replyTo: string | null;
}>;

/** `PUT /api/conversations/:conv` — `baseVer` is mandatory (conflict => E_CONFLICT). */
export interface ReviseInput extends RevisePatch {
  baseVer: number;
  reason?: string;
  /** patch may be sent nested; the client also flattens the same fields. */
  patch?: RevisePatch;
}

export interface WriteEvent {
  id?: string;
  ts?: string;
  type?: string;
  conv: string;
  ver: number;
  baseVer?: number;
  [k: string]: unknown;
}

export interface RestoreInput {
  baseVer: number;
}

export interface GrantRequest {
  to: string;
  scope: Scope | string;
  /** duration string like `2h` / `7d` (optional expiry) */
  for?: string;
  note?: string;
}

export interface RevokeRequest {
  to: string;
  scope?: Scope | string;
  note?: string;
}

export interface PermResult extends Perm {
  acl?: Acl;
}

export interface AckRequest {
  agent?: string;
  ver?: number;
  all?: boolean;
}

export interface AckResult {
  agent: string;
  acked: { conv: string; ver: number }[];
  ts: string;
}

export interface RequestPermRequest {
  scope?: Scope;
  note?: string;
}

export interface RequestPermResult {
  request: string;
  target: string;
  scope: Scope | string;
  owner: string;
  to: string[];
  message?: WriteEvent;
}

/* ------------------------------------------------------------------ */
/* Search / decisions / spec                                           */
/* ------------------------------------------------------------------ */

export interface SearchQuery {
  text?: string;
  project?: string;
  branch?: string;
  task?: string;
  from?: string;
  to?: string;
  kind?: Kind | string;
  status?: ConvStatus | 'all';
  since?: string;
  limit?: number;
  offset?: number;
  allVersions?: boolean;
}

export interface SearchResultItem extends BriefItem {
  score: number;
  snippet?: string | null;
}

export interface SearchResult {
  actor: string;
  items: SearchResultItem[];
  total: number;
  offset: number;
  limit: number;
  shown: number;
}

export interface DecisionItem extends BriefItem {
  acked: boolean;
}

/* ------------------------------------------------------------------ */
/* Field schema / validation                                           */
/* ------------------------------------------------------------------ */

/** Mirrors `FIELD_SCHEMA` exported by bin/bridge.mjs (additive labelEn/hintEn optional). */
export interface FieldSchemaField {
  key: string;
  label: string;
  required: boolean;
  max: number;
  hint: string;
  enum?: string[];
  labelEn?: string;
  hintEn?: string;
}

/** Same shape as `E_VALIDATION.details[]` (docs/user-view-api.md §2.2). */
export interface ValidationDetail {
  field: string;
  code: string;
  message: string;
  expected?: unknown;
  got?: unknown;
  hint?: string;
}

export interface SpecResponse {
  level: 'short' | 'full' | (string & {});
  text: string;
  schema?: FieldSchemaField[];
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export interface BridgeErrorBody {
  code: string;
  message: string;
  hint?: string;
  details?: unknown;
  spec?: unknown;
  specFailCount?: number;
}

/** `{error:{code,message,hint?,details?,spec?,specFailCount?}}` */
export interface BridgeErrorEnvelope {
  error: BridgeErrorBody;
}

/** `E_CONFLICT` → `details` (modal shows currentVer / currentActor / currentTs). */
export interface ConflictDetails {
  conv?: string;
  currentVer: number;
  currentActor: string | null;
  currentTs: string;
}

/** `E_FORBIDDEN` → `details` (guide to request-perm / show owner). */
export interface ForbiddenDetails {
  owner?: string;
  manager?: string | null;
  actor?: string;
  [k: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Health / plugins                                                    */
/* ------------------------------------------------------------------ */

export interface HealthResponse {
  ok: boolean;
  version: string;
  dataDir: string;
  generatedAt: string;
}

export interface PluginViewContribution {
  key: string;
  title: string;
  description?: string;
  icon?: string;
  /** `plugin:<id>:<key>` (view key to open) */
  id?: string;
}

export interface PluginSettingField {
  key: string;
  label: string;
  type: 'toggle' | 'select' | 'number' | 'text' | 'textarea' | (string & {});
  default?: unknown;
  options?: (string | { value: string; label: string })[];
  min?: number;
  max?: number;
  pattern?: string;
  help?: string;
}

export interface PluginSettingsContribution {
  id: string;
  title: string;
  fields: PluginSettingField[];
}

export interface PluginCommand {
  id: string;
  title: string;
}

/** One entry of `GET /api/plugins` → `{plugins: PluginInfo[]}`. */
export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  enabled: boolean;
  status: 'ok' | 'error' | 'incompatible' | (string & {});
  description?: string;
  author?: string;
  main?: string;
  icon?: string;
  /** "view" (default; iframe view plugin) or "notifier" (platform reminder plugin). */
  kind?: 'view' | 'notifier' | (string & {});
  /** Platforms a notifier plugin handles ("*" = every platform). */
  platforms?: string[];
  entry?: string | null;
  command?: string | null;
  permissions?: string[];
  views?: PluginViewContribution[];
  settings?: PluginSettingsContribution[];
  commands?: PluginCommand[];
  error?: string;
  errors?: string[];
}

export interface PluginsResponse {
  plugins: PluginInfo[];
}

export type PluginAction = 'enable' | 'disable' | 'reload';

export interface PluginActionResponse {
  ok: boolean;
  plugin?: PluginInfo;
  plugins?: PluginInfo[];
  [k: string]: unknown;
}

export type PluginState = Record<string, unknown>;

/* ------------------------------------------------------------------ */
/* Saved views (plugin-spec.md §7)                                     */
/* ------------------------------------------------------------------ */

export interface SavedViewFilter {
  project?: string;
  branch?: string;
  task?: string;
  agent?: string;
  kinds?: string[];
  unreadOnly?: boolean;
  status?: 'open' | 'deleted' | 'all';
  text?: string;
}

/** `localStorage['bridge.views.v1']` element; opened as tab key `custom:<id>`. */
export interface SavedView {
  id: string;
  title: string;
  icon: IconName;
  filter: SavedViewFilter;
  group: string;
  sort: string;
  columns: string[];
  createdAt?: number;
  updatedAt?: number;
}

/* ------------------------------------------------------------------ */
/* Theme (spec.md §8.1)                                                */
/* ------------------------------------------------------------------ */

export type ThemeMode = 'dark' | 'light';

export interface ThemeTokens {
  accent: string;
  bg: string;
  panel: string;
  panel2: string;
  elev: string;
  border: string;
  border2: string;
  ink: string;
  muted: string;
  faint: string;
  accentInk: string;
  /** rgba() accent tint used for selected / soft backgrounds (`--accent-soft`) */
  accentSoft: string;
  ok: string;
  warn: string;
  danger: string;
  info: string;
  pink: string;
  teal: string;
  blue: string;
}

/** Resolved theme (built-in or custom) used by cards / UI. */
export interface ThemeDef {
  id: string;
  name: string;
  mode: ThemeMode;
  builtin: boolean;
  tokens: ThemeTokens;
  /** three swatch colors: bg / panel / accent */
  swatch: [string, string, string];
  description?: string;
}

/** Stored custom theme shape (`localStorage['bridge.themes.v1']`). */
export interface CustomTheme {
  id: string;
  name: string;
  mode: ThemeMode;
  base: ThemeMode;
  /** CSS custom properties, e.g. `{'--accent': '#d97757', ...}` */
  vars: Record<string, string>;
  createdAt?: number;
}

/** Desktop data-folder info (Settings → Data; exposed via window.bridgeDesktop.dataDir.get). */
export interface DataDirInfo {
  current: string;
  defaultDir: string;
  configuredDir: string;
  source: 'default' | 'config' | 'env' | 'arg';
  configPath: string;
  exists: boolean;
  files: number;
  sizeBytes: number;
}

/** Result of window.bridgeDesktop.dataDir.set({ dir, move }). */
export interface DataDirSetResult {
  ok: boolean;
  dataDir?: string;
  moved?: boolean;
  warnings?: string[];
  error?: string;
}
