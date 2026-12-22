# decision-queue — reference plugin

Shows open `decision_request` conversations addressed to `HUMAN` as actionable cards inside
a dockable `Decision queue` view. Built with the agent-bridge Plugin SDK v1
(`/plugin-sdk/v1/bridge-plugin.js`), no build step and no dependencies.

## Files

| File | Purpose |
|---|---|
| `manifest.json` | id `decision-queue`, `apiVersion: 1`, view `decisions` → `plugin:decision-queue:decisions`, settings section `decision-queue`, command `open-decisions` |
| `index.html` | view shell: loads `/plugin-sdk/v1/bridge-plugin.css`, a few plugin-local rules, and `./view.js` as an ES module |
| `view.js` | all logic: snapshot filtering, rendering, Ack, Open, lazy message preview, i18n (`en` / `zh-CN`) |

## Permissions

| permission | why | where it is used |
|---|---|---|
| `open-mail` | open the selected conversation in the host's Mail view | `ctx.command('openMail', { conv })` on **Open** |
| `ack` | acknowledge a request as `HUMAN` | `ctx.request('actions.ack', { conv })` on **Ack** |

Everything else is read-only and permission-free: `snapshot.get`, `settings.get`,
`conversations.show`. If the host denies `actions.ack` (`E_FORBIDDEN`), the card shows an
inline error and a toast — the plugin keeps working.

## What it shows

- Conversations from the snapshot with `kind === 'decision_request'` and `status === 'open'`,
  newest `updatedAt` first. (`snapshot.conversations` may be an array or a keyed object.)
- Each card: a `decision_request` badge (accent dot + monospace-free label), optional
  `acknowledged` / `high` / `vN` badges, the subject, and the meta line
  `from → HUMAN · project/branch/task`.
- **Preview** lazily calls `conversations.show { conv, range: '0-240' }` and renders the
  escaped body (`white-space: pre-wrap`) under the card; pressing again collapses it.
  Loaded previews and inline errors survive snapshot re-renders.
- **Open** sends the `openMail` host command.
- **Ack** calls `actions.ack`, marks the conversation acknowledged locally for instant
  feedback, then refreshes from `snapshot.get`. Acknowledged cards show an `acknowledged`
  badge and a disabled button; when the setting below is on they disappear.
- **Refresh** re-fetches `snapshot.get`; failures show a banner with **Retry** instead of
  blanking the view.
- Empty state: `No open decisions` (plus a hint when everything is hidden by the setting).

## Settings

| key | type | default | effect |
|---|---|---|---|
| `hideAcked` | `toggle` | `true` | hide requests whose `readBy` already includes `HUMAN`. When off, acknowledged cards stay visible with an `acknowledged` badge; the header shows how many are hidden. |

Settings are read from `host:init.settings` and `settings.get`, and refreshed on every
`settings` host event (the SDK calls `onSettings`, the view re-renders).

## Commands

- `open-decisions` — contributed command that opens the view (host-side); if the host
  forwards it as a `host:command` event the view simply refreshes.

## Lifecycle & events

- `onInit`: `ctx.applyTheme()`, optional instant render from `ctx.initialSnapshot`, then
  `snapshot.get` and `settings.get` in parallel.
- `onEvent('snapshot', …)`: re-renders from the new snapshot (throttling is the host's job).
- `onSettings`, `onLocale`, `onTheme`: re-render with the new values (theme colours come
  from `--bp-*` CSS variables, so theme switches need no hard-coded colours).
- Title: `ctx.command('setTitle', { text: 'Decision queue (N)' })` while N requests await
  acknowledgment, otherwise `Decision queue`.
- Locale: the plugin ships its own `en` / `zh-CN` copy table; the host does not translate
  plugin text.

## Manual check

```bash
node bin/bridge.mjs plugins validate examples/plugins/decision-queue
node bin/bridge.mjs serve --plugins-dir examples/plugins
```

1. Open **Decision queue** from the Views panel or the `+` menu.
2. Cards appear for open HUMAN decision requests; **Open** opens `mail:<conv>`.
3. **Ack** removes the card (with `hideAcked: true`) and shows a toast.
4. Turn **Hide acknowledged requests** off in Settings → Decision queue → acknowledged cards
   remain visible with an `acknowledged` badge.
5. Switch theme / language: the view stays readable and re-renders its labels.
