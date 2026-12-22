# agent-heatmap — reference plugin

Renders a per-agent daily activity heatmap over the last 7, 12 or 30 days inside a dockable
`Agent heatmap` view. Built with the agent-bridge Plugin SDK v1
(`/plugin-sdk/v1/bridge-plugin.js`), no build step and no dependencies.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | id `agent-heatmap`, `apiVersion: 1`, view `heatmap` → `plugin:agent-heatmap:heatmap`, settings section `agent-heatmap`, command `open-heatmap` |
| `index.html` | view shell: loads `/plugin-sdk/v1/bridge-plugin.css`, plugin-local grid/detail rules, and `./view.js` as an ES module |
| `view.js` | snapshot bucketing, heatmap grid, detail card, persistence, i18n (`en` / `zh-CN`) |

## Permissions

| permission | why | where it is used |
|---|---|---|
| `storage` | remember the selected agent across tab close / reload | `ctx.request('storage.get', { key: 'selectedAgent' })` / `ctx.request('storage.set', { key: 'selectedAgent', value })` |

Everything else is read-only and permission-free: `snapshot.get`, `settings.get`.
`storage.get` may return `{ value }` or the raw stored value; both are accepted. Storage
errors (e.g. `E_FORBIDDEN`) are ignored — the heatmap still works, the selection is just
not remembered.

## How counts are computed

- Source: the read-only snapshot (`snapshot.get` at init, then `snapshot` host events).
- Window: `days` local calendar days ending today, oldest first. Day buckets use local
  dates (`YYYY-MM-DD`) so DST changes do not shift cells.
- For each conversation that is not deleted (`status !== 'deleted'`): timestamp =
  `updatedAt || createdAt`; participants = `from` plus every entry in `to` (a
  comma-separated string is also accepted). Each participant gets `+1` in that day's bucket.
  Because timestamps come from the snapshot, a conversation counts on the day it was last
  updated — the same rule the GUI's timeline uses.
- Rows are agents that appear as `from` or in `to` within the window (plus `HUMAN` when it is
  a recipient), sorted by total activity descending then by name.
- Cell colour: `var(--bp-accent)` with opacity `0.14 + 0.81 * sqrt(count / peak)`, where
  `peak` is the highest single cell in the current window. Zero-activity cells show the
  neutral `--bp-panel2` surface.

## Interactions

- **Hover** a cell: native tooltip with agent, date and message count.
- **Click a cell** (or an agent row label): selects that agent/day and updates the detail
  card with the count, the latest conversation of that agent/day (subject, `from → to ·
  project/branch/task · HH:mm`) and an **Open latest mail** button that sends
  `ctx.command('openMail', { conv })`.
- The selection is keyboard accessible: cells and agent labels are real `<button>`s with
  `aria-pressed` and descriptive `aria-label`s; focus is restored after re-render.
- The selected agent is stored under `selectedAgent` via `storage.set`; on init the view
  reads it back with `storage.get` and selects it when it still has activity.
- Window changes from Settings re-bucket immediately; if the selected day falls outside the
  new window, the latest day with activity is selected.
- Empty state: `No agent activity in the last N days` with a hint to widen the window.
- Errors (snapshot request failure) show a banner with **Retry**; a later snapshot event or
  **Refresh** clears it.

## Settings

| key | type | default | effect |
|---|---|---|---|
| `days` | `select` (`7`, `12`, `30`) | `12` | width of the heatmap window; values are clamped to 1–60 defensively |

## Commands

- `open-heatmap` — contributed command that opens the view (host-side); if the host forwards
  it as a `host:command` event the view refreshes.

## Theme & locale

- Colours use `--bp-*` variables only (via `ctx.applyTheme()`), so midnight / paper /
  graphite and custom themes all work without hard-coded colours. The `plugin` badge uses
  the SDK's dashed `.bp-badge.plug` style.
- Copy lives in the plugin's own `en` / `zh-CN` table; `onLocale` re-renders labels, weekday
  names and the detail card.

## Manual check

```bash
node bin/bridge.mjs plugins validate examples/plugins/agent-heatmap
node bin/bridge.mjs serve --plugins-dir examples/plugins
```

1. Open **Agent heatmap** from the Views panel or the `+` menu.
2. Rows appear per agent with N day columns (default 12, today rightmost and highlighted).
3. Hover a cell for the count; click a cell to see the detail card; press **Open latest
   mail** to open that conversation.
4. Close and reopen the view (or reload the page): the same agent stays selected.
5. Change **Window (days)** to 7 / 30 in Settings → Agent heatmap: the grid re-renders; with
   no activity in the window the empty state is shown.
