# agent-bridge 安装包（CLI 版 / GUI 版）

> 产物：`dist/agent-bridge-cli-1.0.0-setup.exe`、`dist/agent-bridge-gui-1.0.0-setup.exe`（各约 149 MB，Windows x64，单文件安装包，目标机器不需要 Node / Rust / NSIS）。

## 1. 两个版本

| | **CLI 版** (`agent-bridge-cli`) | **GUI 版** (`agent-bridge-gui`) |
|---|---|---|
| 面向 | 终端 / 脚本 / MCP 用户 | 桌面普通用户 |
| 安装内容 | `bin\bridge.exe`（独立 CLI+MCP+serve，内嵌 Node 运行时）、`web\dist`、`bin\plugin-sdk\v1`、`examples\plugins`、`icon.ico`、`uninstall.cmd/.ps1`、`README.txt` | 同上 + **`agent-bridge-gui.exe`**（GUI 启动器，独立 exe、无控制台窗口、无 VBScript） |
| 用户入口 | **把 `<安装目录>\bin` 加入当前用户 PATH** → 任意新终端直接输入 `bridge`；可选开始菜单 “Agent Bridge CLI” 快捷方式 | 桌面 + 开始菜单 **“Agent Bridge”** 快捷方式 → 启动本地服务（127.0.0.1:4173–4182）并以 Edge 应用窗口打开界面（无 Edge 时退回默认浏览器） |
| 默认安装目录 | `%LOCALAPPDATA%\Programs\agent-bridge-cli` | `%LOCALAPPDATA%\Programs\agent-bridge-gui` |
| 卸载 | Windows 设置→应用 或 `uninstall.cmd` | 同上 |
| 共享数据 | `%LOCALAPPDATA%\agent-bridge\data`（**两个版本共用**；消息、agents、回执、插件、state） | 同左 |

- 均为**当前用户安装**：只写 `HKCU`（App Paths 不用、不改系统级 PATH、不要求管理员权限）。
- 安装时若勾选「安装参考插件」，把 `Decision queue`、`Agent heatmap` 复制到 `<data>\plugins\`（已存在的插件目录跳过，不覆盖用户修改）。
- 卸载默认保留数据目录；脚本会询问是否一并删除（`-PurgeData` 可非交互清数据）。卸载会停止从该安装目录启动的 `bridge.exe`、删除桌面/开始菜单快捷方式、移除 PATH 中的该 `bin` 目录、删除 `HKCU\...\Uninstall\AgentBridgeCLI|AgentBridgeGUI`。

## 2. 安装程序形态

- 双击 `agent-bridge-*-setup.exe`：为 **PE GUI 子系统**（无黑框控制台），内部是 Node SEA 运行时。
- 启动后在本机回环地址起一个临时 HTTP 服务（随机端口），自动用默认浏览器打开安装向导（深色、与 GUI 同设计语言）：
  1. 欢迎页（版本、版本特性、共享数据目录说明）
  2. 选项页（安装位置可改、CLI: 加 PATH / 开始菜单 / 参考插件；GUI: 桌面 / 开始菜单 / 参考插件 / 安装后启动）
  3. 安装中（进度条 + 逐步状态：创建目录 → 复制 runtime → Web 资源 → 参考插件 → 卸载程序/启动器 → PATH 或快捷方式 → 卸载注册）
  4. 完成页（结果摘要、警告、CLI 快速开始代码块或 GUI「启动 Agent Bridge」按钮）
- 无操作 15 分钟（完成后 3 分钟）自动退出；也可点完成/取消退出。
- 自动化/测试可用参数：`--no-open --port <n> --install-dir <path>`（不起浏览器、固定向导端口、预填路径）。
- 载荷采用 gzip 压缩内嵌（`sea.getRawAsset` + `gunzipSync`），安装时解压写入。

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

## 4. GUI 版启动器（`agent-bridge-gui.exe`）

- 与 `bridge.exe` 同一份运行时打包，仅 PE Subsystem 从 3（Console）改为 2（Windows GUI）→ 双击不出现黑色终端窗口，也不会被安全软件误报为脚本下载器。
- 行为：检查 4173–4182 是否已有本服务 → 有则复用；否则以隐藏窗口启动 `<installDir>\bin\bridge.exe serve --port <p>` 并轮询 `/api/health`（每端口最多约 4.5s）→ 用 `msedge.exe --app=http://127.0.0.1:<p>/ --window-size=1440,900` 打开独立窗口（找不到 Edge 则 `start` 默认浏览器）。
- 失败时写日志 `%LOCALAPPDATA%\agent-bridge\launcher.log` 并弹 Windows 消息框提示。
- 测试开关：环境变量 `BRIDGE_LAUNCHER_NO_BROWSER=1` 时只启动/复用服务，不开窗口（自动化用）。

