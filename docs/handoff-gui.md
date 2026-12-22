# GUI 交接说明（交给接手做「用户视图」的 Agent）

> 2026-12-22 · 仓库 `agent-bridge` · 当前 HEAD 见 `git log -1`（本文件提交后为最新）· 主 Agent 已实测通过，**GUI 未实现**，契约已写好在 `docs/user-view-api.md`。

## 0. 一句话

你要做的是**本机 HTTP `serve` + 浏览器 GUI**，让用户（`HUMAN`）能看/搜/新建/修改/删除恢复/授权/回执/导出，**所有读写都必须走现有 `core`**，不新造规则、不直接手改 `data/`。

## 1. 先读（按顺序）

1. `docs/user-view-api.md` — 接口契约：core 导出清单、错误结构、退出码、`snapshot` 形状、预留 HTTP 路由表、`serve`/`gui` 现状。
2. `crewmail/docs/02-agent-bridge-plan.md` — 定稿设计，重点 §2 数据模型、§3 命令、§4 打分/候选区、§5 用户视图、§6 改造清单。
3. `AGENTS.md` / `README.md` — 硬规则与用法（含「规模与性能」）。
4. `demo/index.html` — 已有离线实录页，可当**视觉参考**（暖纸底、蓝色强调、暗色切换、单文件、侧栏导航）。
5. `docs/protocol.md` — Agent 使用流程（可选）。

## 2. 现状关键事实

- **入口**：`bin/bridge.mjs` 单文件、零依赖、Node ≥20；`core`（22 个函数）导出 + `FIELD_SCHEMA, SPEC_SHORT, SPEC_FULL`；CLI 与 MCP 都是套在 core 上的薄壳。
- **`serve` / `gui` 目前返回 `E_NOT_IMPLEMENTED`（退出码 5）**：在 `run()` 顶部、位置参数校验之后；实现时替换这一分支。
- **数据**（`data/`，git 跟踪，**真实实测数据**）：`agents.json`、`mail.jsonl`（事件追加：create/revise/delete/restore）、`reads.jsonl`（回执）、`perms.jsonl`（grant/revoke）；`data/state/` 为本机计数（已 gitignore）。**不要清空或手改**；需要重置找用户确认。
- **当前样本数据**（GUI 联调用）：3 个 Agent `main`（lead）/ `studio-dev`（builder，manager=main）/ `studio-review`（reviewer）；4 条对话：`cc81`（主任务，已读）、`0a2f`（候选区，已读）、`734e`（v3，owner studio-dev，main/reviewer 可改，main 未读）、`4069`（perm request question，studio-dev 未读）；`reads` 2 条、`perms` 1 条。准确状态以 `node bin/bridge.mjs export --as HUMAN --json` 为准。
- **测试**：`node --test test/bridge.test.mjs`（24 条，当前全绿）；性能脚本 `demo/bench.mjs`（10 万会话 ≈ 0.8s/次，数据量小无感）。
- **性能注意**：core 每次调用 `readState()` 全量读 `data/*.jsonl`（无缓存）。`serve` 常驻时请按 `mail.jsonl/reads.jsonl/perms.jsonl/agents.json` 的 mtime+size 缓存 state（或重载 core 前判断），否则每个请求都会重复解析；小数据（几 MB）直接调也可以。

## 3. 规则（不可改）

