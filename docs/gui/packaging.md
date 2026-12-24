# agent-bridge 安装包（CLI 版 / GUI 版）

> 产物（`dist/`，Windows x64，单文件安装包，目标机器不需要 Node / Rust / NSIS）：
> - `dist/agent-bridge-cli-0.3.0-setup.exe` — **约 116 MB**（CLI 版）
> - `dist/agent-bridge-gui-0.3.0-setup.exe` — **约 224 MB**（GUI 版，内含 Electron 桌面应用）
> - `dist/SHA256SUMS.txt`、`dist/README.txt`

## 1. 两个版本

| | **CLI 版** (`agent-bridge-cli`) | **GUI 版** (`agent-bridge-gui`) |
|---|---|---|
| 面向 | 终端 / 脚本 / MCP 用户 | 桌面普通用户 |
| 安装内容 | `bin\bridge.exe`（独立 CLI+MCP+serve，内嵌 Node 运行时）、`web\dist`、`bin\plugin-sdk\v1`、`examples\plugins`、`icon.ico`、`uninstall.cmd/.ps1`、`README.txt` | 同上 + **`gui\`**（Electron 37 桌面应用：`agent-bridge-gui.exe`、Chromium 资源、`resources\app\{main.cjs,preload.cjs,splash.html,error.html,assets\}`） |
| 用户入口 | **把 `<安装目录>\bin` 加入当前用户 PATH** → 任意新终端直接输入 `bridge`；可选开始菜单 “Agent Bridge CLI” 快捷方式 | 桌面 + 开始菜单 **“Agent Bridge”** 快捷方式 → 打开**独立桌面应用窗口**（Electron，自带图标与任务栏项，**不是浏览器标签页 / 不是 Edge 应用窗口**），窗口内自动连接本机服务 |
| 默认安装目录 | `%LOCALAPPDATA%\Programs\agent-bridge-cli` | `%LOCALAPPDATA%\Programs\agent-bridge-gui` |
| 卸载 | Windows 设置→应用 或 `uninstall.cmd` | 同上 |
| 共享数据 | `%LOCALAPPDATA%\agent-bridge\data`（**两个版本共用**；消息、agents、回执、插件、state） | 同左 |

- 均为**当前用户安装**：只写 `HKCU`（不改系统级 PATH、不要求管理员权限）。
- 安装时若勾选「安装参考插件」，把 `Decision queue`、`Agent heatmap` 复制到 `<data>\plugins\`（已存在的插件目录跳过，不覆盖用户修改）。
- 卸载默认保留数据目录；脚本会询问是否一并删除（`-PurgeData` 可非交互清数据）。卸载会停止从该安装目录启动的 `bridge.exe` **与 `agent-bridge-gui.exe`**、删除桌面/开始菜单快捷方式、移除 PATH 中的该 `bin` 目录、删除 `HKCU\...\Uninstall\AgentBridgeCLI|AgentBridgeGUI`；`-PurgeData` 另外删除共享数据目录以及桌面应用配置目录 `%APPDATA%\Agent Bridge`（Electron 缓存 + localStorage 中的界面设置）。

## 2. 安装程序形态

- 双击 `agent-bridge-*-setup.exe`：为 **PE GUI 子系统**（无黑框控制台），内部是 Node SEA 运行时。
- 启动后在回环地址起一个临时 HTTP 服务（随机端口）承载向导页面：
  - **GUI 版：向导在自己的桌面窗口里打开**（Electron 窗口，无浏览器 / 无地址栏 / 无标签页）。安装器把内嵌的 Electron 运行时解压到 `%TEMP%\agent-bridge-setup-<pid>\`（约 1 s），带 `BRIDGE_WIZARD_URL=http://127.0.0.1:<port>/` 启动 `agent-bridge-gui.exe` 的**向导模式**（独立临时 profile，不与已安装应用抢单实例锁）。点「完成 / 取消」或关闭窗口 → 窗口关闭 → 安装器收到 `/api/quit` 退出，并重试删除临时目录（通常 1–2 s 内清掉）；上次异常退出残留的 `agent-bridge-setup-*` 目录会在下次启动时回收。解压/启动失败时自动退回默认浏览器。
  - **CLI 版**：仍用默认浏览器打开同一向导页面（CLI 版不内嵌 Electron，以保持安装包小）。
