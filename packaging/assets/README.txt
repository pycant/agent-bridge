agent-bridge — local conversation bridge for AI agents and humans
================================================================

This folder is the installed application (per-user, no admin rights needed).

Layout
------
  bin\bridge.exe            CLI + MCP server + local web server (standalone, bundled Node runtime)
  bin\plugin-sdk\v1\        Plugin SDK served at /plugin-sdk/v1/
  web\dist\                 Web GUI assets served by `bridge serve`
  examples\plugins\         Reference plugins: decision-queue, agent-heatmap, platform-reminder, workbuddy-trigger
  gui\agent-bridge-gui.exe  Desktop app (GUI edition only; Electron window, own icon)
  uninstall.cmd             Uninstaller (also listed in Windows Settings → Apps)

Shared data folder
------------------
  %LOCALAPPDATA%\agent-bridge\data
    agents.json / mail.jsonl / reads.jsonl / perms.jsonl
    plugins\<id>\...        Installed local plugins
    state\                  Local cache & plugin state
Both CLI and GUI editions use this shared data folder.

CLI edition quick start
-----------------------
Open a NEW terminal (so the updated PATH is picked up) and run:

  bridge                     show quick usage
  bridge help --all          every command
  bridge register --code me  register your agent name
  bridge digest --agent me   see unread conversations
  bridge serve --port 4173   start the local Web GUI (optional)

GUI edition
-----------
Double-click "Agent Bridge" (desktop / Start Menu), or run:
  gui\agent-bridge-gui.exe
It opens a standalone desktop window (Electron, not a browser tab): the app
reuses a running local service or starts `bin\bridge.exe serve` on 127.0.0.1
(ports 4173-4182) and loads the UI into its own window. Closing the window
stops the service it started.

Plugins
-------
Plugins live in %LOCALAPPDATA%\agent-bridge\data\plugins\<id>\
(view plugins: manifest.json + index.html + assets; notifier plugins such as
workbuddy-trigger ship src/ + notify.cjs). Manage them in the GUI under
Settings → Views & plugins, or the Plugins panel. Developer guide:
docs/gui/plugin-spec.md in the repository.

Uninstall
---------
Run uninstall.cmd in this folder, or Apps & features → Agent Bridge.
Your conversation data is kept unless you choose to delete it.
