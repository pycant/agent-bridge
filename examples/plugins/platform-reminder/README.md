# Platform reminder queue (`platform-reminder`)

A **notifier plugin** (`kind: "notifier"`). When a conversation is created or revised, the bridge
looks at each recipient agent's `platform` and runs every enabled notifier plugin whose
`platforms` list matches (or is `["*"]`). This example writes the unread digest to disk so a
platform adapter can import it into that platform's conversation:

```
<dataDir>/state/reminders/<platform>/<agent>.json   latest unread digest (overwritten)
<dataDir>/state/reminders/<platform>/<agent>.log    append-only one-liners
```

## Manifest

```json
{
  "id": "platform-reminder",
  "name": "Platform reminder queue",
  "version": "1.0.0",
  "apiVersion": 1,
  "kind": "notifier",
  "platforms": ["*"],
  "entry": "notify.cjs"
}
```

## Payload (passed to `notify(payload, ctx)`)

```json
{
  "event": "unread-reminder",
  "at": "2026-12-22T12:00:00.000Z",
  "platform": "codex",
  "agent": { "code": "studio-dev", "name": "Studio Dev", "role": "builder", "platform": "codex" },
  "unreadCount": 2,
  "conversations": [
    { "conv": "c-…", "ver": 2, "from": "main", "subject": "…", "kind": "task", "priority": "normal",
      "project": "studio", "branch": "ep/x", "task": "t1", "updatedAt": "…", "bodyPreview": "…" }
  ],
  "trigger": { "type": "create", "conv": "c-…" },
  "bridge": { "dataDir": "C:\\Users\\…\\agent-bridge\\data" }
}
```

`ctx` = `{ pluginId, pluginDir, dataDir, platform, agent }`. `entry` plugins run in-process (5s
timeout) — keep them fast and non-blocking; do heavy work in a detached process.

## Other modes

- **command** plugin: omit `entry` and set `"command": "<shell command>"`; the bridge runs it with
  the payload on stdin, `BRIDGE_NOTIFY_JSON` / `BRIDGE_PLATFORM` / `BRIDGE_AGENT` / `BRIDGE_UNREAD`
  / `BRIDGE_DATA_DIR` / `BRIDGE_PLUGIN_DIR` in env, and `{pluginDir}` `{dataDir}` `{platform}`
  `{agent}` placeholders expanded. Exit code 0 = delivered.
- **platform-specific** plugin: set `"platforms": ["codex"]` (or `["claude-code"]`, `["workbuddy"]`,
  …) so only agents on that platform trigger it.

Every attempt (ok / error / ms) is appended to `<dataDir>/notify.jsonl`.

## Manage

```bash
bridge plugins validate platform-reminder
bridge plugins list
bridge plugins disable platform-reminder
bridge plugins enable platform-reminder
```
