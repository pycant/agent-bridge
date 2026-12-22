# agent-bridge reference plugins (Plugin SDK v1)

Two small reference plugins that exercise every part of the plugin contract in
`docs/gui/plugin-spec.md` (`apiVersion: 1`). They double as the SDK usage examples and as
E2E fixtures for the GUI.

| Plugin | id | View key | View id | Permissions | Settings | Command |
|---|---|---|---|---|---|---|
| Decision queue | `decision-queue` | `decisions` | `plugin:decision-queue:decisions` | `open-mail`, `ack` | `hideAcked` (toggle, default `true`) | `open-decisions` |
| Agent heatmap | `agent-heatmap` | `heatmap` | `plugin:agent-heatmap:heatmap` | `storage` | `days` (select 7/12/30, default `12`) | `open-heatmap` |

```
examples/plugins/
  README.md
  decision-queue/            # open HUMAN decision_request conversations as cards
    manifest.json
    index.html               # loads /plugin-sdk/v1/bridge-plugin.css + ./view.js (module)
    view.js
    README.md
  agent-heatmap/             # per-agent daily message density over the last N days
    manifest.json
    index.html
    view.js
    README.md
  platform-reminder/         # notifier plugin (kind: notifier): writes unread reminders per platform
    manifest.json
    notify.cjs
    README.md
```

> `platform-reminder` is not a view plugin: it declares `"kind": "notifier"` and runs when new
> unread mail arrives for agents on the matching platforms (`platforms: ["*"]` = every platform).
> See `docs/gui/plugin-spec.md` §8.5.

## Try them

They are normal plugin folders, so nothing special is needed:

```bash
# Serve the GUI with the examples directory as the plugin directory
node bin/bridge.mjs serve --plugins-dir examples/plugins

# Or copy a plugin into the default user plugin directory
#   <dataDir>/plugins/<id>/   (default: ./data/plugins/)
# and start `bridge serve` without --plugins-dir.
```

`bridge serve` exposes the SDK at `/plugin-sdk/v1/bridge-plugin.js` and
`/plugin-sdk/v1/bridge-plugin.css`. Each view is loaded in
`<iframe sandbox="allow-scripts">` and talks to the host only through `postMessage`.

Validate a manifest / entry file before shipping:

```bash
node bin/bridge.mjs plugins validate examples/plugins/decision-queue
node bin/bridge.mjs plugins validate examples/plugins/agent-heatmap
```

## What the plugins rely on (protocol contract)

All messages are plain objects carrying `v: 1` and `type`. Outgoing messages use
`targetOrigin: '*'` (the sandboxed iframe has an opaque origin); both sides verify
`event.source`.

| Direction | Type | Shape used by the examples |
|---|---|---|
| plugin → host | `plugin:ready` | `{v:1, type:'plugin:ready'}` sent once when the module runs |
| host → plugin | `host:init` | `{v:1, type:'host:init', pluginId, viewKey, apiVersion, theme:{mode?, tokens}, locale, settings, permissions, viewState?, initialSnapshot?}` |
| host → plugin | `host:event` | `{v:1, type:'host:event', event, payload}` — `snapshot` (payload = snapshot object or `{snapshot}`; both examples send full snapshots, and if a summary without `conversations` arrives they fall back to `snapshot.get`), `theme`, `locale`, `settings`, `resize`, `selection` |
| host → plugin | `host:command` | `{v:1, type:'host:command', command, params?}` |
| host → plugin | `host:response` | `{v:1, type:'host:response', id, ok:true, data}` or `{v:1, type:'host:response', id, ok:false, error:{code,message}}` (`id` echoed verbatim) |
| plugin → host | `plugin:request` | `{v:1, type:'plugin:request', id, method, params}` |
| plugin → host | `plugin:command` | `{v:1, type:'plugin:command', command, params}` — `openMail {conv}`, `openView {key}`, `toast {kind, text}`, `copy {text}`, `setTitle {text}` |

`plugin:request` methods used by the examples:

| method | params | permission | used by |
|---|---|---|---|
| `snapshot.get` | `{}` | — | both |
| `settings.get` | `{}` | — | both (values object is expected; `{settings}` / `{values}` wrappers also accepted) |
| `conversations.show` | `{conv, range:'0-240'}` | — | decision-queue preview (expects `body`, or `messages[].body` / `versions[].body`) |
| `actions.ack` | `{conv}` | `ack` | decision-queue Ack |
| `storage.get` | `{key}` | `storage` | agent-heatmap selected agent (`{value}` or raw value accepted) |
| `storage.set` | `{key, value}` | `storage` | agent-heatmap selected agent |

`settings` in `host:init` / `settings.get` / `settings` events is a flat object of that
plugin's setting values, e.g. `{ "hideAcked": true }` or `{ "days": 12 }`.

The SDK keeps the theme contract: `ctx.applyTheme()` writes the host tokens to `--bp-*`
CSS variables (`--bp-bg`, `--bp-panel`, `--bp-panel2`, `--bp-elev`, `--bp-border`,
`--bp-border2`, `--bp-ink`, `--bp-muted`, `--bp-faint`, `--bp-accent`, `--bp-accent-ink`,
`--bp-accent-soft`, `--bp-ok`, `--bp-warn`, `--bp-danger`, `--bp-info`) and sets
`<html data-theme="dark|light">`. Token keys may be camelCase (`accentInk`, `accentSoft`),
kebab-case (`accent-ink`, `accent-soft`) or `--`-prefixed. Missing tokens fall back to the
built-in base theme of the detected mode, so custom themes with only a subset of tokens
stay readable. If `theme.mode` is omitted, the SDK derives it from the luminance of `bg`.

## Writing your own plugin

1. Create `<dataDir>/plugins/<id>/manifest.json` (id `^[a-z0-9][a-z0-9-]{1,31}$`, `version`
   semver, `apiVersion: 1`, `main` inside the plugin folder, declare only the permissions
   you need).
2. Add `index.html` with `<link rel="stylesheet" href="/plugin-sdk/v1/bridge-plugin.css">`
   and `<script type="module" src="./view.js"></script>` (no inline scripts — the host CSP
   only allows `script-src 'self'`).
3. In `view.js`:

```js
import { definePlugin, escapeHtml } from '/plugin-sdk/v1/bridge-plugin.js';

definePlugin({
  async onInit(ctx) {
    ctx.applyTheme();
    const snap = await ctx.request('snapshot.get');
    // render into #app using --bp-* variables …
  },
  onEvent(event, payload) { if (event === 'snapshot') { /* re-render */ } },
  onSettings(settings) { /* re-render */ },
  onLocale(locale) { /* re-render with your own copy table */ },
});
```

4. Put a `README.md` next to the manifest describing purpose and permissions.

## Boundaries

- No external network, no CDN, no remote fonts, no inline scripts (`connect-src 'none'`).
- No direct access to the host DOM, cookies, `localStorage` or `/api`: only the RPC methods
  in `docs/gui/plugin-spec.md` §4, checked against the declared permissions.
- Missing permissions surface as `E_FORBIDDEN`; both examples catch request errors and
  show an inline message plus a `toast` command instead of failing.
- Never embed secret values in a plugin; `data/plugins/` is not tracked by git, while
  `examples/plugins/` is.
