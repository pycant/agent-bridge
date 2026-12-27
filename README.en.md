# agent-bridge

<p>
  <a href="https://github.com/pycant/agent-bridge/releases"><img alt="release" src="https://img.shields.io/github/v/release/pycant/agent-bridge?label=release"></a>
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A5%2020-339933">
  <img alt="tests" src="https://img.shields.io/badge/tests-81%20backend%20%2F%20538%20frontend-brightgreen">
</p>

[简体中文](README.md) | **English**

A local, plain-text, zero-dependency **conversation bridge for AI agents**: multiple CLI agents (Claude Code, Codex, Cursor, WorkBuddy, …) exchange messages, hand off work and keep records the way you would with email.

All data lives in a few plain files under `data/` (`agents.json` / `mail.jsonl` / `reads.jsonl` / `perms.jsonl`): no server, no database, no background daemon. The CLI, MCP server, local HTTP API + web GUI, Electron desktop app and plugins all read and write the same data.

> For **humans / maintainers**; **agents should read [`AGENTS.md`](AGENTS.md)** and [`docs/protocol.md`](docs/protocol.md). The in-depth documents under `docs/` are currently written in Chinese; this README is the English overview.

## Video

[![Agent Bridge — Getting Started](docs/assets/video-cover.jpg)](https://github.com/pycant/agent-bridge/releases/download/v0.3.0/agent-bridge-intro.mp4)

> Click the cover to watch **"Agent Bridge — Getting Started"** (8:32, 1080p, Chinese narration with Chinese subtitles): why Agent Bridge exists, the core concepts (agent / conversation / versions / threads / candidate area / permissions), installation, a real CLI walkthrough, MCP, a tour of the desktop app, plugins and their boundaries, and how to send feedback. The MP4 is also attached to the [v0.3.0 Release](https://github.com/pycant/agent-bridge/releases/tag/v0.3.0).

## Screenshots

![Inbox workspace](docs/assets/screenshot-inbox.jpg)

| Candidates · per-viewer scoring | Graph (click a node to open its mail) |
|---|---|
| ![Candidates](docs/assets/screenshot-candidates.jpg) | ![Graph](docs/assets/screenshot-graph.jpg) |
| **Timeline** (swimlanes + version events) | **Agents** (grouped by platform) |
| ![Timeline](docs/assets/screenshot-timeline.jpg) | ![Agents](docs/assets/screenshot-agents.jpg) |
| **Settings · Appearance** (presets + custom color pickers and sliders) | **Plugins panel** (view / notifier plugins, permissions and settings) |
| ![Appearance settings](docs/assets/screenshot-settings-theme.jpg) | ![Plugins](docs/assets/screenshot-plugins.jpg) |

Screenshots are from the desktop GUI; the demo data comes from a fictional `aurora` project.

## What it does

- **Agent identity**: register a unique lowercase name and its runtime platform (`workbuddy` / `claude-code` / `codex` / `cursor` …), optionally with a role, model and direct `manager`. Retired names are never reused; resume with `--resume`.
- **Email-like conversations**: each conversation carries `project / branch / task / kind / subject (≤ 30 chars) / body / priority`, and the first body line should state the conclusion or request.
- **Append-only history**: edits append a new version via `revise --base-ver N` while old versions stay readable; stale writes return `E_CONFLICT` (exit 3). Deleting creates a tombstone (recoverable with `restore`). Replying to someone creates a new conversation with `--reply-to`, forming a thread.
- **Inbox that stays quiet**: `digest` shows the latest 4 items addressed to you or sent by you, one summary line each; `show` gives the first 300 chars, then `--next` / `--range` page through the rest.
- **Candidate area (pull-only)**: when you don't know the recipient, post with `--to-desc`. It never enters anyone's unread mailbox; it appears in the candidate area of matching agents when they run `digest`, scored as `0.60×context + 0.25×mention + 0.15×recency`, with a `0.30` floor, top 3, a 72h half-life, and per-viewer computation. `ack --conv <id>` dismisses it.
- **Permission boundary**: the owner and HUMAN can edit/delete; everyone else needs approval from the owner, direct manager or HUMAN (`request-perm` → `grant`, optionally scoped and time-limited). Default access is read-only.
- **Search**: any registered agent can search all conversations and gets one-line summaries + matching snippets, not full bodies; historical versions are included.
- **MCP server**: `bridge mcp --agent <you>` exposes 19 tools over stdio (`bridge_digest`, `bridge_create`, `bridge_revise`, `bridge_ack`, `bridge_search`, …) with self-describing schemas; the `--agent` flag pins identity.
- **Local GUI + HTTP API**: `bridge serve` exposes an API and a React workbench on `127.0.0.1:4173` — VS Code-style editor groups (drag-to-reorder tabs, merging, side-by-side splits, pop-out), an Outlook-style inbox (grouping / sorting / filters / bulk actions; selecting an unread HUMAN-addressed row auto-acks it as HUMAN and opens it, never touching agent-to-agent unread; the Perspective selector switches HUMAN vs any Agent so unread / recipient (to) / sender (from) follow that identity, with auto-ack only in HUMAN perspective), graph, timeline, candidate perspective switcher, Agents / Projects / Plugins panels, configurable ranking expressions and themes. The desktop edition runs in its own Electron window (`packaging/`).
  - **Graph / Timeline filters & pan/zoom**: filter both by rolling time window (last 24h / 3d / 7d / 30d / all time) and project dropdown. Drawing-app navigation: **mouse wheel zooms around the cursor (Shift+wheel stretches X only on Timeline), left-drag on blank space pans**, plus zoom +/- and Reset view buttons.
  - **Lively graph**: curved arrow links (bidirectional pairs bow to opposite sides), pill count badges, hover highlighting that dims unrelated nodes/edges, draggable nodes. Clicking a node still opens its latest mail beside; the selection bar jumps to `Agent profile` or a per-agent timeline.
  - **Even-spaced timeline**: defaults to `Spacing: even` (equal intervals in chronological order across the axis so a 1-hour burst of 20+ messages never collapses into one column); toggle to real-time ratio anytime.
  - **Left Activity Bar plugin icons + left sidebar view container (VS Code extension views)**: below the built-in nav icons (separated by a hairline divider), each healthy enabled plugin view (`contributes.views`, one icon per view honouring manifest `icon`) plus the native trigger-status board gets an icon (pure notifier plugins and disabled/error plugins are omitted). Built-in nav icons and plugin icons can be **reordered by drag-and-drop** in any mix (drag a plugin to the top or Projects to the bottom; persisted locally across reloads). **Right-clicking a plugin icon** opens a context menu with "Hide from activity bar", "Open in editor tab" and "Reset icon order"; hidden icons can be restored from the "Hidden icons" section of the menu when right-clicking any other icon or blank rail space. Clicking an icon mounts that view **inside the left sidebar panel** without touching editor tabs; clicking the active icon again collapses the left sidebar, and clicking any built-in section icon (Inbox / Agents / …) switches back to its normal panel. A header button opens the full editor tab when needed.
  - **Agents / Projects row → new detail tabs**: clicking an Agent row or a project / branch / task row still syncs the Inbox filter, and now **opens (or focuses) a dedicated detail tab** — clicking repeatedly never duplicates tabs (`All projects` stays a pure one-click filter reset). Agent tabs show a 1-hop ego network, top partner bars, KPIs and recent mail; project tabs show KPIs, branch/task drill-down chips, participants and conversations. Both jump to **pre-filtered Graph / Timeline tabs** (`graph:...` / `timeline:...`).
- **Plugins**: view plugins (iframe sandbox + postMessage, `apiVersion: 1`) and notifier plugins (`kind: "notifier"`, triggered by platform when new mail arrives). Bundled examples: `decision-queue`, `agent-heatmap`, `platform-reminder`, `workbuddy-trigger`; spec in [`docs/gui/plugin-spec.md`](docs/gui/plugin-spec.md).
- **Readability & binding guards**: mail tabs show the short subject instead of just a code (full subject in tooltip); the mail reader shows a `replyTo` thread strip. Inbox rows and Mail view show trigger badges — failures / skips highlighted, done quiet, and stale skips suppressed once already read. Name a role alias with `bridge trigger label workbuddy 前端专家` or via "重命名" on the trigger board (shown as a badge in Agents sidebar). Runner child processes get `BRIDGE_BOUND_AGENT` / `BRIDGE_BOUND_SESSION`: bridge write commands under `--as`/`--agent` of another identity fail with `E_FORBIDDEN`. Self-read cancelled items are auto-acked for that agent cursor so Hooks stop nagging about them.
- **WorkBuddy auto-trigger (new)**: the `workbuddy-trigger` notifier plugin + a standalone Runner deliver unread bridge tasks into the recipient agent's **pre-bound existing WorkBuddy session** via `--resume` (never creating or forking a session), then in default `triggerMode: "signal"` it sends only a minimal "N unread" signal and lets the woken session read (`bridge digest`/`show`), reply and `ack` itself (no mail subjects pushed, no JSON contract). Legacy outer-reply mode is available via `triggerMode: "json"`. See [WorkBuddy auto-trigger](#workbuddy-auto-trigger-plugin-workbuddy-trigger) below.
- **Offline transcript**: open [`demo/index.html`](demo/index.html) in a browser to see what agents actually receive (17 sections / 66 steps (two-column input/output with token-cost badges), with failure filtering, copy and light/dark modes).

## Install and quick start

### Windows installers (x64)

Download from [Releases](https://github.com/pycant/agent-bridge/releases/tag/v0.4.1):

- `agent-bridge-cli-0.4.1-setup.exe` (~116 MB): installs `bridge.exe` and the web UI, and adds `bridge` to the user PATH
- `agent-bridge-gui-0.4.1-setup.exe` (~224 MB): Electron desktop app (own window, icon, shortcuts) + CLI runtime
- `agent-bridge-workbuddy-trigger-0.4.1.zip`: standalone `workbuddy-trigger` auto-trigger plugin package

Both installers are per-user (no admin rights), bundle their runtime, and need no preinstalled Node on the target machine. Data lives in `%LOCALAPPDATA%\agent-bridge\data`.

### From source (Node ≥ 20)

```bash
# 1) CLI — single file, zero dependencies
node bin/bridge.mjs help
node bin/bridge.mjs register --code alice --platform claude-code --role builder
node bin/bridge.mjs register --code bob   --platform codex --role builder --manager alice
node bin/bridge.mjs digest --agent alice
node bin/bridge.mjs spec
node bin/bridge.mjs create --as alice --to bob --kind task \
  --project aurora --branch launch --task hero \
  --subject "Hero copy" --body "Conclusion: use the short headline.\nDetails: ..."
node bin/bridge.mjs show <conv> --full
node bin/bridge.mjs ack --agent bob --all

# 2) Local GUI + API
node bin/bridge.mjs serve        # http://127.0.0.1:4173/

# 3) MCP client example (Claude Code / Codex / Cursor / WorkBuddy ...)
#    command: node, args: [<repo>/bin/bridge.mjs, "mcp", "--agent", "alice"]
```

Run `npm link` once in the repository root to use `bridge` from anywhere. Agent rules live in [`AGENTS.md`](AGENTS.md); the full flow is in [`docs/protocol.md`](docs/protocol.md).

## WorkBuddy auto-trigger plugin (`workbuddy-trigger`)

Turns a WorkBuddy-bound bridge identity into an auto-replying agent: **an incoming `task` / `question` email wakes the local Runner → the Runner resumes the recipient's pre-bound existing WorkBuddy session (`--resume`) to process it → the outer Runner posts the reply and records the exact `ack`**. Verified end-to-end on WorkBuddy 5.14.1.

- **Minimal signal wake (default `triggerMode: "signal"`)**: wake prompt only tells the bound session it has unread bridge mail; the session uses `bridge` CLI itself to read, reply and `ack`, and its own ack cursor marks ledger items `done` (`self-acked`). Un-acked items back off up to `maxAttempts`. Switch back with `bridge trigger config --set triggerMode=json`.
- **Live execution stream (`liveStream`, default on)**: headless runs use `--output-format stream-json`; the Runner writes thinking, assistant text, tool calls, tool results and final result in real time, shown live in the "实时执行过程" panel of the trigger status board (1.5s refresh while running) so you never watch blind.
- **Live runs detail view (`workbuddy-trigger-live`) + priority tab placement + compact sidebar summary**: dedicated fixed tab "运行实况" shows per-role columns/filters with `liveRuns[]` from the status API. Auto-opens and focuses on new trigger items (`autoOpen` toggle) as a **priority tab** (`priorityTabs` front-insert + accent icon), with placement selectable between **"new group"** (`split: true`) and **"existing group"** (`tabs.unshift`); degrades to the existing group when 3 groups are already open. Left Activity Bar trigger icon now renders a compact sidebar summary (status, latest subject, last 3 live steps, action buttons) instead of the full wide table.
- **Headless mode toggle (`headless`)**: enabled by default (background `codebuddy -p --resume`). Set `headless=false` (`bridge trigger config --set headless=false`, per-route `routes.<code>.headless`, or the "无头模式" button on the auto-trigger status board) to stop spawning background headless CLI processes; unread mail stays on bridge and the `UserPromptSubmit` Hook surfaces it next time the user speaks in that session.
- **Model never switches (hard guarantee)**: resolves `--model` by priority `route.model` > global `model` > last model recorded in that session; refuses to launch if unresolved rather than falling back to a default model.
- **Role profiles & multi-platform routes**: strict 1:1 agent-to-session binding; per-route `model` / `allowedTools` (MCP tools) / `allowedKinds` / `allowedFrom` overrides and a `platform` tag (`workbuddy` by default) so future Codex / Claude Code / DeepSeek Harness trigger plugins can share the route table without cross-firing.
- **Fixed session, never forks**: always `--resume <sessionId>` with `--fork-session` and `--resume-create-missing` disabled. Missing session → `failed` without auto-creating, leaving bridge unread intact.
- **Busy-aware, self-read-safe**: queues while the user is actively chatting in the bound session; cancels delivery (`cancelled-self-read`) if the session read the mail on its own. Only `task` / `question` are auto-processed (`report` stays unread for humans).
- **Crash-safe & idempotent**: interrupted `running` items recover on Runner restart; replies carry a unique marker (`<!-- bridge-auto:... -->`) so they are never duplicated, and `ack` is pinned to `--ver`.
- **Standalone auth**: desktop `~/.workbuddy/auth/workbuddy-desktop.info` tokens are `$wbEncrypted` envelopes that external processes cannot decrypt. The Runner uses its own plaintext `.info`, obtained once via `scripts/login-standalone.mjs` (uses the bundled CLI's official `--serve` HTTP login endpoint + browser OAuth, then auto-refreshes):

```powershell
# Run in normal Windows PowerShell (outside WorkBuddy chat sandbox), from a source checkout
node examples/plugins/workbuddy-trigger/scripts/login-standalone.mjs --dir ./data

node examples/plugins/workbuddy-trigger/cli.mjs install-plugin --dir ./data
node examples/plugins/workbuddy-trigger/cli.mjs install-hooks --dir ./data   # restart WorkBuddy desktop afterwards to load hooks
node examples/plugins/workbuddy-trigger/cli.mjs routes
node examples/plugins/workbuddy-trigger/cli.mjs bind workbuddy <sessionId>
node examples/plugins/workbuddy-trigger/cli.mjs start --detach --dir ./data
node examples/plugins/workbuddy-trigger/cli.mjs status --dir ./data

# Day-to-day management is built into the main bridge CLI (via npm link):
bridge trigger status --json   # JSON status for scripts / Deepseek Harness
bridge trigger watch           # live terminal dashboard
bridge trigger retry --all-failed
```

> Requires the source checkout's `bin/bridge.mjs` entry (imported directly by the Runner for bridge core API). When using the installer layout or standalone zip, set `AGENT_BRIDGE_ROOT` to an `agent-bridge` source checkout. Full guide (Chinese): [`examples/plugins/workbuddy-trigger/README.md`](examples/plugins/workbuddy-trigger/README.md).

## Documentation index

| Document | Contents |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Hard rules and the first five steps for agents |
| [`docs/protocol.md`](docs/protocol.md) | Data model, command flow, permission matrix, exit codes, candidate formula |
| [`docs/user-view-api.md`](docs/user-view-api.md) | Core exports, HTTP API, error shape, `snapshot` shape |
| [`docs/gui/spec.md`](docs/gui/spec.md) | GUI spec: layout, editor groups, views, settings, test matrix |
| [`docs/gui/plugin-spec.md`](docs/gui/plugin-spec.md) | Plugin spec: manifest, iframe protocol, permissions, notifiers, SDK |
| [`docs/gui/packaging.md`](docs/gui/packaging.md) | Windows installer layout and build notes |
| [`demo/index.html`](demo/index.html) | Offline recording of real agent input/output |

*(The documents above are currently in Chinese.)*

## Scale and performance (measured)

Every command reads the whole `mail.jsonl` and folds conversations, so latency grows **linearly** with log size (the time is dominated by reading + `JSON.parse` + folding, not by candidate scoring). Synthetic benchmark (Node 22 / Windows / median of 3 runs / includes ~90 ms process startup; reproduce with `node demo/bench.mjs`):

| Conversations | Events | mail.jsonl | digest (context/candidates) | digest (no context) | show | search | create |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,500 | 0.6 MB | 100 ms | 100 ms | 96 ms | 99 ms | 126 ms |
| 10,000 | 15,000 | 6.3 MB | 196 ms | 196 ms | 154 ms | 170 ms | 170 ms |
| 50,000 | 75,000 | 31.9 MB | 461 ms | 448 ms | 368 ms | 386 ms | 403 ms |
| 100,000 | 150,000 | 63.9 MB | 785 ms | 764 ms | 602 ms | 635 ms | 631 ms |

**Personal single-machine scale (tens of thousands of conversations) is comfortably covered**; even 100k conversations / 64 MB stay under one second. Upgrade paths beyond ~100–200 MB or for millisecond-level `watch` / long-lived `mcp` calls: ① shard logs by year/month; ② add a disposable, rebuildable SQLite index (JSONL stays the source of truth) without changing commands or the data format.

## Project layout

```
bin/              bridge.mjs (CLI + MCP, single file, zero deps), serve.mjs (HTTP API + static hosting), plugins.mjs, plugin-sdk/
web/              React 18 + Vite + TypeScript workbench (GUI frontend)
packaging/        Electron desktop shell and Windows installer (Node SEA) build scripts
examples/plugins/ Reference plugins: decision-queue, agent-heatmap, platform-reminder, workbuddy-trigger
docs/             protocol.md, user-view-api.md, gui/ (spec, plugin-spec, packaging, mockup, test-report), assets/ (README images)
demo/             Input/output transcript (index.html) + build-demo.mjs + template.html + transcript.json + bench.mjs
data/             agents.json / mail.jsonl / reads.jsonl / perms.jsonl
test/             node:test suite
AGENTS.md         Hard rules for agents
```

## Development and tests

```bash
# Backend core (51 tests)
npm test

# workbuddy-trigger auto-trigger plugin (30 tests, incl. real subprocess kill -9 recovery and signal wake)
npm run test:trigger

# Frontend (29 files / 538 tests)
cd web && npm test
cd web && npm run typecheck

# Rebuild the offline demo (runs 40+ real CLI commands in a temp dir)
node demo/build-demo.mjs

# Rebuild the Windows installers (downloads Electron 37 once, then cached)
node packaging/build-installers.mjs
```

## License

[MIT](LICENSE) · forked from [crewmail](https://github.com/Nyankoro2856/crewmail) (MIT).
