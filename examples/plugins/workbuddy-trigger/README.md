# workbuddy-trigger（回给谁，拉起谁的固定 WorkBuddy 会话）

一个 `kind: "notifier"` 插件 + 独立常驻调度器（Runner）+ WorkBuddy 会话 Hook 的组合，把 bridge 里的未读邮件自动送进**该收件 agent 预先绑定的那个已有 WorkBuddy 会话**（固定 `sessionId`）继续处理并自动回信，**绝不新开会话**。

## 行为约定（与需求一一对应）

1. **回给谁拉起谁**：bridge 按收件人逐个派发通知，Runner 查 `config.json` 的 `routes`（`bridge agent code → 固定 sessionId + cwd`），用 `codebuddy -p --resume <sessionId>` 续跑原会话。默认采用 `triggerMode: "signal"` 极简信号唤醒（只通知「有 N 封未读」，由被唤醒会话自己读信、回信与 `ack`）。禁用 `--fork-session` 和 `--resume-create-missing`；若目标 session 已被删除，标记 `failed` 挂起并保留 bridge 未读，绝不偷偷新建会话。
2. **后台运行、同会话串行**：后台无头 CLI 干活，不要求桌面窗口打开；同一个 `sessionId` 严格串行，不同 `sessionId` 受 `maxParallelSessions` 限制并行。一批积压多封未读时打包进同一轮 `--resume` 处理，降低冷启动开销。
3. **忙时先挂着 + 自读撤单（永不重发）**：
   - Hook（`UserPromptSubmit`）标记会话有未结束的手动对话轮次时，或 Runner 自己正在该会话跑任务时，新到邮件只记为 `pending` 挂着，不并发硬塞。
   - Agent 在自己干活过程中主动用 Bash 跑了 `bridge digest` 或 `bridge show`，`PostToolUse` Hook 会记录它当时看到的 `conv@ver` 快照。Runner 发现待发项已经被它亲眼读过 → 标记 `cancelled-self-read` **永久撤掉本次推送**（之后不再自动补发、不催它，bridge 的未读/`ack` 状态交给它自己管）。
   - 若它自己执行了 `bridge ack`，bridge 未读状态直接变化，Runner 对账时也会标记完成不再发。
4. **手动打断安全**：你随时可以在桌面端终止对话重讲。原始邮件在未确认前始终在 bridge `mail.jsonl` 里；`UserPromptSubmit` Hook 会在你手动发话时把尚未投递的未读摘要注入上下文（Runner 自身的 prompt 自动跳过不重复注入）。
5. **重启不丢、不重、不错路由**：
   - bridge 先写 `mail.jsonl` 再发通知；bridge 的 `create`/`ack` 走文件锁直接读写磁盘，**不依赖 `bridge serve` 存活**。通知插件的 HTTP 敲门只是加速器，另有 `pollIntervalMs`（默认 30s）定时兜底对账。
   - 路由表 `config.json`、台账 `ledger.json`、草稿/回信状态全部原子写盘。两种回信闭环模式（`triggerMode`）：
     - **`signal`（默认，极简信号模式）**：Runner 只发送「你有 N 封未读邮件，请自行用 bridge 读取处理」的极简英文信号，提示词不带任何邮件主题/正文/清单，也不要求模型输出 JSON；子会话自己用 Bash 调 `bridge digest`/`show` 读信、`bridge create --reply-to` 回信、`bridge ack` 确认。Runner 只认 bridge 上该 Agent 自己的已读游标（或信件删除）来标 `done`（`note: self-acked`），外层绝不代写回信；未 `ack` 的项按 `maxAttempts` / `retryBaseMs` 退避重试提醒。子进程环境带 `BRIDGE_TRIGGER_RUNNER_CHILD=1` 与 `BRIDGE_BOUND_AGENT`，既不会被 `PostToolUse` 误判成「人工自读撤单」，也不能冒用别的身份发信。
     - **`json`（旧版外层代发模式）**：提示词附邮件清单并要求模型只输出 `{"replies":[...]}`，由 Runner 落草稿 → `coreCreate` 回信（带唯一标记 `<!-- bridge-auto:... -->`）→ 落 `sent` → `coreAck(..., ver)` 代发代确认（适合不希望自己执行写命令的受限子模型）。
   - 精确 `ack --ver V`：处理 v1 期间若同一会话被 `revise` 成 v2，只确认 v1，v2 保持未读并继续进入队列处理。