- 向导页面（深色、与 GUI 同设计语言）：
  1. 欢迎页（版本、版本特性、共享数据目录说明）
  2. 选项页（安装位置可改、CLI: 加 PATH / 开始菜单 / 参考插件；GUI: 桌面 / 开始菜单 / 参考插件 / 安装后启动）
  3. 安装中（进度条 + 逐步状态：创建目录 → 复制 runtime → Web 资源 → 参考插件 → 桌面应用/卸载程序 → PATH 或快捷方式 → 卸载注册）
  4. 完成页（结果摘要、警告、CLI 快速开始代码块或 GUI「启动 Agent Bridge」按钮）
- 无操作 15 分钟（完成后 3 分钟）自动退出；也可点完成/取消退出。
- 自动化/测试可用参数：`--no-open --port <n> --install-dir <path>`（不起浏览器、固定向导端口、预填路径）。
- 载荷采用 gzip 压缩内嵌（`sea.getRawAsset` + `gunzipSync`），安装时解压写入。**GUI 专属载荷（`payload/gui/**`）只打进 GUI 版安装器**，CLI 版安装器不含 Electron（所以 CLI 版只有约 116 MB）。

## 3. CLI 版入口行为

```text
bridge                     # 快速用法
bridge --help / -h         # 同 help（便捷别名）
bridge --version / -v      # 打印版本
bridge help --all          # 全部命令
bridge register --code me
bridge digest --agent me --project P --branch B --task T
bridge serve --port 4173   # 可选 Web 界面（与 GUI 版同一界面）
bridge plugins list|validate|scaffold|enable|disable
```

- PATH 更新写入 `HKCU\Environment\Path`（去重追加）；**已打开的终端需要新开一个窗口**才生效。
- `bridge.exe` 单独存在时默认数据目录为 `%LOCALAPPDATA%\agent-bridge\data`（`BRIDGE_DATA_DIR` / `--dir` / `BRIDGE_DIR` 可覆盖）；默认监听 127.0.0.1。
- `bridge serve` 在数据目录不存在时会**自动初始化**（`agents.json/mail.jsonl/reads.jsonl/perms.jsonl`）——这是桌面应用首次启动走的路径，全新机器安装后直接双击即可用。

## 4. GUI 版桌面应用（`gui\agent-bridge-gui.exe`）

**形态**：真正的桌面应用窗口，不是网页也不是 Edge `--app` 窗口。

- 外壳是 **Electron 37.0.0**（Chromium 138 + Node 22）：`gui\agent-bridge-gui.exe` 由 Electron 的 `electron.exe` 重命名而来，并用纯 JS 的 `resedit` 重写了 PE 图标与版本资源（图标 = `packaging/assets/icon.ico`，`FileDescription/ProductName = Agent Bridge`，`OriginalFilename = agent-bridge-gui.exe`，版本 `0.3.0`）。
- 应用代码在 `gui\resources\app\`（源：`packaging/gui-electron/`）：
  - `main.cjs` — 主进程：窗口、单实例锁、本地服务生命周期、外链拦截、日志
  - `preload.cjs` — `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true`，只暴露只读标记 `window.bridgeDesktop = { isDesktop, platform, versions }`
  - `splash.html` — 启动页（服务就绪前的品牌加载页）
  - `error.html` — 启动失败页（显示原因、手动命令、日志路径）
- 界面内容仍是同一套 `web/dist` React 前端（由 `bridge.exe serve` 在 127.0.0.1 提供），但渲染在应用自己的窗口里：独立任务栏项、独立图标、原生标题栏，无地址栏/无标签页/无浏览器菜单（`Menu.setApplicationMenu(null)`）。
- **行为**：
  1. 启动即显示 splash，扫描 `127.0.0.1:4173–4182` 的 `/api/health`；有已运行的本服务（例如 CLI 已 `bridge serve`）就直接复用，不重复起进程；
  2. 否则以隐藏窗口 spawn `<installDir>\bin\bridge.exe serve --host 127.0.0.1 --port <p>`，轮询 `/api/health`（每端口最多 9s），成功后窗口加载 `http://127.0.0.1:<p>/`；
  3. **只结束自己启动的服务**：关闭窗口 → `window-all-closed` → `before-quit` 时 kill 该子进程；复用的外部服务不会被关掉；
  4. 单实例：重复双击只聚焦已有窗口（`app.requestSingleInstanceLock()`）；
  5. 窗口内指向非本机/非本服务的链接一律拦截并交给系统默认浏览器；禁止 `window.open` 新建 Electron 窗口；
  6. 运行中服务进程意外退出 → 窗口切到 `error.html` 提示重启；
  7. 日志追加到 `%LOCALAPPDATA%\agent-bridge\gui.log`（>512 KB 轮转 `.1`）；界面偏好（主题、布局、候选区权重等）存于 `%APPDATA%\Agent Bridge`（Electron userData 的 localStorage）。
