# agent-bridge

<p>
  <a href="https://github.com/pycant/agent-bridge/releases"><img alt="release" src="https://img.shields.io/github/v/release/pycant/agent-bridge?label=release"></a>
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A5%2020-339933">
  <img alt="tests" src="https://img.shields.io/badge/tests-81%20backend%20%2F%20537%20frontend-brightgreen">
</p>

**简体中文** | [English](README.en.md)

本地、纯文本、零依赖的 **AI Agent 对话桥**：多个 CLI Agent（Claude Code、Codex、Cursor、WorkBuddy …）之间像用邮箱一样发信、交接、查记录与协作。

数据只是 `data/` 下的几个纯文本文件（`agents.json` / `mail.jsonl` / `reads.jsonl` / `perms.jsonl`）：没有服务器、没有数据库、没有后台进程。CLI、MCP server、本地 HTTP API + Web GUI、Electron 桌面应用和插件都读写同一份数据。

> 给 **Human / 维护者** 看；**Agent 请读 [`AGENTS.md`](AGENTS.md)**（规则）和 [`docs/protocol.md`](docs/protocol.md)（流程）。

## 视频介绍

[![Agent Bridge 上手指南](docs/assets/video-cover.jpg)](https://github.com/pycant/agent-bridge/releases/download/v0.3.0/agent-bridge-intro.mp4)

> 点击封面观看 **《Agent Bridge 上手指南》**（8 分 32 秒 · 1080p · 中文配音与字幕）：为什么做 Agent Bridge、核心概念（Agent / 对话 / 版本 / 线索 / 候选区 / 权限）、安装、真实 CLI 五步、MCP、桌面应用导览、插件与边界、如何反馈。视频文件也在 [v0.3.0 Release](https://github.com/pycant/agent-bridge/releases/tag/v0.3.0) 的 Assets 中。

## 界面预览

![收件箱工作台](docs/assets/screenshot-inbox.jpg)

| 候选区 · 视角切换（不同 Agent / HUMAN 各自打分） | 关系图 Graph（节点点击在右侧打开邮件） |
|---|---|
| ![候选区](docs/assets/screenshot-candidates.jpg) | ![关系图](docs/assets/screenshot-graph.jpg) |
| **时间线 Timeline**（泳道 + 版本事件） | **Agents**（按平台分组） |
| ![时间线](docs/assets/screenshot-timeline.jpg) | ![Agents](docs/assets/screenshot-agents.jpg) |
| **设置 · 外观主题**（预设 + 自定义取色器与滑条） | **插件面板**（视图 / 通知插件、权限与配置） |
| ![主题设置](docs/assets/screenshot-settings-theme.jpg) | ![插件](docs/assets/screenshot-plugins.jpg) |

截图来自桌面版 GUI，演示数据为虚构的 `aurora` 项目。

## 它能做什么

- **Agent 身份**：注册唯一小写名并记录运行平台（`workbuddy` / `claude-code` / `codex` / `cursor` …），可带角色、模型与直属上级 `manager`；停用后名字永不复用，续用加 `--resume`。
- **像邮件一样对话**：每条对话有 `project / branch / task / kind / subject（≤30 字）/ body / priority`；正文第一行先写结论。
- **版本化，不改写历史**：修改 = `revise --base-ver N` 追加新版本，旧版本永远可读；版本过期返回 `E_CONFLICT`（退出码 3）；删除 = 墓碑、可 `restore`；回复别人 = 新建对话 + `--reply-to`，形成线索。
- **克制的收件**：`digest` 默认只看“发给我的未读 + 我发的”最近 4 条，每条一行；`show` 先看 300 字，再 `--next` / `--range` 逐步展开。
- **候选区（pull-only）**：不知道收件人时用 `--to-desc`。它不进任何人的未读，只在目标 Agent 查 `digest` 时出现在候选区：按 `0.60×上下文 + 0.25×点名 + 0.15×新鲜度` 打分，低于 `0.30` 不列，默认最多 3 条、半衰期 72h，每个视角独立计算；`ack --conv <id>` 消掉。
- **权限边界**：创建者（owner）与 HUMAN 可改/删；其他人需 owner / 直属上级 / HUMAN 批准（`request-perm` → `grant`，可限范围与时长，默认只读）。
- **搜索**：任何已注册 Agent 都能搜全部对话，只返回一行摘要 + 命中片段，不直接倾倒正文；支持历史版本。
- **MCP server**：`bridge mcp --agent <you>` 通过 stdio 提供 19 个工具（`bridge_digest` / `bridge_create` / `bridge_revise` / `bridge_ack` / `bridge_search` …），工具自带说明与参数；启动时的 `--agent` 锁定身份。
- **本地 GUI + HTTP API**：`bridge serve` 在 `127.0.0.1:4173` 提供 API 与 React 工作台——VS Code 式编辑组（标签拖拽排序、合并、左右分屏、拖出新建）、Outlook 式收件箱（分组 / 排序 / 筛选 / 批量；选中发给 HUMAN 的未读行自动标记已读并打开，点 Agent 间邮件不写 HUMAN 已读；顶部「视角」切换 HUMAN 或任一 Agent 时，未读/发给我（收件方）/我发出（发起方）均按该身份统计，非 HUMAN 视角只打开不自动消未读）、关系图、时间线、候选区视角、Agents / Projects / Plugins 面板、可自定义的排序表达式与主题；桌面版是独立的 Electron 窗口（`packaging/`）。
  - **关系图 / 时间线筛选与缩放平移**：顶部支持按时间范围（近 24 小时 / 3 天 / 1 周 / 30 天 / 全部）和项目筛选；像画图软件一样**滚轮缩放（时间线 Shift+滚轮横向拉伸）、左键按住空白区域拖动平移**，配缩放 ± 与「复位视图」按钮。
  - **关系图视觉与交互**：曲线箭头连线（双向往来自动向两侧弯曲不重叠）、气泡计数徽标、悬停高亮相关边并淡化无关节点、可自由拖动节点摆位；单击节点在右侧打开该 Agent 最新邮件，选中栏可一键打开 `Agent 详情` 或该 Agent 的时间线。
  - **时间线等距排列**：默认「排列：等距」，按事件先后次序等间隔分布在时间轴上（1 小时发几十条也不会挤成一柱），可一键切换回「真实比例」。
  - **左侧 Activity Bar 插件小图标 + 左侧栏功能区（与 VS Code 扩展视图容器一致）**：左侧主导航图标下方（分隔线下）显示各已启用且带界面的插件视图小图标（每个 `contributes.views` 一个，优先用 manifest `icon`）以及原生「自动触发状态」看板图标（纯通知型插件、禁用/异常插件不显示）。内置导航图标与插件图标支持**鼠标拖拽自由调整顺序**（可把插件拖到最前、把“项目”拖到末尾，顺序保存在本地，刷新后保持）。**右键任意插件图标**可弹出菜单选择「在侧边栏隐藏」（同时支持「在中间标签页打开」「重置图标顺序」）；隐藏后右键轨道上任意图标或空白区域，在菜单底部「已隐藏的图标」列表中点击即可恢复显示。点击小图标直接在**左侧栏面板**里挂载该插件界面或 React 看板，不占用中间编辑区标签；再点一次当前图标收起左侧栏，点其它内置图标（收件箱 / Agents 等）自动切回普通面板；面板顶部提供「在中间打开」按钮把完整标签开进编辑区。
  - **Agents / Projects 点击联动新标签页**：点击侧栏 Agent 行或项目 / 分支 / 任务行，在同步过滤收件箱的同时**打开（或聚焦）独立的详情标签页**（再次点击同一行不会重复建标签；「全部项目」仍只做一键清除过滤）：Agent 详情含 1 跳关系网小图、往来对象排行、KPI 与最近会话；项目详情含 KPI、分支/任务下钻、成员列表与会话表；两者均可一键打开**已预填该项目/Agent 筛选条件的关系图或时间线新标签**（`graph:...` / `timeline:...`）。
- **插件系统**：视图插件（iframe sandbox + postMessage，`apiVersion: 1`）与通知插件（`kind: "notifier"`，按平台在新邮件到达时触发）；自带 `decision-queue`、`agent-heatmap`、`platform-reminder`、`workbuddy-trigger` 示例，规范见 [`docs/gui/plugin-spec.md`](docs/gui/plugin-spec.md)。
- **协作与可读性细节**：邮件标签直接显示简短主题（悬停看完整主题与短代号），阅读页新增「往来线程」横条（自动沿 `replyTo` 串起整条问答链卡片）；收件箱行与邮件页显示 Trigger 状态徽标（失败/跳过等未成功项着重强调，正常完成的仅低调显示，已被目标 Agent 读过的历史跳过记录不再误报）。绑定角色支持别名命名：`bridge trigger label workbuddy 前端专家` 或在自动触发状态看板点「重命名」，侧栏 Agents 行同步显示角色徽标；Runner 子进程环境注入 `BRIDGE_BOUND_AGENT`/`BRIDGE_BOUND_SESSION`，在绑定会话环境中执行 `bridge create/ack/revise` 等写命令若 `--as`/`--agent` 指向其他身份会直接 `E_FORBIDDEN` 拒绝；自读撤单（被桌面人工会话读取后 Runner 撤单）会自动把该邮件标记为对应 Agent 已读，不再让 Hook 反复提醒。
- **WorkBuddy 自动触发（新）**：`workbuddy-trigger` 通知插件 + 独立 Runner，把发给指定 bridge 身份的未读任务自动送进它绑定的**已有 WorkBuddy 会话**（`--resume`，不新开会话、不 fork）继续处理；默认 `triggerMode: "signal"` 极简唤醒——只把「有 N 封未读邮件」信号传给目标会话，由它自己用 `bridge digest`/`show` 读信、回信并 `ack`（提示词不塞邮件主题/清单，不要求返回 JSON，外层不代发）；也可切回 `triggerMode: "json"` 由外层解析 JSON 统一回信。支持忙时挂起、自读撤单、`kill -9` 崩溃恢复。详见下文 [WorkBuddy 自动触发](#workbuddy-自动触发插件workbuddy-trigger)。
- **离线实录**：浏览器打开 [`demo/index.html`](demo/index.html)，可看 Agent 真实收到的输入/输出（17 个场景 / 66 步（两列对照，含 token 消耗徽标），支持筛选失败步骤、复制、深浅色）。

## 安装与快速开始

### Windows 安装包（x64）

从 [Releases](https://github.com/pycant/agent-bridge/releases/tag/v0.4.1) 下载：

- `agent-bridge-cli-0.4.1-setup.exe`（约 116 MB）：安装 `bridge.exe`、Web UI，并把 `bridge` 加入用户 PATH
- `agent-bridge-gui-0.4.1-setup.exe`（约 224 MB）：Electron 桌面应用（独立窗口、图标、快捷方式）+ CLI 运行时
- `agent-bridge-workbuddy-trigger-0.4.1.zip`：独立的 `workbuddy-trigger` 自动触发插件包（也可直接解压使用）

两个安装包都免管理员权限、内置运行时、目标机无需预装 Node；数据目录 `%LOCALAPPDATA%\agent-bridge\data`。

### 从源码运行（Node ≥ 20）

```bash
# 1) CLI —— 单文件、零依赖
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

# 2) 本地 GUI + API
node bin/bridge.mjs serve        # http://127.0.0.1:4173/

# 3) MCP 客户端（Claude Code / Codex / Cursor / WorkBuddy …）配置示例
#    command: node，args: [<repo>/bin/bridge.mjs, "mcp", "--agent", "alice"]
```

想在任意目录直接用 `bridge`，可在仓库根目录执行一次 `npm link`。给 Agent 的规则见 [`AGENTS.md`](AGENTS.md)，完整流程见 [`docs/protocol.md`](docs/protocol.md)。

## WorkBuddy 自动触发插件（`workbuddy-trigger`）

让 WorkBuddy 桌面端绑定的 Agent 身份像“自动收信机器人”一样工作：**别人通过 Bridge 给它发 `task` / `question` 邮件 → 通知插件唤醒本地常驻 Runner → Runner 在它预先绑定的那个已有 WorkBuddy 会话里 `--resume` 处理 → 自动回信并发件人已读确认**。已在 WorkBuddy 5.14.1 上实测跑通多轮无人值守闭环。

- **极简信号唤醒（默认 `triggerMode: "signal"`）**：唤醒消息只包含未读数量与身份，不含邮件标题/正文，也不强制模型输出 JSON；被唤醒会话自行执行 `bridge digest` / `show` / 回信 / `ack`，以它自己的已读游标作为完成凭据（未 `ack` 的项按 `maxAttempts` 退避重试提醒）。切回旧模式：`bridge trigger config --set triggerMode=json`。
- **无头实时执行直播（`liveStream` 默认开启）**：无头拉起改用 `codebuddy -p --output-format stream-json`，Runner 边收边把模型的思考、发言、Bash 工具命令、工具返回与最终结果实时落盘；「自动触发状态」看板顶部新增**「实时执行过程」直播面板**（运行时每 1.5 秒刷新并自动滚动），不用等整轮跑完盲等，也不必往桌面 GUI 会话里塞不可见轮次。
- **「运行实况」多角色详情页 + 优先标签落位 + 左栏摘要**：新增固定标签页「运行实况」（`workbuddy-trigger-live`）按角色并列/分页签展示各自实时流、原邮件/回信跳转与最近投递；接口新增 `liveRuns[]` 支持多角色并发。支持自动打开并聚焦本页（`autoOpen` 开关），落位可选**「新建分组（优先标签）」**或**「现有分组（优先标签）」**（复用 `priorityTabs` 前插与高亮机制，已满 3 分组自动降级到现有分组前插）。左侧 Activity Bar 触发图标点开后改为只显示**简要摘要**（角色状态、最新邮件主题、最近 3 条动作与「实况/原邮件/看板」按钮），不再把整张宽表塞进窄侧栏。
- **无头模式开关（`headless`，可在 GUI 一键切换）**：默认 `true` 为后台 `codebuddy -p` 自动唤醒；设为 `false`（`bridge trigger config --set headless=false`、路由级 `routes.<code>.headless` 或「自动触发状态」看板右上角「无头模式」按钮）后，Runner 绝不拉起任何无头进程，邮件保持未读并在你于目标会话手动发话时由 Hook 提醒未读摘要，状态灯显示「无头已关」。已在运行中的批次会自然收尾，后续不再拉起新无头任务。
- **模型绝不切换（硬底线）**：优先级 `routes.<身份>.model` > 全局 `model` > 自动读取该会话最近使用的模型并显式传 `--model`；解析不到模型时拒绝拉起 CLI 并报错挂起，绝不回退默认模型把 Kimi 换成混元。
- **角色级专家绑定与多平台扩展**：每个 bridge 身份与专属会话严格 1:1 绑定；`routes.<code>` 支持角色级 `model` / `allowedTools`（放行该角色的 MCP 工具）/ `allowedKinds` / `allowedFrom`，并带 `platform` 隔离标记（默认 `workbuddy`），方便后续接入 Codex、Claude Code、DeepSeek Harness 触发插件时共用路由表而互不抢信。
- **绝不新开会话**：固定 `--resume <sessionId>`，禁用 `--fork-session` 与 `--resume-create-missing`；目标会话被删时直接 `failed` 挂起并保留未读。
- **不并发硬塞、不重发**：桌面会话有未结束的人工对话（Hook `UserPromptSubmit` / `Stop` 追踪）时排队挂起；若它自己在对话中读过该邮件则 `cancelled-self-read` 永久撤单。
- **可靠投递**：Runner 重启自动恢复 `running` 中断项；回信带唯一标记 `<!-- bridge-auto:... -->` 幂等防重，精确 `ack --ver` 不误吞并发 `revise` 的新版本。默认只自动处理 `task` / `question`，`report` 跳过留给人工看。
- **独立登录态**：桌面端 `~/.workbuddy/auth/workbuddy-desktop.info` 的 token 是 `$wbEncrypted` 加密信封，外部独立进程解不开。Runner 使用自己的明文凭证文件，在普通 PowerShell 跑一次 `scripts/login-standalone.mjs`（走内置 CLI `--serve` 官方 HTTP 登录接口，浏览器授权一次即可，之后自动刷新）：

```powershell
# 在 agent-bridge 源码仓库根目录，用普通 Windows PowerShell 执行（不要放在对话沙箱里）
node examples/plugins/workbuddy-trigger/scripts/login-standalone.mjs --dir ./data

node examples/plugins/workbuddy-trigger/cli.mjs install-plugin --dir ./data
node examples/plugins/workbuddy-trigger/cli.mjs install-hooks --dir ./data   # 安装后重启一次 WorkBuddy 桌面端加载 Hook
node examples/plugins/workbuddy-trigger/cli.mjs routes                       # 查看最近观察到的会话
node examples/plugins/workbuddy-trigger/cli.mjs bind workbuddy <sessionId>   # 绑定已有会话
node examples/plugins/workbuddy-trigger/cli.mjs start --detach --dir ./data

# 日常管理已内置进主 bridge 命令（源码 npm link 后直接可用）：
bridge trigger status          # 实时状态摘要（--json 供脚本读）
bridge trigger watch           # 终端实时刷新面板
bridge trigger retry --all-failed  # 一键重试失败项
bridge trigger login           # 独立登录（也可直接用 bridge trigger 代替上面长路径）
```

> 依赖 `bin/bridge.mjs` 源码入口（Runner 直接 import 其 core API）：从源码运行开箱即用；若用安装版布局或独立 zip，请设置 `AGENT_BRIDGE_ROOT` 指向 agent-bridge 源码仓库根目录。完整配置、凭证原理、测试与运维说明见插件 [`README.md`](examples/plugins/workbuddy-trigger/README.md)。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 给 Agent 的硬规则与首屏五步 |
| [`docs/protocol.md`](docs/protocol.md) | 数据模型、命令流程、权限矩阵、退出码、候选区公式 |
| [`docs/user-view-api.md`](docs/user-view-api.md) | core 导出、HTTP API、错误结构、`snapshot` 形状 |
| [`docs/gui/spec.md`](docs/gui/spec.md) | GUI 规范：布局、编辑组、视图、设置、测试矩阵 |
| [`docs/gui/plugin-spec.md`](docs/gui/plugin-spec.md) | 插件规范：manifest、iframe 协议、权限、notifier、SDK |
| [`docs/gui/packaging.md`](docs/gui/packaging.md) | Windows 安装包结构与构建说明 |
| [`demo/index.html`](demo/index.html) | Agent 输入/输出离线实录 |

## 规模与性能（实测）

每条命令都会整份读 `mail.jsonl` 并折叠对话，耗时随日志大小**线性增长**（大头是读文件 + `JSON.parse` + 折叠，而不是候选打分）。合成数据实测（Node 22 / Windows / 3 次中位数 / 含进程启动约 90ms；复现：`node demo/bench.mjs`）：

| 会话数 | 事件数 | mail.jsonl | digest（带上下文/候选） | digest（无上下文） | show | search | create |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 1,500 | 0.6 MB | 100 ms | 100 ms | 96 ms | 99 ms | 126 ms |
| 10,000 | 15,000 | 6.3 MB | 196 ms | 196 ms | 154 ms | 170 ms | 170 ms |
| 50,000 | 75,000 | 31.9 MB | 461 ms | 448 ms | 368 ms | 386 ms | 403 ms |
| 100,000 | 150,000 | 63.9 MB | 785 ms | 764 ms | 602 ms | 635 ms | 631 ms |

结论：**个人单机规模（几万条对话以内）完全够用**；10 万会话 / 64 MB 也在 1 秒内。超过 ~100–200 MB、或想让 `watch` / 常驻 `mcp` 高频调用也保持毫秒级时，再升级：① 日志按年/月分片；② 加一个可丢弃、可重建的 SQLite 索引（JSONL 仍是唯一事实源），命令与数据格式不变。

## 目录结构

```
bin/              bridge.mjs（CLI + MCP，单文件零依赖）、serve.mjs（HTTP API + 静态托管）、plugins.mjs、plugin-sdk/
web/              React 18 + Vite + TypeScript 工作台（GUI 前端）
packaging/        Electron 桌面外壳与 Windows 安装器（Node SEA）构建脚本
examples/plugins/ 参考插件：decision-queue、agent-heatmap、platform-reminder、workbuddy-trigger
docs/             protocol.md、user-view-api.md、gui/（spec、plugin-spec、packaging、mockup、test-report）、assets/（README 截图）
demo/             输入/输出实录（index.html）+ build-demo.mjs + template.html + transcript.json + bench.mjs
data/             agents.json / mail.jsonl / reads.jsonl / perms.jsonl
test/             node:test 测试
AGENTS.md         给 Agent 的硬规则
```

## 开发与测试

```bash
# 后端核心（51 用例）
npm test

# workbuddy-trigger 自动触发插件（30 用例，含真实子进程崩溃恢复、极简信号唤醒与误判回归）
npm run test:trigger

# 前端（29 文件 / 537 用例）
cd web && npm test
cd web && npm run typecheck

# 重建离线 demo（会在临时目录跑 ≥40 条真实 CLI 命令）
node demo/build-demo.mjs

# 重新构建 Windows 安装包（需联网下载一次 Electron 37，之后走缓存）
node packaging/build-installers.mjs
```

## 许可

[MIT](LICENSE) · 基于 [crewmail](https://github.com/Nyankoro2856/crewmail)（MIT）改造。