- **身份**：GUI 的所有操作 `actor = "HUMAN"`（core 里 HUMAN 是超级权限：revise/delete/restore/grant/revoke/ack/decisions/export/log）。不要给 GUI 发明角色或绕过 core 的写路径。
- **修改 = 追加新版本**：必须带 `baseVer` = 当前最新版本；不符 → `E_CONFLICT`（退出码 3），`details` 含 `currentVer / currentActor / currentTs`。UI 弹三选：**重新载入 / 基于最新另存 / 放弃**。
- **删除 = 墓碑版本**（`reason` 选填）；`restore` 取最近一个非删除版本；旧版本永久可读；`--ver` 永远能看。
- **回复 = 新对话 + `replyTo`**；不要把别人的对话当自己的改。
- **权限**：owner、`HUMAN`、owner 的直属 `manager`（仅 `revise`）、按对话 `grant`（scope `revise` / `delete`；不可转授；可带 `expiresAt` 过期）；`grant`/`revoke` 仅 owner 或 HUMAN；`manager` 不能 delete/restore/grant。
- **未读**：`to` 含我（或 `ALL`）且 `latestVer > 我读过的最大 ver`；`ack --conv` 向 `reads.jsonl` 记 `(conv, ver, agent)`；`ack --all` 只回执 addressed 未读。新版本出现后自动重新未读。
- **候选区**（`candidates`）：`toDesc`-only、非删除、未 unacked；得分 `0.60·context + 0.25·mention + 0.15·recency`（floor 0.30，默认 top 3；`--candidates 0..N`）；**不算未读**、不进 `totalUnread`、`ack --all` 不碰它、`ack --conv` 后消失；行尾 `· 0.75 PBT@me`（分数 + 命中字段 + 是否点名）。UI 里应分区展示并注明"候选，不算未读"。
- **字段**：`project/branch/task` 必填 ≤80；`from` 注册名或 `HUMAN`；`to` 或 `toDesc` 至少一个；`kind ∈ info|question|report|task|decision_request|ack`；`subject` ≤30 码点；`body` ≤8000 码点；`priority normal|high`；`replyTo` 可选。
- **反馈语言**：CLI/错误面向 Agent 为简洁英文；**GUI 的中文文案由前端负责**（`FIELD_SCHEMA` 的 label/hint 已是中文，可直接用于表单/标签）。
- **错误契约**：失败 `--json` 为 `{error:{code,message,hint?,details?,spec?,specFailCount?}}`；退出码 `0` 成功 / `1` 用法·校验 / `2` 目录 / `3` 冲突 / `4` 找不到 / `5` 未实现 / `6` 无权。`E_VALIDATION.details[] = {field, code, message, expected?, got?, hint?}`，用 `field` 定位表单字段；`E_FORBIDDEN.details` 带 `owner/manager/actor`，可引导 `request-perm`。

## 4. 要做的（建议形态）

1. **`serve`**：`bridge serve --host 127.0.0.1 --port <n>`，静态托管 GUI + JSON API，按 `docs/user-view-api.md` 预留表映射到 core：
   - 读：列表（按 `digest` 规则派生：我的未读 + 我发的/全部/已删/未分派/候选）、搜索 `coreSearch`、详情 `coreShow`（窗口 0–300 / `--next` / `--range` / `--full` / `--ver N`）、`diff`、`decisions`、`snapshot`（`--as HUMAN`）。
   - 写（actor=HUMAN）：`coreCreate`（含 `replyTo`、`toDesc`）、`coreRevise`（带 `baseVer`）、`coreDelete`/`coreRestore`、`coreGrant`/`coreRevoke`、`coreAck`、`coreRequestPerm`（可选）。
   - 仅监听 `127.0.0.1`；单机无登录；不要暴露到局域网。
2. **GUI 视图**（对标 02 plan §5）：
   - 列表：状态/未读标记、`project/branch · task`、`from→to`、标题、版本、时间、字数；筛选（发给我的/我发的/全部/已删/未分派/候选）、按 project/branch/task 与搜索；排序同 `digest`（收件对象 → 上下文匹配 → 时间）。
   - 详情：元信息、版本条 `v1..vN` 切换 + 两版对比、正文窗口/全文切换、`owner` 与 `acl`（可改名单）、操作（修改/删除/恢复/回执/授权）、候选标 `[candidate]`。
   - 表单：由 `FIELD_SCHEMA` 生成字段（标签/必填/上限/提示）；标题实时字数（≤30）；正文"第一行写结论"提示；错误按 `details[].field` 高亮；冲突按 §3 弹窗。
   - 授权/收回：选 scope（revise/delete）、可选期限（如 `2h`）；申请处理：把 `kind=question` 且带 `perm` 字段的消息做成"同意=生成 grant + 回执 / 拒绝"。
3. **约束**：不改 `data/` 格式、评分规则、权限语义与既有 CLI 输出；只做加法（导出新函数、`serve` 路由、GUI 文件）；不引入外部服务/数据库；新增 npm 依赖前先说明理由（当前零依赖）；改动后 `npm test` 24 条必须仍全绿，并补 GUI 后端测试。

## 5. 已完成、不要重做

- 规则/核心/候选区/权限/搜索/导出全部在 `bin/bridge.mjs` 与 24 条测试里；`docs/user-view-api.md` 是契约不是实现。
- 离线实录页 `demo/index.html`（12 场景 42 步）只展示 Agent 输入输出，**不是**真实数据管理界面。
- 真实数据已有一轮实测记录（见 §2），可直接用来联调。