- **数据目录（连接已有数据）**：默认 `bridge.exe serve` 使用 `%LOCALAPPDATA%\agent-bridge\data`（安装时由示例插件创建，通常是空的）。如果 agent 实际写入别处（例如仓库内的 `data\` 目录），可让桌面应用指向那份数据，优先级：`--data-dir=<路径>` 启动参数 > 环境变量 `BRIDGE_DATA_DIR` > 配置文件 `%LOCALAPPDATA%\agent-bridge\gui.config.json`（`{ "dataDir": "<repo>\\data" }`）> 默认目录。启动时日志记录 `data dir override: <路径>`，实际以 `bridge.exe serve ... --dir <路径>` 传入；复用已有服务时会校验 `/api/health` 返回的 `dataDir`，同端口但数据目录不同的服务不会被复用（改在下一个端口起自己的服务）。顶栏会显示当前数据目录。
- **设置 → 数据（Settings → Data）**：显示当前数据目录、来源（默认 / 自定义 / 环境变量 / 启动参数）、默认目录、文件数与总体积；可手动填目标目录，或点「选择文件夹…」用 Electron 原生目录对话框：
  - 勾选「同时把现有数据移动到新目录」（默认）：二次确认后停止自有服务 → 复制全部数据（`agents.json`/`mail.jsonl`/`reads.jsonl`/`perms.jsonl`/`plugins`/`state`）→ 校验 `agents.json` → 删除旧目录（失败只告警）→ 写 `gui.config.json` → 用 `--dir <新目录>` 重启服务 → 重载窗口。目标目录必须为空或不存在，且不能与当前目录重叠；当前服务若是外部启动（如命令行 `bridge serve`）会拒绝移动。
  - 取消勾选「仅切换目录」：不移动文件，直接让服务指向目标目录（已有数据直接用；不存在/空目录自动初始化为空数据）。
  - 失败处理：尚未移动数据时恢复原配置并重启旧目录服务；复制完成后若服务启动失败，保留新配置并提示数据已在新目录。
  - 非桌面窗口（浏览器直接开 `bridge serve`）只读显示，并提示用 `--dir` / `BRIDGE_DATA_DIR` / `gui.config.json`。
- **安装器安装位置选择**：向导第 2 页「安装位置」可直接编辑（默认 `%LOCALAPPDATA%\Programs\agent-bridge-gui` / `agent-bridge-cli`）；原生向导窗口额外显示「浏览…」按钮（调用系统文件夹选择对话框），「默认路径」恢复默认值；`--install-dir` 仍可预填。
- **调试/测试开关**：
  - `BRIDGE_RUNTIME_EXE=<bridge.exe 路径>`、`BRIDGE_INSTALL_DIR=<安装根>`：显式指定运行时（开发/测试用）
  - `BRIDGE_WIZARD_URL=<向导 URL>`：安装向导模式 —— 不启动/复用本地服务，只开一个加载该 URL 的窗口（`com.agentbridge.setup`，profile 在运行时同目录 `wizard-profile`），窗口关闭时通知安装器退出
  - `BRIDGE_GUI_DEVTOOLS=1`：允许 `F12` / `Ctrl+Shift+I` 打开 DevTools（默认关闭）
  - 标准 Chromium 开关也可直接作为参数传入，例如 `--remote-debugging-port=9333`（自动化验证用）
  - 安装器侧：`--no-open`（不自动打开向导；自动化用）、`--port <n>`、`--install-dir <path>`、`--wizard-debug-port <n>`（配合 `--no-open` 仅开原生向导并附带来调试端口）
- **说明**：GUI 版安装向导也已是独立桌面窗口；只有 CLI 版安装器仍用浏览器临时页面。安装器自身运行日志写在 `%LOCALAPPDATA%\agent-bridge\installer.log`（原生向导耗时、关闭、临时目录清理重试次数），桌面应用日志在 `gui.log`。

## 5. 构建（复现）

前置：Windows x64、Node 22（`web/` 下已 `npm install`，含 devDependencies `esbuild`、`postject`、`resedit`）；首次构建需联网下载一次 Electron 压缩包（会缓存到 `build/electron/electron-v37.0.0-win32-x64.zip`，之后离线可重复构建）。

```bash
cd agent-bridge
node packaging/build-installers.mjs
```

步骤：`web` 构建 → esbuild 把 `bin/bridge.mjs`+`serve.mjs`+`plugins.mjs` 打成单个 CJS → Node SEA 生成 `build/sea/bridge.exe` → 取 `build/electron/` 的 Electron 37（不存在则从 npmmirror / GitHub 下载并解压）→ 组装 `build/sea/gui-app/`（`electron.exe` 改名 `agent-bridge-gui.exe`，剔除 `LICENSES.chromium.html`、`default_app.asar` 与多余语言包只留 `en-US`+`zh-CN`，写入 `resources/app/`，用 resedit 打图标与版本信息）→ gzip 压缩载荷（bridge.exe、web/dist、plugin-sdk、examples、assets、`gui/**`、卸载脚本、向导 HTML）→ 按 CLI/GUI 两个 edition 分别 esbuild 打包 `packaging/installer/install-core.cjs`（`__EDITION__`/`__APP_VERSION__` define）→ SEA 生成安装器（CLI 版只注入不含 `payload/gui/**` 的资产集）→ postject 注入 → 改 PE 子系统为 GUI → 输出 `dist/*.exe`、`dist/SHA256SUMS.txt`、`dist/README.txt`。

源码位置：
- `packaging/gui-electron/` — 桌面应用外壳：`package.json`、`main.cjs`、`preload.cjs`、`splash.html`、`error.html`
- `packaging/installer/install-core.cjs` — 安装器运行时（向导 HTTP、解压安装、PATH/快捷方式/注册表、启动桌面应用、卸载信息）
- `packaging/installer/wizard.html` — 安装向导界面
- `packaging/launcher/uninstall.ps1|.cmd` — 卸载脚本（`%%UNINSTALL_KEY%%`/`%%APP_NAME%%` 安装时替换）
- `packaging/assets/icon.ico|icon.png|README.txt` — 图标与安装目录说明
- `packaging/build-installers.mjs` — 构建脚本

## 6. 安全与签名说明

- **不使用 VBScript / 批处理启动器**：早期 `agent-bridge-gui.vbs` 会被安全软件（如火绒）按 `TrojanDownloader/VBS.Agent.*` 启发式拦截并删除；现桌面应用入口是 Electron `agent-bridge-gui.exe`，无脚本、无网络下载行为（运行时完全离线，只连 `127.0.0.1`）。
- 桌面窗口：`contextIsolation` 开、`nodeIntegration` 关、`sandbox` 开；渲染进程无 Node 权限；插件仍运行在 `sandbox="allow-scripts"` 的 iframe + CSP 里（见 `docs/gui/plugin-spec.md`）。
- 当前 exe **未做代码签名**：首次运行可能触发 Windows SmartScreen「未知发布者」提示（点“更多信息→仍要运行”）；正式分发前建议用 Authenticode 证书签名两个安装器及 `bridge.exe`、`agent-bridge-gui.exe`。
- 安装器只回环监听、只写当前用户目录与 HKCU。

## 7. 已做验收（2026-12-22，本机实测）

- **构建**：`node packaging/build-installers.mjs` 51–57s 完成；`bridge.exe` 83.3 MB、桌面外壳 25 文件 236 MB（剔除多余语言包后）、载荷 gz 140.9 MB；CLI 安装包 116.2 MB、GUI 安装包 224.0 MB；`resedit` 成功改写 1 个图标组 + 1 份版本信息。
- **全新机器 GUI 安装 → 启动（真实安装路径）**：
  - 安装器 `--no-open --port 47801 --install-dir build\test-install-gui`：7 步全 done、无 warning、耗时 3.1s；安装目录 321 MB；桌面 `%USERPROFILE%\Desktop\Agent Bridge.lnk` 与开始菜单 `Agent Bridge.lnk` 均指向 `<install>\gui\agent-bridge-gui.exe`；注册项 `AgentBridgeGUI`（`EstimatedSize≈330 MB`）。
  - 先删除 `%LOCALAPPDATA%\agent-bridge\data` 模拟全新机器（装参考插件后又被删掉），启动 `gui\agent-bridge-gui.exe`：日志 `started ...\bin\bridge.exe serve --port 4173`；CDP 查到页面 `http://127.0.0.1:4173/`、`document.title=agent-bridge`；页面内 `window.bridgeDesktop={isDesktop:true,platform:'win32',versions:{electron:'37.0.0',chrome:'138.0.7204.35'}}`，UA 含 `AgentBridge/0.3.0 ... Electron/37.0.0`；`/api/health` 200、`/api/plugins` 两插件 ok、数据目录四个文件被自动创建。
  - CDP 截图确认界面正常渲染（收件箱/关系图/编辑器 + 状态栏 `127.0.0.1:4173`），两个插件 iframe 均加载。
  - **单实例**：再次运行 exe，580ms 内以 exit 0 退出，原窗口保持不变。
  - **服务复用**：先在 4174 手动 `bridge.exe serve`，再启动桌面应用 → 日志 `reusing running service on 127.0.0.1:4174`、页面加载 4174；关闭窗口后 4174 的外部服务仍 200。
  - **关闭即回收**：对窗口 `CloseMainWindow()` → 全部 `agent-bridge-gui.exe` 进程退出、它启动的 `bridge.exe` 退出、4173 端口关闭。
- **GUI 卸载**：`uninstall.ps1 -PurgeData` 后安装目录、桌面/开始菜单快捷方式、`AgentBridgeGUI` 注册项、数据目录、`%APPDATA%\Agent Bridge` 全部消失，无残留进程。
- **CLI 版冒烟（载荷拆分后）**：安装 7 步 done、`bridge.exe --version → agent-bridge 0.3.0`、用户 PATH 追加 `<install>\bin`；`uninstall.ps1 -PurgeData` 后安装目录、注册项移除且 PATH 不再含测试路径。
- **单元测试**：`npm test` 42/42 通过（新增 1 条：`serve` 自动初始化缺失数据目录）。
- **原生安装向导窗口（GUI 版，最终构建实测）**：
  - 双击安装器后不再弹浏览器：`installer.log` 记录 `native wizard opened in ~1.0 s`（解压内嵌 Electron 到 `%TEMP%\agent-bridge-setup-<pid>\` 并启动向导窗口）；CDP 核对窗口页面为 `http://127.0.0.1:<port>/`、标题 `安装 Agent Bridge`、916×660、无横向滚动条；截图确认为完整向导界面（欢迎 / 选项 / 安装中 / 完成 四页）。
  - 用真实点击驱动（`#btnNext` → `#btnInstall` → `#btnFinish`）：安装 2.7 s 完成，完成页显示安装位置 / 数据目录 / 快捷方式 / 参考插件与 `启动 Agent Bridge`、`完成` 按钮；`launchAfter` 默认勾选时安装好的桌面应用同时在 4173 正常运行（向导窗口与已装应用各自独立的 Electron profile，不抢单实例锁）。
  - 点「完成」：向导窗口关闭 → 安装器 `/api/quit` 退出（1.5 s 内）→ `%TEMP%` 中临时目录被清掉（日志：`temp remove attempt 1 failed: EBUSY ...` → `temp removed after 3 tries`，因关闭中的 Electron/安全软件短暂占用做 0.5s 级重试）；再次启动安装器会回收上次异常退出遗留的 `agent-bridge-setup-*`。
  - 异常/回退路径：`--no-open` 且非调试模式不弹向导（自动化安装）；`IS_CLI` 或解压失败时退回浏览器打开同一页面。
  - 最终状态（本机保留的正式安装）：`%LOCALAPPDATA%\Programs\agent-bridge-gui`，桌面/开始菜单快捷方式、`AgentBridgeGUI` 卸载项（`DisplayIcon` 指向安装目录 `icon.ico`）、参考插件 2 个，应用窗口 `Agent Bridge` 正在 4173 运行，无临时目录残留。