## 文件说明

```
workbuddy-trigger/
  manifest.json               # kind: "notifier", platforms: ["workbuddy"]
  notify.cjs                  # 通知插件：HTTP ping 本地 Runner；Runner 不在且 autoStart=true 时分离拉起它
  cli.mjs                     # 管理工具（安装插件、绑定会话、启停、安装 Hook、开机自启）
  src/
    runner.mjs                # 常驻调度器（本地 127.0.0.1 HTTP /wake /health /shutdown + 台账状态机）
    hook.mjs                  # WorkBuddy Hook 脚本（SessionStart/UserPromptSubmit/PostToolUse/Stop）
    hooks.json                # Hook 模板参考
    paths.mjs                 # 配置、CLI 路径与认证 .info 文件自动查找、原子写盘
  scripts/
    login-standalone.mjs      # Runner 专属独立登录脚本（普通 PowerShell 跑一次，浏览器授权后自动写入明文 .info）
    verify-real-cli.mjs       # 沙箱外真模型 / 登录态探针（第一步不落盘新会话）
```

## 上线步骤（在普通 Windows PowerShell 中执行，不要在 WorkBuddy 对话沙箱里跑）

> **运行环境依赖**：Runner 内部通过 `bin/bridge.mjs` 的 core API 读信、回信与写已读回执，并让子会话执行 `node <bridge.mjs> show ...` 读全文，因此需要一个 **agent-bridge 源码目录**（含 `bin/bridge.mjs`）。从源码仓库直接跑 `install-plugin` 即可自动定位仓库根目录；若使用独立 zip 解压或 Windows 安装版布局，请设置环境变量 `AGENT_BRIDGE_ROOT` 指向 `agent-bridge` 源码仓库根目录，或把 Runner 的 `stateDir` 同级代码放在源码仓库内运行。

> **为什么不能直接复用桌面端 `~/.workbuddy/auth/workbuddy-desktop.info`？**
> 桌面版 `.info` 里的 `accessToken` / `refreshToken` 是 `$wbEncrypted` 加密信封，解密密钥不来自 `MachineGuid`，而是由桌面原生模块保存、仅通过 sidecar socket 握手发给桌面端自己拉起的子进程。外部独立 Runner 启动的 CLI 处于 `standalone` 模式（凭证 codec 关闭），无法解密，会报 `Authentication required`（且退出码仍为 0）。
> 因此 Runner 使用**专属独立明文凭证文件**（默认 `<dataDir>/state/workbuddy-trigger/auth/workbuddy-trigger.info`，通过 `CODEBUDDY_AUTH_FILE_PATH` 传给子 CLI），并剔除 `WORKBUDDY_AT_REST_ENCRYPTION` 确保以明文模式读写与自动刷新。会话目录仍通过 `CODEBUDDY_CONFIG_DIR=~/.workbuddy` 指向原目录，所以 `--resume` 原会话不受影响。

### 第 0 步：先跑自动化测试（不碰真实邮件、不调用真模型，沙箱内外均可）

```powershell
cd <你的 agent-bridge 仓库路径>
npm run test:trigger                                              # 等价于 node --test test/workbuddy-trigger.test.mjs（21 个测试：含真实 kill -9 恢复、自读撤单、防重、独立认证、误判回归、模型跟随与严禁回退底线、多平台路由隔离）
node --test test/bridge.test.mjs test/serve.test.mjs test/notify.test.mjs  # 原有 48 个测试（npm test 默认只跑这三个文件）
```

### 第 1 步：做一次 Runner 独立登录，并验证沙箱外真模型连通性（不建会话）