## 5. 构建（复现）

前置：Windows x64、Node 22（含 `web/node_modules`：`npm install`，需 `esbuild` 与 devDependency `postject`）。

```bash
cd agent-bridge
node packaging/build-installers.mjs
```

步骤：`web` 构建 → esbuild 把 `bin/bridge.mjs`+`serve.mjs`+`plugins.mjs` 打成单个 CJS → Node SEA 生成 `build/sea/bridge.exe` → 复制一份并改 PE 子系统生成 `build/sea/agent-bridge-gui.exe` → 压缩载荷（web/dist、plugin-sdk、examples、assets、启动器/卸载脚本、向导 HTML）→ 按 CLI/GUI 两个 edition 分别 esbuild 打包 `packaging/installer/install-core.cjs`（`__EDITION__`/`__APP_VERSION__` define）→ SEA 生成安装器 → postject 注入 → 改 PE 子系统为 GUI → 输出 `dist/*.exe`、`dist/SHA256SUMS.txt`、`dist/README.txt`。

源码位置：
- `packaging/installer/install-core.cjs` — 安装器运行时（向导 HTTP、解压安装、PATH/快捷方式/注册表、启动器调用、卸载信息）
- `packaging/installer/wizard.html` — 安装向导界面
- `packaging/launcher/uninstall.ps1|.cmd` — 卸载脚本（`%%UNINSTALL_KEY%%`/`%%APP_NAME%%` 安装时替换）
- `packaging/assets/icon.ico|icon.png|README.txt` — 图标与安装目录说明
- `packaging/build-installers.mjs` — 构建脚本

## 6. 安全与签名说明

- **不使用 VBScript / 批处理启动器**：早期 `agent-bridge-gui.vbs` 会被安全软件（如火绒）按 `TrojanDownloader/VBS.Agent.*` 启发式拦截并删除；现 GUI 启动器为原生 PE `agent-bridge-gui.exe`，无脚本、无网络下载行为。
- 当前 exe **未做代码签名**：首次运行可能触发 Windows SmartScreen「未知发布者」提示（点“更多信息→仍要运行”）；正式分发前建议用 Authenticode 证书签名两个安装器及 `bridge.exe`、`agent-bridge-gui.exe`。
- 安装器只回环监听、只写当前用户目录与 HKCU；插件侧仍是 `sandbox="allow-scripts"` iframe + CSP 隔离。

## 7. 已做验收（2026-12-22，本机实测）

- CLI 安装（`addToPath:false` 与 `true` 两种）：9 文件 + 9 参考插件文件复制、`bridge.exe --version`、`web/dist`/plugin-sdk/plugins 均正常；`bridge.exe serve` 在空数据目录自动初始化，`/`、`/api/health`、`/api/plugins`（2 插件 ok）、`/plugin-sdk/v1/*`、`/plugins/decision-queue/index.html` 全部 200。
- CLI PATH 入口：安装后用户 PATH 追加 `<install>\bin`，开始菜单 `Agent Bridge CLI.lnk` 创建，卸载注册项 `AgentBridgeCLI` 正确；运行 `uninstall.ps1 -PurgeData` 后 PATH 与安装前**逐字节一致**、快捷方式/注册项/目录均移除。
- GUI 安装：桌面 + 开始菜单 `Agent Bridge.lnk` 创建且指向 `agent-bridge-gui.exe`，卸载项 `AgentBridgeGUI` 正确；启动器实测在 4173 拉起本地服务（`/api/health` 200、界面 200、插件 ok）；`uninstall.ps1 -PurgeData` 停止服务、删除快捷方式/注册项/数据目录/安装目录。
- 安装器体积：CLI/GUI 各 149.0 MB（`dist/SHA256SUMS.txt` 记录 SHA-256）。