```powershell
# 1) 自动打开浏览器授权（默认国内站 internal；国际站加 --method external），完成后自动退出
node H:\agent-bridge\examples\plugins\workbuddy-trigger\scripts\login-standalone.mjs --dir H:\agent-bridge\data

# 2) 验证无头模型调用（可选 --session <已有sessionId> 同时验证 --resume）
node H:\agent-bridge\examples\plugins\workbuddy-trigger\scripts\verify-real-cli.mjs
# 绑定会话后还可验证指定 sessionId 的 --resume（自动从 Hook known-sessions / 路由表查原始 cwd，也可 --cwd 显式指定）：
node H:\agent-bridge\examples\plugins\workbuddy-trigger\scripts\verify-real-cli.mjs --session <已有sessionId>
```

> 自保护细节：Runner 派生的 CLI 子进程带有 `BRIDGE_TRIGGER_RUNNER_CHILD=1` 环境变量，其内部的 `bridge show/digest` 不会被 Hook 误判为“外部自读撤单”；被强杀 Runner 遗留的 `runnerTurn` 忙标记会在新 Runner 启动或批次结束时自动清除，人工对话的忙标记（`runnerTurn=false`）不会被误清。

### 第 2 步：安装 notifier 插件并安装 WorkBuddy Hook

```powershell
$cli = "H:\agent-bridge\examples\plugins\workbuddy-trigger\cli.mjs"
node $cli install-plugin --dir H:\agent-bridge\data
node $cli install-hooks --dir H:\agent-bridge\data
```

- `install-plugin` 会把插件复制到 `H:\agent-bridge\data\plugins\workbuddy-trigger` 并启用。
- `install-hooks` 会合并写入 `~\.workbuddy\settings.json` 的 `hooks` 字段（**先自动备份 `.bak-时间戳`**，不改动其他设置项；加 `--remove` 可卸载）。
- Hook 只对绑定过的 bridge 会话注入邮件摘要，不会打扰你其他普通会话。
- **修改 `~/.workbuddy/settings.json` 后需重启一次 WorkBuddy 桌面端**才会加载新 Hook。

### 第 3 步：绑定“哪个 bridge 名字用哪个已有会话”

1. 在 WorkBuddy 桌面端打开你准备给 `workbuddy` 当专用邮箱的**那个已有会话**，随便发一句话（比如“绑定测试”），让 Hook 记录它的 `sessionId` 和原始 `cwd`。
2. 查看最近出现的会话，执行绑定：

```powershell
node $cli routes                              # 查看 Hook 最近观察到的 sessionId 列表
node $cli bind workbuddy --latest             # 绑定最近一次活跃的会话（推荐用上面明确的 sessionId）
node $cli bind workbuddy <sessionId>          # 或显式指定 sessionId（会自动带上 Hook 记录的原始 cwd）
node $cli bind otherwb <另一个sessionId>       # 可继续绑其他 bridge agent
```

### 第 4 步：启动 Runner 并（可选）配置登录 Windows 自动启动

```powershell
node $cli start --detach --dir H:\agent-bridge\data
node $cli status --dir H:\agent-bridge\data

# 可选：写入 Windows 启动文件夹（用户登录时隐藏窗口自启，完全独立于 WorkBuddy 桌面进程树）
node $cli install-startup --dir H:\agent-bridge\data
```

完成以上 4 步后：
- **关闭/重启 WorkBuddy 桌面端**：Runner 在独立进程运行，不受影响；重新打开桌面端切到绑定会话即可看到新增的历史对话。
- **重开 `bridge serve`**：不受影响，Runner 不依赖它；通知漏发也有 30s 轮询兜底。
- **Runner 自己没运行**：第一封发给已配置平台 agent 的信会触发插件 `autoStart` 自动拉起 Runner；开机自启脚本保证下次登录 Windows 也会自动拉起。

## 状态反馈（GUI 看板与 CLI 实时面板）

后台 `--resume` 激活会话时，WorkBuddy 桌面窗口本身不会实时弹字，为了让你直观看到“Agent 收到没有、有没有被激活、跑到哪一步了”，提供三层反馈：

1. **Bridge Web / 桌面 GUI 实时看板（推荐）**：
   - 启动 `node bin/bridge.mjs serve` 打开 Bridge 工作台后，底部状态栏右侧会有一个常驻状态灯（只在配置了路由时出现）：
     - 绿点 `触发: 空闲就绪`：会话空闲，随时可以接信；
     - 蓝点 `触发: 已激活运行中`：Runner 已经把绑定的会话叫起来正在干活；
     - 黄点 `触发: 排队中(桌面忙)`：你正在桌面该会话里对话，邮件按规则排队等待；
     - 红点 `触发: 失败(n)`：有失败挂起的邮件；
     - 灰点 `触发: Runner离线`：调度器没在运行。
   - **点击状态灯**会打开 `自动触发状态` 详情标签页（也可通过 `appStore.openView('workbuddy-trigger')` 打开）：展示角色与绑定会话卡片、模型跟随/固定信息、最近投递表格（状态、模型、耗时、错误详情展开），每条记录可一键跳转到「原邮件」或「回信」阅读全文。
   - 对应 HTTP 接口：`GET /api/workbuddy-trigger/status`（Bridge 服务转发/聚合磁盘台账与 Runner 实时状态，Runner 离线时也能查看历史）。
2. **Runner 原生接口**：`GET http://127.0.0.1:47831/status` 返回同结构的 JSON 快照。
3. **CLI 反馈（已内置进主 `bridge` 命令，无需敲长路径）**：
   - 主命令直接叫 **`bridge trigger <子命令>`**（数据目录自动继承 `bridge --dir` 或 `BRIDGE_DIR`；原 `node examples/plugins/workbuddy-trigger/cli.mjs <子命令>` 仍兼容可用）。
   - `bridge trigger status [--full]`：人类可读状态摘要（角色阶段、模型模式、最近 12 条投递状态/耗时/模型）；加 `--full` 显示完整 conv id。
   - `bridge trigger status --json`：纯 JSON 输出，供 Deepseek Harness 或其他脚本轮询解析。
   - `bridge trigger watch [--interval 2000]`：终端实时仪表盘（默认每 2 秒清屏刷新，Ctrl+C 退出）；`watch --once` 只打印一次快照供管道使用。

### GUI 与 CLI 必要功能对照（CLI 均可独立完成）

| 功能 | Bridge GUI 操作 | 对应 CLI 命令 |
|---|---|---|
| 看会话是否被激活 / 邮件进度 | 底部状态灯 + `自动触发状态` 看板 | `bridge trigger status` / `bridge trigger watch`（机器读加 `--json`） |
| 读来信 / 读回信正文 | 看板行内「原邮件」「回信」按钮 | `bridge show <4位短id>`（短 id 在 `bridge trigger status` 列表里，已实测支持） |
| 绑定 / 解绑专家角色会话 | 编辑配置或重跑 bind（`config.json`） | `bridge trigger bind <角色> <sessionId> [--model ...] [--tools ...]`、`bridge trigger unbind <角色>`、`bridge trigger routes` |
| 查看 / 修改触发配置（类型、模型、白名单等） | 编辑 `config.json` | `bridge trigger config` / `bridge trigger config --set allowedKinds=task,question,info`（可重复多个 `--set`） |
| 失败任务重试 | 编辑台账重置（无界面按钮） | `bridge trigger retry <短id>` 或 `bridge trigger retry --all-failed`（CLI 独有，自动通知在线 Runner 立即拉起） |
| 独立登录授权 | 跑登录脚本（无界面按钮） | `bridge trigger login`（自动弹浏览器 OAuth，完成后自动退出）/ `bridge trigger login --check` |
| 启停后台调度器 | 手动启停脚本 | `bridge trigger start --detach` / `bridge trigger stop` |
| 安装插件 / Hook / 开机自启 | 安装向导或脚本 | `bridge trigger install-plugin`、`install-hooks [--remove]`、`install-startup [--remove]` |
| 收发 / 回复 / 确认邮件 | GUI 收件箱操作 | `bridge create / digest / show / ack / revise`（主 `bridge` 原有命令） |
| 启用 / 停用本通知插件 | GUI Plugins 面板开关 | `bridge plugins enable workbuddy-trigger` / `bridge plugins disable workbuddy-trigger`（主 `bridge` 原有命令） |
4. **WorkBuddy 桌面窗口内的即时感知（方案说明）**：WorkBuddy 桌面宿主为闭源 Electron 应用，外部插件无法直接往它的侧栏塞按钮。在不改宿主的前提下可选两种补充：① 开启 Windows 系统 Toast 通知（在 Runner 激活和回信完成时弹系统通知，需另加可选开关）；② 你在 WorkBuddy 里发话时 Hook 的精简提醒附带一句后台进度摘要。

## 常用运维与卸载

```powershell
node $cli status --dir H:\agent-bridge\data           # 查看运行状态与台账
node $cli stop --dir H:\agent-bridge\data             # 优雅关停 Runner
node $cli unbind workbuddy --dir H:\agent-bridge\data # 解除某个 agent 绑定
node $cli install-hooks --remove --dir H:\agent-bridge\data   # 卸载 Hook
node $cli install-startup --remove --dir H:\agent-bridge\data # 取消开机自启
node H:\agent-bridge\bin\bridge.mjs plugins disable workbuddy-trigger --dir H:\agent-bridge\data  # 停用通知插件
```

## 主要配置项（`<dataDir>/state/workbuddy-trigger/config.json`）

| 键 | 默认值 | 说明 |
|---|---|---|
| `port` | `47831` | Runner 本地 HTTP 监听端口（仅绑 `127.0.0.1`） |
| `pollIntervalMs` | `30000` | 兜底对账轮询间隔（纯读本地文件，不调模型不花 token） |
| `taskTimeoutMs` | `1200000` | 单轮 CLI 最长执行时间（超时杀掉子进程，可重试） |
| `maxAttempts` | `3` | 单封邮件最多尝试次数（防止坏任务无限烧 token；`session` 不存在或 `Authentication required` 属于硬错误，不重试直接 `failed`） |
| `retryBaseMs` | `5000` | 失败重试退避基数（指数退避，上限 60s） |
| `permissionMode` | `bypassPermissions` | 传给子 CLI 的 `--permission-mode`（仅作用于 Runner 派生的无头子进程，支持路由级覆盖）。默认改为此值的原因：`acceptEdits` 只自动放行文件编辑，无头 `-p` 下 `Bash` 仍需审批且无法弹窗会被直接拒绝（实测子模型返回 DENIED，读信被迫退化为翻 `mail.jsonl`）。可用 `permissionMode` 或路由级 `permissionMode` 调回更严模式 |
| `allowedTools` | `Bash,Read,Edit,Write` | 传给 Runner 子 CLI 的 `--allowedTools`（预授权无头模式下的读信 Bash 命令，避免非交互环境卡权限确认；设为空字符串可关闭） |
| `maxTurns` | `40` | 传给 CLI 的 `--max-turns` 单轮上限 |
| `allowedKinds` | `["task","question"]` | 只自动投递这些类型；`report`/`info` 标为 `skipped` 保留未读供人工看 |
| `allowedFrom` | `[]` | 非空时只自动处理这些发件人的邮件 |
| `authFilePath` | `null` | Runner 专属明文认证 `.info` 覆盖路径（默认 `<dataDir>/state/workbuddy-trigger/auth/workbuddy-trigger.info`；不要指向桌面加密 `.info`） |
| `liveStream` | `true` | **实时执行直播**：默认给子 CLI 传 `--output-format stream-json`（替代一次性大 JSON），Runner 把每一步思考/发言/工具命令/返回实时写入 `state/workbuddy-trigger/live/<batchId>.jsonl`，并在状态接口 `live` 字段暴露；GUI 看板「实时执行过程」面板每 1.5 秒刷新自动滚屏展示。设 `false`（`bridge trigger config --set liveStream=false`）可退回旧 `--output-format json` 静默模式 |
| `headless` | `true` | **无头模式总开关**：`true` 时收到邮件由 Runner 在后台拉起 `codebuddy -p --resume` 自动处理；`false` 时**绝不拉起任何无头进程**，邮件保留未读，在你于绑定会话手动发话时由 Hook 注入未读摘要（状态显示 `hook-only` / 「无头已关·发话时提醒」）。支持全局 `bridge trigger config --set headless=false`、路由级 `routes.<code>.headless` 覆盖（`bind --no-headless` 或 `--headless true/false`），以及 GUI 状态看板右上角「无头模式」按钮与 `POST /api/workbuddy-trigger/headless`。关闭只阻止新拉起，已在运行的子进程自然收尾 |
| `triggerMode` | `"signal"` | 唤醒模式：`signal`（默认，只发未读信号、子会话自读自回自 ack，最省 token/算力）或 `json`（旧版：外层解析 `{"replies":[]}` 统一代发与 ack）。全局可用 `bridge trigger config --set triggerMode=signal|json` 修改；单角色可在路由上设 `routes.<code>.triggerMode`（或 `bind --trigger-mode signal|json`）覆盖 |
| `model` | `null` | 全局默认模型：`null` 时自动读取目标会话最近一次使用的模型（按 CLI 官方 `requestModelId` 字段）；填具体模型 ID 则全局固定。**路由级 `routes.<code>.model` 优先级更高**（`route.model` > 全局 `model` > 会话最近模型） |
| `requireSessionModel` | `true` | **模型硬底线**：当最终解析不到模型时直接 `failed` 拒绝拉起 CLI，绝不回退到默认模型导致“Kimi 变混元”。仅 mock 测试环境关闭 |
| `routes.<code>.platform` | `"workbuddy"` | 平台隔离标记：本插件只处理 `workbuddy`（或缺省）的路由；未来 `codex` / `claude-code` / `deepseek-harness` 触发插件可共用 `routes` 结构处理各自平台的路由，互不抢信 |
| `routes.<code>.model` | 继承全局 | 角色专属模型：填模型 ID 固定该角色模型；显式填 `null` 强制该角色自动跟随会话模型（`bind --model <id>` 或 `--model follow`） |
| `routes.<code>.allowedTools` | 继承全局 | 角色专属工具白名单（`bind --tools`）：需要调用特定 MCP 工具的专家角色务必在这里放行（如 `"Bash,Read,mcp__postgres__*"`），避免无头 `-p` 模式下 MCP 工具被权限拒绝 |
| `routes.<code>.allowedKinds / allowedFrom` | 继承全局 | 角色专属邮件类型 / 发件人白名单：例如专家角色只收 `task` 或只收来自 `deepseek-harness` 的信 |
| `routes.<code>.label` | — | 角色备注名（仅展示用，`bind --label`），不影响会话上下文（角色人设与 Skills 已在原会话里） |
| `routes.<code>` | — | `{ sessionId, cwd, enabled }`，`sessionId` 是绑定的已有会话 ID |

## 已知限制（使用前要接受）

- **后台会话在桌面 GUI 里不会实时弹字**：CLI 往同一 `sessionId` 追加历史，桌面端需切换一下标签查看；后台跑该会话时尽量避免在桌面同一窗口同时发送（ Hook 忙时检测会减少这种重叠）。
- **会话上下文随时间变长**：固定 session 复用历史，长期使用后每次 `--resume` 的上下文变重；需要时可以解绑后换绑一个新的“邮箱专线”会话。
- **外部副作用无事务回滚**：若 AI 改文件改到一半 Runner 被强杀，重启恢复时它会重新处理该未读邮件并尝试在原上下文里继续完成；bridge 回信本身有唯一标记防重，外部文件/命令副作用靠 AI 在上下文里自行衔接。
- **默认只处理 `task` / `question`**：避免对汇报邮件互相客套；如果希望 `info` 等也自动处理，请改 `allowedKinds`。
