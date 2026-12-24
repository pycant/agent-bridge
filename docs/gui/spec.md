# agent-bridge GUI（用户视图）规范与实施计划

> 版本 **v1.0（冻结）** · 2026-12-22 · 已按 mockup v10 确认 · 实现按本文件 + `docs/gui/plugin-spec.md`（插件/视图 SDK v1）
> 关联：`docs/user-view-api.md`（接口契约）· `docs/handoff-gui.md`（交接说明）· `docs/gui/plugin-spec.md`（插件与自定义视图开发规范）· `docs/gui/mockup.html`（主界面视觉预览）· `docs/gui/installer-mockup.html`（安装程序预览）

## 1. 目标与范围

**目标**：给 `HUMAN` 一个本机 Web GUI，能看 / 搜 / 新建 / 修改 / 删除恢复 / 授权 / 回执 / 导出；所有读写都走现有 `core`，不新造规则、不直接改 `data/`。

**v1 范围**：`bridge serve`（127.0.0.1）+ React 前端；深/浅/自定义主题（可编辑、可导入导出）；i18n（按主机语言匹配，默认英文）；三栏可停靠布局；Outlook 式列表（分组/排序/筛选/反选）；中间三视图（Mail / Graph / Timeline）；右侧详情与规范约束编辑器；单元/集成/E2E 测试。

**v1 不做**：多用户与账号体系、云端同步、移动端、语义搜索、Tauri 桌面壳与安装程序（v2，见 §9）、实时推送（v1 用轮询，v2 可换 SSE）。

## 2. 硬约束（来自 handoff-gui，不可谈判）

1. GUI 身份固定 `HUMAN`；写操作只调 `core.*`；服务端与前端不直接读写 `data/*.jsonl`。
2. 不改 `data/` 格式、候选打分、权限语义、既有 CLI 输出；只做加法。
3. 后端零新依赖：HTTP 用 Node 内置 `http`；实现放 `bin/serve.mjs`，`bin/bridge.mjs` 只做 `serve` 命令装配。
4. 既有 27 条 `npm test` 必须保持全绿；新增 `test/serve.test.mjs`。
5. 前端依赖只存在于构建期（产物是静态文件），不进 CLI 运行时依赖。
6. 默认只绑 `127.0.0.1`；请求体上限 1 MB；静态目录防路径穿越；不暴露到局域网。
7. 错误结构保持 `{error:{code,message,hint?,details?,spec?}}`；前端按 `code` 分支（1/3/6 三类各有专门 UI）。

## 3. 架构与目录

```
Browser (React SPA, web/dist)
   │  fetch /api/*
   ▼
bin/serve.mjs  (node:http, 127.0.0.1)
   │  import { core, FIELD_SCHEMA } from './bridge.mjs'
   ▼
data/agents.json · mail.jsonl · reads.jsonl · perms.jsonl
```

| 路径 | 职责 | 归属 |
|---|---|---|
| `bin/serve.mjs` | HTTP 路由、静态托管、错误映射、state 缓存 | gui-back |
| `bin/bridge.mjs` | 仅 `serve` 命令装配（替换 `E_NOT_IMPLEMENTED` 分支） | gui-back |
| `test/serve.test.mjs` | 后端 API 测试（起真实 server + 临时 `--dir`） | gui-back |
| `web/` | Vite + React + TS + Tailwind 工程，`npm run build` → `web/dist/` | gui-shell |
| `web/src/features/list/` | 左侧列表（分组/排序/筛选/反选） | gui-shell |
| `web/src/workbench/` | dockview 多编辑组、标签条、视图菜单、布局持久化、预设 | gui-shell |
| `web/src/theme/`、`web/src/settings/` | 主题卡片 + 滑条编辑器、设置窗口 | gui-shell |
| `web/src/plugins/` | ViewRegistry、插件 iframe 沙箱与 postMessage 桥 | gui-shell |
| `web/src/features/center/` | Mail 阅读、Graph、Timeline | gui-canvas |
| `web/src/features/detail/` | 详情、版本、ACL、编辑表单、冲突弹窗 | gui-edit |
| `docs/gui/` | 规范、插件规范、mockup、测试清单、retro | workbuddy / main |
| `examples/plugins/` | 参考插件源码（decision-queue / agent-heatmap）与测试 fixture | gui-shell |

**state 缓存**：在 `readState` 外包一层按「数据目录 + 各文件 mtime/size」的签名缓存；签名不变直接用上次结果，CLI 单进程无副作用，`serve` 常驻收益最大（10k 会话下每次请求从 ~200ms 降到解析后近 0）。

## 4. HTTP API（按 `user-view-api.md` 预留表，统一 `/api` 前缀）

| 方法与路径 | core | 说明 |
|---|---|---|
| `GET /api/health` | — | `{ok, version, dataDir, generatedAt}` |
| `GET /api/snapshot` | `coreSnapshot({actor:'HUMAN'})` | 前端启动与轮询的全量读模型 |
| `GET /api/conversations?project=&branch=&task=&status=&q=` | 由 snapshot/digest 派生 | brief 列表；分组排序在客户端做 |
| `GET /api/conversations/:conv?ver=&range=` | `coreShow` | 正文窗口（默认 0–300） |
| `GET /api/conversations/:conv/diff?a=&b=` | `coreDiff` | 版本对比 |
| `POST /api/conversations` | `coreCreate`（actor=HUMAN） | 新建 / 回复（`replyTo`） |
| `PUT /api/conversations/:conv` | `coreRevise`（body 必带 `baseVer`） | 修改 = 新版本 |
| `DELETE /api/conversations/:conv` | `coreDelete`（`baseVer` + 可选 `reason`） | 墓碑 |
| `POST /api/conversations/:conv/restore` | `coreRestore` | 恢复 |
| `POST /api/conversations/:conv/grant` / `revoke` | `coreGrant` / `coreRevoke` | 授权 / 收回 |
| `POST /api/conversations/:conv/ack` | `coreAck` | 回执 |
| `POST /api/conversations/:conv/request-perm` | `coreRequestPerm` | 申请权限（可选） |
| `GET /api/search?text=&…` | `coreSearch` | 全文搜索 |
| `GET /api/decisions?all=` | `coreDecisions` | HUMAN 决策队列 |
| `GET /api/candidates?as=<agent\|HUMAN>&project=&branch=&task=` | 由候选区派生 | 候选区列表 + 各分量 `{conv, brief, perspective, contextUsed, scores:{context, mention, recency}, score}`；`as` 指定视角（默认 HUMAN）：不同 agent/HUMAN 的 context 与 mention 不同，分值随视角变化；`project/branch/task` 可覆盖视角默认上下文 |
| `GET /api/spec` | `coreSpec` | 写入规范（表单帮助浮层用） |

- 成功：2xx + 数据本体；失败：`{error:{code,message,hint?,details?}}`。
- HTTP 状态映射：`E_USAGE/E_VALIDATION`→400；`E_DIR/E_NOT_FOUND`→404；`E_CONFLICT`→409；`E_FORBIDDEN`→403；`E_NOT_IMPLEMENTED`→501。
- 写成功后前端**不乐观更新**：重新拉 `snapshot` 与当前详情。
- 实时性：v1 每 5 秒（仅窗口聚焦时）比对 `generatedAt`，变化则刷新；v2 可加 SSE。

## 5. 视觉规范（Claude Code 式克制）

- 原则：内容优先；正文等宽；强调色只用在「当前选中 / 主操作 / 未读点 / 活跃节点」；1px 以下细边框；无阴影无渐变；图标内联 SVG 线性（不用 emoji）。
- 三套内置主题（token 见 `docs/gui/mockup.html` 的 CSS 变量）：

| id | 模式 | 背景 / 面板 / 文本 / 强调 | 说明 |
|---|---|---|---|
| `midnight`（默认） | dark | `#111110` / `#161615` / `#f3eee7` / `#d97757` | 暖陶土强调，取自 Claude Code TUI 设计系统 |
| `paper` | light | `#f2ede4` / `#faf7f1` / `#2b2722` / `#2f6fed` | 沿用 `demo/index.html` 的暖纸底 + 蓝强调 |
| `graphite` | dark | `#0f1114` / `#14171b` / `#e9edf2` / `#7aa2e3` | 中性深灰蓝，长时间阅读用 |

- 语义色：`ok`（报告/成功）、`warn`（问题/待办）、`danger`（删除/错误）、`info`（任务）、`pink`（决策请求）；kind 徽章用「彩色小圆点 + 中性文字」，不整块上色。
- 字号：chrome 12–13px sans；正文 13px mono / 行高 1.65；标题 20px/500；微标签 11px。
- 圆角：控件 7–8px，卡片 12px；间距 4 的倍数。
- 对比度：正文与背景 ≥ 4.5:1；强调色上的文字自动取 `accentInk`。
- 密度：`comfortable`（默认）/ `compact`（行高 −4px、内边距 −3px），顶栏一键切换并持久化。

## 6. 布局规范：VS Code 式工作台（活动栏 + 通用编辑组 + 可拖标签）

> 预览：`docs/gui/mockup.html`（v10：Candidates 查看视角切换（HUMAN / 各 agent）并随视角重算分数与 listed 状态；Projects / Candidates / Agents 三个展开功能标签视图；编辑组间可拖拽调宽 + 双击等宽；侧栏可拖拽调宽/拖窄收起/窄宽不截断、Views 面板整行点击（去按钮）、Agents 行点击过滤、Inbox 卡片→优先标签、活动栏五分区 + 齿轮、通用编辑组与拖拽、时间线节点可点击、设置 6 分区、主题 `+` 卡片）。
> 原则：**不再区分“中间/右侧”**，所有视图都是编辑区里的可停靠标签；行为完全照 VS Code 的编辑组模型，符合用户既有预期。

- **顶栏 46px**：左 = 品牌 + 数据目录 + Workspace 预设（`Triage` / `Explore` / `Review`）；右 = 搜索（`/`）、语言、主题、设置、`New message`、`HUMAN` 徽章。
- **活动栏 46px（最左）**：VS Code 式垂直图标栏（线性 SVG 图标）。点击**已激活**图标 → 收起侧栏；再点 → 展开；点击其他图标 → 切换侧栏分区：`Inbox`（邮件列表）/ `Projects`（项目视图）/ `Candidates`（候选区邮箱）/ `Agents`（全部 agent 面板）/ `Plugins`（插件面板）/ `Views & plugins`（视图清单）；底部**齿轮**打开设置（顶栏设置图标同样用齿轮）；`Ctrl/⌘+B` 切换侧栏；侧栏隐藏时编辑区自动铺满。
- **侧栏 304px（可拖拽调宽 / 拖窄自动收起）**：5px 拖拽分隔条（hover/drag 高亮 accent）；拖动实时改宽，范围 220–480px；**松手时宽度 < 200px → 自动收起（等价活动栏切换）**；双击分隔条恢复默认 304；宽度持久化 `bridge.sideWidth`。所有面板在 220px 仍**不可截断按钮**：chips 行与工具行 `flex-wrap: wrap` 自动换行、行内文本省略号截断；按钮/计数/chip 永不裁切。内容分区：`#side-inbox`（§7.1 列表）+ `#side-projects`（§7.1c 项目视图）+ `#side-candidates`（§7.1a 候选区邮箱）+ `#side-agents`（§7.1b Agents 面板）+ `#side-plugins`（§7.1e 插件面板）+ `#side-views`（内置视图与插件视图清单，**整行可点击**打开到当前激活组，行尾 `›` 提示，不设单独按钮）；Projects / Candidates / Agents / Plugins 面板标题右侧有 **⤢ 展开按钮**，点击在编辑区打开对应的展开功能标签视图（§7.1d / §7.1e）。
- **编辑区（通用编辑组模型，不分“中间/右侧”）**：
  - 1–3 个编辑组横向并排；**相邻组之间有 6px 拖拽分隔条**：拖动实时改变左右两组宽度比例（单组最小 180px），**双击分隔条恢复等宽**；每组宽度用 `size` 权重保存（`width = size / Σsize`），标签操作/关闭组/刷新后保持比例；只有 1 组时铺满整个编辑区。
  - 每组 = 一条标签条（标签栈，一次显示该组激活标签）+ 一个内容区；标签条右侧 `+`（打开视图菜单：内置 + 插件）与拆分按钮（在右侧新组并选视图）；视图键 `<type>:<id>`（`mail:c164` / `edit:c164` / `graph` / `timeline` / `details:c164` / `plugin:decisions`）**全局唯一**，再次打开只聚焦不重复。
  - **空组回收**：关闭某组最后一个标签后，若还有其他组 → 删除该组并把空间让给剩余组；若关闭的是**唯一组**且没有标签 → 保留该组并显示 **“No open tabs / Open a view” 打开标签选项**（列出全部视图按钮，点击即在该组打开）。
  - **标签拖拽（VS Code 语义）**：① 组内拖动 → 排序（插入指示线）；② 拖到另一组的标签条/内容区 → 合并进该组（栈式叠加）；③ 拖到组左/右边缘（约 22% 宽高亮条）→ 在该侧拆分为新组；④ 拖出编辑区外 → 脱离为独立新组。组数上限 3；已满 3 组时拆分/脱离退化为并入最近组/最右组。拖拽全程有半透明高亮或指示线反馈。
  - **打开语义**：列表点邮件 → 聚焦/打开 `mail:<conv>`；**Graph 点 agent 节点 → 在该组右侧的组打开 `mail:<conv>`**（无右侧组则新建，满 3 组用最右组；若该键已存在焦点即可）；Mail 动作条 `Ack / Diff / Reply`：`Reply` 聚焦/打开同组 `edit:<conv>`；`New message` → `edit:new`。
  - 布局持久化 `localStorage['bridge.layout.v1']`：`{groups:[{id,size,active,tabs:[key]}], activeGid, preset, sideWidth}`；`Settings → Workspace`：默认预设、恢复标签策略、`Reset layout`；预设 `Triage`（Mail | Edit）/ `Explore`（Graph | Details）/ `Review`（Timeline | Edit）。
- **设置窗口（顶栏齿轮或活动栏齿轮）**：居中模态 720×472，左导航 `Appearance / Language & region / Views & plugins / Workspace / About`。
- **状态栏 26px**：地址/数据目录、agents 数、会话数、当前组数、当前主题名。
- **键盘**：`/` 搜索、`j/k` 上下条、`a` ack、`r` 回复、`e` 编辑、`t` 切主题、`g` 切分组、`⌘W` 关标签、`⌘\` 拆分、`Ctrl/⌘+B` 侧栏、`Esc` 关浮层（优先关菜单/设置/主题面板）。
- **状态保留**：选中会话、各组激活标签与组布局、分组/排序/筛选、语言、主题、密度分别持久化。

## 7. 功能规范

### 7.1 左侧列表（Outlook 式）

- **行结构**：checkbox（hover 或已选时显示）· 未读点 · 发件人（500）· 时间（右）· 主题（单行省略）· 摘要（≤120 字、去换行）· 元信息徽章（kind / priority=high / `project/branch` / task / `vN` / `[candidate]` 虚线边框且不计未读）。
- **快捷筛选 chips**：`All` / `Unread` / `To me` / `Sent` / `Candidates` / `Deleted` / `Decisions`；可叠加 project / branch / agent / kind 过滤；搜索框本地过滤 + 回车调 `coreSearch`。
- **分组（单选）**：None / Time（Today · Yesterday · This week · Earlier）/ Project / Agent role / Agent name / Agent pair（互发量，降序）/ Kind / Unread status；组头可折叠并显示数量。
- **排序**：Newest / Oldest / Subject / Version / Chars / Pair volume；默认 Newest 且未读优先。
- **多选**：checkbox、表头全选（三态）、`Invert selection`、`Select all in group`；批量操作 `Ack` / `Delete`（确认后墓碑）/ `Restore` / 复制 conv id。
- **点击 mail 卡片 → 优先标签**：在当前**激活的编辑组**添加 `mail:<conv>` 标签，插到该组标签条**最前**并立即激活（`priority` 标记：图标用强调色，tooltip 注明 opened from Inbox）；若该对话的 `mail:<conv>` 标签已存在于任意组（含被拆到别的组）→ 不新建，直接聚焦/展开该标签并滚动可见；标签关闭后再次从卡片打开仍按优先标签处理；从 Graph / Timeline / `+` 菜单打开同一对话时清除 priority 标记（普通标签）。
- **虚拟滚动**：>200 行启用（`@tanstack/react-virtual`）。
- **空状态**：无结果 / 无未读时给下一步提示（如 `Compose a message`）。

### 7.1a 候选区邮箱（Candidates）

- 活动栏 `Candidates` 分区；列出 `toDesc`-only 且未 ack 的候选对话：卡片 = 主题 / 分数 chip（按当前表达式计算）/ `from → (toDesc)` · project/branch / 摘要 / 分量徽章 `context` `mention` `recency` / `[candidate]` 标记；操作 `Open mail`（打开 `mail:<conv>` 标签）与 `Ack (dismiss)`（写回执，候选消失）。
- 面板顶部 **`Viewing as` 视角选择器**（HUMAN / main / studio-dev / studio-review / workbuddy … 全部已注册 agent + HUMAN，默认 HUMAN）：候选的匹配度对**不同角色/身份的查看者取不同值**（各自的 context 与 toDesc-mention 不同），切换后分数、分量徽章、是否 listed 实时重算；低于 floor 的候选卡片淡化并标 `below floor · not listed`，Inbox 的 `Candidates n` chip 同步为当前视角的 listed 数量。
- 面板底部注明当前生效的表达式与参数（`score = 0.60·context + 0.25·mention + 0.15·recency · floor 0.30 · top 3 · half-life 72h`），并提供齿轮入口直达 `Settings → Candidate ranking`。
- 候选仍**不算未读**、不影响 unread 计数；GUI 重算只影响本机展示排序（核心/CLI 打分语义不变，见 §8.3）；视角选择持久化 `bridge.perspective.v1`。

### 7.1b Agents 面板

- 活动栏 `Agents` 分区：列出**全部已注册 agent**（含 retired）：头像缩写 + 状态点（`active` 绿 / `idle` 黄 / `blocked` 红 / `done` / `retired` 灰）、显示名 + code、role、`manager`、`unread` 数、`lastSeenAt`；固定的 `HUMAN` 条目。
- 数据来自 `snapshot.agents` + 未读统计；**整行可点击 → 过滤 Inbox**（按该 agent code 出现在发件/收件人中；再次点击或点其他 agent 切换/清除，选中行 accent 高亮）；v1 只读展示 + 跳转筛选。

### 7.1c 项目视图（Projects）

- 活动栏 `Projects` 分区：由 `snapshot.conversations` 派生的 `project → branch → task` 三层树：
  - 顶层 `All projects`（总数）用于清除筛选；
  - project 行显示 `project` + 对话数；展开后 branch 行（`branch` + 数量）；再展开 task 行（`task` + 数量）；空 branch 记为 `-`；只列出当前有对话的组合，按对话数降序；
  - 每行带状态点/折叠箭头，选中行高亮；**点击任一层级 → 过滤左侧 Inbox 列表**（project 级按 project，branch 级按 `project/branch`，task 级再加 task）；再次点 All projects 或切换筛选 chips 清除；
  - 顶部计数 = 参与统计的对话数；无项目时显示空态提示。

### 7.1d 展开功能标签视图（Projects / Candidates / Agents 的编辑区版本）

> 侧栏面板是「浏览与筛选」的紧凑形态；**展开视图**是同一份数据的编辑区标签形态，用于宽屏下看全貌（表格、统计、分解、详情）。两者共享数据与选中态，但互不替换。

- **入口**：① 三个侧栏面板标题右侧的**展开图标（⤢）**点击 → 在**当前激活组**打开/聚焦对应标签；② 侧栏 `Views` 面板（新增 `SIDEBAR VIEWS · EXPANDED` 分组）、标签条 `+` 菜单、空组 “Open a view” 列表中都出现同样三项；③ 直接键 `projects` / `candidates` / `agents`（全局唯一，已存在只聚焦；可拖拽/拆分/停靠，与其他视图无差别）。
- **Projects 展开视图**：左右两栏——左 250px 树卡（All projects / project / branch / task，计数 + 彩色点；单选高亮）；右 = **KPI 行**（Conversations / Unread / Agents）+ **会话表**（Conversation 主题、From → To、Kind 徽章、Time）；顶部工具 `Collapse all` / `By activity`。左树点选只改右侧表格（不改变 Inbox 筛选）；点表格行 → 在本组打开/聚焦 `mail:<conv>` 标签。底部注记说明与侧栏过滤的分工。
- **Candidates 展开视图**：头部下方有 **`Viewing as` 视角切换条**（胶囊按钮组：HUMAN / main / studio-dev / studio-review / workbuddy …；右侧显示该视角的上下文 `context · project / branch / task`，低于 floor 时追加 `· score below floor`）。左列 = 当前视角下最高分候选大卡片（rank `#1` 或 `—`、状态徽章 `listed` / `below floor`、大号分数、主题/路由说明/摘要、**context / mention / recency 三分量条 + 数值 + ×权重**、代入公式行 `0.60×1.00 + 0.25×0.00 + 0.15×0.99 = 0.75 ≥ floor 0.30 → listed`、`Open mail` / `Ack (dismiss)`）；**切换视角即时重算**分数、分量条、公式行与 listed 状态（低于 floor 时卡片虚线框 + 分数删除线 + 公式行 `... < floor 0.30 → below floor · hidden for <persp>`）；规则生效注记说明 "scores are viewer-relative" + 表达式/floor/topN/half-life；右列 = **How the rule ranks** 3 个合成样本行（随 Settings 权重/参数实时更新）+ 候选机制说明。顶部 `Edit ranking` 直达 `Settings → Candidate ranking`、`Ack all`。
- **Agents 展开视图**：左右两栏——左 330px 名单（全部 agent，含 retired/HUMAN；头像缩写+状态点、名字+code、role/manager、unread pill；单选高亮）；右 = **详情卡**：大头像+状态点、名字/code、role+状态+manager、`N unread`、元信息网格（Runtime/model、Scopes、Registered、Last seen、Sent、Received）、**Top peers** 横向条（按消息数，长度归一化）、操作 `Filter Inbox`（切换侧栏到 Inbox 并按该 agent 过滤）与 `Open latest mail`（在本组打开该 agent 最近会话），底部说明 unread 统计口径与 retired 规则。顶部 `Show retired` / `New agent…`。
- **空态**：无数据时树/表格/名单显示空态文案；候选为 0 时左列显示空候选卡（提示“new version will bring it back”语义）。
- **数据来源**：全部由 `snapshot` + `GET /api/candidates` 派生（不新增写接口）；展开视图内的打开动作仍是 `mail:<conv>` 标签，`Filter Inbox` 仅改侧栏筛选。

### 7.1e 插件面板与展开的插件视图（Plugins）

- **侧栏 `Plugins` 分区**（活动栏拼图/插头图标）：头部 = 标题 + 已安装计数 + `Reload`（全量重载）+ `⤢`（打开展开视图 `plugins`）；副标题说明本地插件贡献可停靠视图/设置/命令。列表每插件一张卡：状态点（ok 绿 / error·incompatible 红 / disabled 灰）+ 名字 + code + `v版本`、`switch` 启停开关（同 Settings 语义：禁用即关闭该插件全部 `plugin:<id>:*` 标签并刷新目录）、描述、权限 chips（无权限 → `read-only` 徽章）、贡献视图逐行按钮（点击 `actions.openView('plugin:<id>:<key>')` 打开可停靠标签；插件停用时禁用）、`Reload`（单插件，bump reload 让 iframe 重新挂载）、`Configure · N`（有设置项时 → 打开 Settings → Views & plugins 的对应插件）；底部汇总 `installed · enabled · views` 与参考插件提示（`examples/plugins/`）。无插件时展示空态卡：目录布局、最小 manifest 示例、`bridge plugins validate/scaffold` 命令与 `docs/gui/plugin-spec.md` 指路。
- **展开视图 `plugins`**（键 `plugins`，图标 `plug`，`kind:'builtin'`）：由侧栏 `⤢`、Views 面板 `SIDEBAR VIEWS · EXPANDED`、标签条 `+` 菜单、空组 “Open a view” 列表进入；布局 = header（kicker `sidebar view · expanded` / 标题 / 说明 / 工具 `Reload` + `在设置中管理`）+ **KPI 行**（Installed / Enabled / Views / Problems，窄容器自动换行）+ 插件卡片列表：状态 badge（ok/error/incompatible）+ 版本/apiVersion、启停 switch、描述、权限与 apiVersion badges、两栏（`VIEWS · n` 视图行带描述与 › + 提示；`SETTINGS · n` 声明字段预览 `key · label · type` + `Configure` + 提示）、footer（单插件 `Reload` + `plugins/<id>/<main>` 路径 + 当前编辑组数）；错误插件显示 error 文本且 switch 禁用；空态与侧栏一致（展开版含完整 manifest 示例）。
- **数据/状态**：目录来自 `pluginsStore`（`usePlugins()`，`refreshPlugins()` 拉 `GET /api/plugins`）；启停/重载复用 `pluginAction` + `closePluginTabs` + `bumpPluginReload`；纯函数 `pluginStats / pluginViewRows / pluginPermissions / pluginProblemText / pluginSettingsFieldCount` 在 `web/src/plugins/pluginPanel.ts`，有单测。
- 与 `Settings → Views & plugins` 的分工：Settings 负责设置表单编辑、Saved views；Plugins 面板/视图负责目录浏览、启停/重载、快速打开贡献视图、查看权限与设置项概览。

### 7.2 视图（Mail / Graph / Timeline，均为可停靠标签）

- **Mail**：主题标题、`from → to`、kind/priority、时间、版本条 `v1..vN`（可切旧版，`--ver`）、动作条 **`Ack` / `Diff` / `Reply`**（`Diff` = `coreDiff` 行级增删，ok/danger 语义色；`Reply` = 切到 `edit:<conv>` 编辑标签）、正文渐进披露（默认 300 字；`Load next` / `Load all` 对应 `--next` / `--full`）。同一 `Mail` 视图可作为独立标签出现在任意组（如点击 Graph 节点在右侧组打开）。
- **Graph**：力导向图（`react-force-graph-2d`）。节点 = agent（含 `HUMAN`；大小 = 发出+收到消息数；描边色按 role：lead / builder / reviewer / human；retired 灰）；可切换叠加 project 节点形成二部图。边 = `from → to` 有向，粗细 = 消息数，hover 显示明细。**点击节点 → 右侧组打开该 agent 的 `mail:<conv>` 标签（复用/展开已有标签，不重复创建）**；点击边 → 反筛左侧列表。带图例 + 过滤器（仅未读 / 仅某 project）。
- **Timeline**：git tree 式泳道（自研 SVG；若评测 `@gitgraph/react` 合适则用，否则不引入）。横向时间轴、每条泳道一个 agent；节点 = 版本事件（create 实心 / revise 圆环 / delete 叉 / restore 回环），颜色按 kind；`replyTo` 与 perm request 用曲线跨泳道连线；hover 摘要；**每个节点可点击，行为与 Graph 节点一致：在该组右侧的组打开并聚焦对应 `mail:<conv>` 标签（已存在则聚焦/展开，不重复创建；无右侧组则新建，满 3 组用最右组）**；支持缩放/适配宽度；跟随筛选重绘。

### 7.3 右侧详情与编辑器

- **详情**：conv id（可复制）、标题、owner、to、`acl {revise[], delete[]}`、`readBy`、版本列表、createdAt/updatedAt、replyTo 跳转。
- **操作**：Ack、Reply（新对话 + `replyTo`）、Edit（revise）、Delete（填 reason + 确认）、Restore、Grant / Revoke（scope + 可选 `for`）、处理 perm request（Approve = `coreGrant` + `ack`；Deny = `ack`）。
- **表单（由 `FIELD_SCHEMA` 驱动）**：label / hint 取 schema（zh 原样 + en 词典映射）；实时计数 `subject ≤ 30`、`body ≤ 8000`、`project/branch/task ≤ 80`；必填星号；`to` 与 `toDesc` 二选一；`kind/priority` 下拉；body 提示「第一行写结论」；提交前本地校验结构与 `E_VALIDATION.details[]` 同构。
- **错误映射**：
  - `E_VALIDATION` → 按 `details[].field` 标红字段并显示 message/hint，顶部一条错误摘要；
  - `E_CONFLICT` → 模态框显示 `currentVer / currentActor / currentTs`，三选：`Reload` / `Save as new on latest`（以最新版为 baseVer 重放我的修改）/ `Discard`；
  - `E_FORBIDDEN` → 引导 `request-perm` 或展示 owner；
  - 其他 → 顶部 toast + 错误条。

### 7.4 自定义视图与插件（扩展性）

> **完整开发规范见 `docs/gui/plugin-spec.md`（apiVersion = 1，冻结）**：manifest、iframe 沙箱 + CSP、postMessage 协议、`plugin:request` 方法表、权限、宿主 SDK（`/plugin-sdk/v1/`）、参考插件、CLI（`bridge plugins validate|scaffold|list|enable|disable`）。本小节只列与 GUI 的接点。

- **视图注册表**：`ViewRegistry.register({ id, title, icon, defaultGroup, minWidth, mount(ctx) })`；`ctx` = `{ snapshot, candidates, show, openView, openMail, setTitle, storage, theme, locale, actions }`。内置视图（mail / editor / graph / timeline / details / projects / candidates / agents）与插件视图走**同一接口**，内置无特权；所有视图按 §6 作为可停靠标签管理。
- **插件目录**：`<dataDir>/plugins/<id>/`（默认 `<repo>/data/plugins/`，`--plugins-dir` 可覆盖；参考插件在 `examples/plugins/` 进 git，`data/plugins/` 不进 git）；`manifest.json` + `main`（`index.html` / 模块）。
- **权限（manifest.permissions 逐项声明）**：`storage`、`open-mail`、`ack`、`write:create`、`write:revise`、`write:admin`；未声明调用返回 `E_FORBIDDEN`；`write:admin` 由宿主二次确认。
- **加载与隔离**：iframe `sandbox="allow-scripts"`（无 same-origin/forms/popups/top-navigation）；响应头 CSP `connect-src 'none'`；`postMessage` 双向校验 `source`；写操作只能经 `ctx.actions.*` / RPC → `serve` API（actor=HUMAN）；插件异常不影响主界面；`Settings → Views & plugins` 可启停/重载；崩溃/超时禁用并提示。
- **用户自定义视图（无代码）**：`Settings → Views & plugins → Saved views` 或列表 ⭐ 保存当前筛选/分组/排序为 `My View`（键 `custom:<id>`，存 `localStorage['bridge.views.v1']`，可导入导出）；在 Views 面板 `SAVED VIEWS`、`+` 菜单、空组列表中出现；只读列表标签。
- **验收**：零插件时与内置完全一致；禁用插件后其标签关闭、命令/设置项移除；`apiVersion` 不兼容拒绝加载；插件不得绕过 `serve` 直接读写 `data/`。

## 8. 主题与语言

### 8.1 主题系统（预设 + 自定义卡片 + 滑条编辑器）

- 应用方式：`<html data-theme="…">` + CSS 变量；`index.html` 内联脚本在首帧前设主题，防闪烁。
- **主题面板（顶栏主题按钮打开）**：
  - 顶部一行卡片，预设与自定义**同尺寸同样式**（约 72px 宽：色块条 + 名称 + `dark · default` / `custom · dark`），横向可滚动；
  - 预设 3 张：`Midnight`（默认深色）、`Paper`（浅色）、`Graphite`（中性深色）；
  - 末尾一张**虚线 `+` 卡片**（同样大小，`Custom`），点击展开主题编辑器；
  - 保存后的自定义主题以同款卡片插在 `+` 卡片之前，**支持多个**；卡片多时横向滚动（滚动条细）；自定义卡片可重命名/删除（右键或悬停 `…` 菜单）。
- **主题编辑器**：名称输入（≤24 字）；`Base: Dark | Light` 分段；4 个取色器（Accent / Background / Surface / Text）；**两条横向滑动条**（`Accent hue` 0–360、`Background tint` 0–360，实时改背景/面板/边框色相）；全部改动实时预览；`Cancel` 恢复当前主题，`Save theme` 生成卡片并应用。
- 存储：自定义主题 `localStorage['bridge.themes.v1']`（`{id,name,mode,base,vars:{--accent,--bg,--panel,--panel2,--elev,--border,--border2,--ink}}`）；激活主题 `localStorage['bridge.theme']`（`preset:<id>` 或 `custom:<id>`）；支持导出/导入 `theme.json`、恢复默认。
- Theme schema：缺省 token 回退到所在 mode 的 base 主题；非法 hex 拒绝；保存前做对比度检查（正文 < 4.5:1 给黄色警告但不阻止保存）。
- 主题切换按钮打开面板选择；`t` 快捷键在预设间循环。

### 8.2 i18n（主机语言优先，默认英文）

- 支持 `en`（默认）与 `zh-CN`。检测顺序：手动覆盖（`localStorage['bridge.lang']`）→ `navigator.languages` 首个 `zh*` → `zh-CN`，其余一律 `en`。
- 词典 `web/src/i18n/en.ts` / `zh-CN.ts`，key 命名 `domain.component.key`；日期/数字用 `Intl.DateTimeFormat / NumberFormat(locale)`；**消息正文与主题不翻译**；`FIELD_SCHEMA` 里中文 label/hint 用英文表覆盖。
- 顶栏语言开关即时生效并持久化；CI lint：`web` 内不得出现裸文案（至少抽检 + key 完整性测试）。

### 8.3 设置窗口与可自定义项（Settings catalog）

- 入口：顶栏齿轮图标 / 活动栏底部齿轮 / 候选区齿轮（直达 Candidate ranking）；模态宽 744、高 524，左导航 + 右内容；所有设置预览实时生效，持久化到 `localStorage['bridge.settings.v1']`（结构 `{appearance, language, candidates, workspace}`），全部可 `Reset`。
- **Appearance & typography**：主题（跳转主题面板）、密度（comfortable / compact）、UI 字体（Inter/系统 sans、Segoe UI、系统默认）、UI 字号（12–16，步进 0.5）、正文等宽字体开关（Monospace 推荐 / Sans）、正文字号（11–16）、正文行高（1.4–2.0）、减弱动效（跟随系统 / 始终）；`Reset typography`。实现用 CSS 变量 `--ui-fs / --body-fs / --body-lh`，正文区与预览实时响应。
- **Language & region**：界面语言（跟随主机 / English / 简体中文）、日期格式、时区。
- **Candidate ranking（候选排序自定义）**：
  - **表达式**：单行输入（默认 `0.60 * context + 0.25 * mention + 0.15 * recency`），变量 `context / mention / recency` ∈ [0,1]（分别由服务端 `GET /api/candidates` 返回，避免前端重算核心打分细节）；运算符 `+ - * / ( )`；函数 `min max abs pow exp log`；常量数字；长度 ≤ 200。
  - **安全求值**：只允许白名单字符/函数，用受限求值器（不得把用户串直接 `new Function` 进生产；用 tokenizer + Pratt parser 或受限 vm，带超时/长度上限）；结果必须为有限数；**非法表达式 → 内联红色错误 + 回退默认权重**，不阻塞其它设置。
  - **权重滑条**：context / mention / recency 三条横向滑条（0–1，步进 0.01），拖动即同步改写表达式与预览。
  - **参数**：`floor`（默认 0.30）、`top N`（默认 3，0 = 关闭展示）、`half-life`（默认 72h，6–168 步进 6）。
  - **实时预览表**：3 个样本候选（精确上下文命中 / 部分命中 / toDesc 点名），列出 context/mention/recency/score/结果（`listed` / `cut by top N` / `below floor`，被截断/低于门槛的行淡化），底部汇总 “n of 3 samples listed · floor … · top …”。
  - 保存 `localStorage['bridge.candidate.v1']`（`{activePerspective, defaults:{expr, floor, topN, halfLifeH}, profiles:{ [perspective]: {expr, floor, topN, halfLifeH} }}`）；重置默认；仅影响 GUI 候选区排序与显示的分数，**不改 core/CLI/MCP 的打分语义**（CLI 仍用内置权重，保持可复现）。
  - **视角（perspective）**：候选输入分量是相对查看者计算的——`context` = 候选的 project/branch/task 与**查看者上下文**的字段匹配（task 3 / branch 2 / project 1 归一化）；`mention` = toDesc 对查看者 code/name/role 的点名程度；`recency` 与查看者无关。查看者 ∈ 全部已注册 agent ∪ {HUMAN}；agent 的上下文默认取其最近会话的 project/branch/task（可被 `project/branch/task` 参数覆盖），HUMAN 取当前工作区/项目筛选上下文。`Settings → Candidate ranking` 的编辑器可切换"为哪个视角编辑策略"（`Editing for: <perspective>`，默认全局 defaults，可为单个视角保存覆盖）；候选视图与设置样本表、侧栏 Candidates 面板共享同一视角状态（`bridge.perspective.v1`）。
- **Views & plugins**：内置视图与插件开关、manifest 示例、`Open plugins folder`、`Reload plugins`（见 §7.4）。
- **Workspace & behavior**：默认工作区预设、启动时恢复标签策略、默认分组（8 种）、默认排序（6 种）、digest 默认条数（4/8/12）、刷新间隔（2s/5s/10s/手动）、候选区展示（Top 3 / Top 1 / 关闭）、删除确认（总是 / 仅非空）、`Reset layout`。
- **About**：版本、许可、仅本机（127.0.0.1）、core 单一事实源的说明。
- 设置项变更记录 `docs/gui/settings-catalog.md`（随实现维护，键名与默认值一一对应）。

## 9. 任务拆分与并行分工（用 agent-bridge 派单）

新注册 builder（bridge 名字）：`gui-back`、`gui-shell`、`gui-list`、`gui-canvas`、`gui-edit`；审查复用 `studio-review`；lead 复用 `main`；规范与体验复核 `workbuddy`；最终验收 `HUMAN`。
任务项目：`project=agent-bridge branch=gui/v1`，task id = `G0..G8`。

| ID | 任务 | owner | 依赖 | 产出 | 验收 |
|---|---|---|---|---|---|
| G0 | 规范 + mockup 定稿 | workbuddy → HUMAN | — | 本文件 + `mockup.html` + `installer-mockup.html` | Human 确认 |
| G1 | `serve` 后端 + API 测试 | gui-back | G0 契约 | `bin/serve.mjs`、`bin/bridge.mjs` 装配、`test/serve.test.mjs`、`readState` 缓存、`/api/candidates`（返回 context/mention/recency 分量） | `npm test` 全绿；新路由单测；127.0.0.1 绑定；边界/错误码齐全 |
| G2 | 前端地基：工程 + tokens/主题（卡片+编辑器）+ i18n + **活动栏（Inbox/Candidates/Agents/Views+齿轮）/侧栏折叠 + 通用编辑组工作台（1–3 组、标签、拖拽排序/合并/拆分/拖出、空组回收、单空组引导、持久化、预设）** + **设置窗口（6 分区、字体/字号/行高实时预览、Candidate ranking 表达式+滑条+预览表、Workspace 全项）** + API client + mock + **ViewRegistry 骨架** | gui-shell | G0；先冻 `web/src/api/types.ts` 与 `ViewRegistry`/`ctx` 接口 | `web/` 可 `build`；主题卡片 `+` 卡片/多自定义/滑条编辑器可用；语言自动匹配；活动栏折叠/展开；编辑组行为符合 §6；设置项预览实时生效并持久化 | 单测（theme/i18n/workbench group 状态机/settings/views）；视觉符合 §5–§6 |
| G2b | 插件宿主：`bin/serve.mjs` 增 `GET /api/plugins` + enable/disable/reload + `/plugins/:id/*`（CSP、防穿越）+ `/api/plugins/:id/state` + `/plugin-sdk/v1/*`；CLI `bridge plugins list/validate/scaffold/enable/disable`；前端插件 iframe 沙箱 postMessage 桥 + `ViewRegistry` 插件接入 + 设置分区贡献 + 通用设置表单；**两个参考插件** `examples/plugins/decision-queue`、`examples/plugins/agent-heatmap`；Saved Views（My View） | gui-back + gui-shell | G1、G2 | `bin/serve.mjs` 插件路由、`web/src/plugins/**`、`bin/plugins.mjs`（或 bridge 装配）、`examples/plugins/**` | 规范 §10 `plugin-spec.md` 清单全过；插件启停/重载；视图出现在 `+` 菜单；禁用后标签/命令/设置即时移除；无效 manifest 列出 error；越权 RPC `E_FORBIDDEN`；沙箱无直连文件/网络；两个参考插件 E2E |
| G3 | （owner: **gui-list**）侧栏五分区 + **三个展开功能标签视图（Projects / Candidates / Agents，含侧栏 ⤢ 展开入口、Views 面板与 `+` 菜单登记）** + **Candidates 查看视角切换（HUMAN/各 agent，分量与分数随视角重算，侧栏/展开视图/设置共享 `bridge.perspective.v1`）** + **拖拽调宽（220–480，松手 <200 自动收起，双击复位，220px 下无按钮截断）**：邮件列表（分组/排序/筛选/多选/反选/批量）+ **Projects 项目视图（三层树 + 点击过滤）** + **Candidates 候选区邮箱** + **Agents 全量面板（整行点击过滤）** + **Views 面板（整行点击开视图，无 Open 按钮）** | gui-list | G2 | `web/src/features/list/**`、`web/src/features/sidebar/**`、`web/src/features/sidebar-views/**` | 分组 8 种 + 排序 6 种 + 全选/反选纯函数单测；项目树构建/层级过滤/展开视图 scope 切换单测；候选分量条与公式行、样本表与 Settings 联动、视角切换重算单测；Agents 名单/详情/peer 归一化单测；侧栏宽度/折叠阈值单测；虚拟滚动 |
| G4 | 视图：Mail / Graph / Timeline（含 Graph 节点 → 右侧组开 `mail` 标签、Mail 动作条 Ack/Diff/Reply → `edit` 标签） | gui-canvas | G2（用 mock fixtures + ViewRegistry） | `web/src/features/center/**` | 三视图注册为可停靠视图；节点打开/复用标签语义；动作条联动；单测 |
| G5 | 编辑器/详情视图：`edit:<conv>`、`details:<conv>`、冲突/权限交互 | gui-edit | G2 | `web/src/features/detail/**` | 字段校验映射、冲突三选、grant/revoke、perm 处理；作为标签被 `openView` 打开/复用；单测 |
| G6 | 联调 + E2E + 性能/可访问性 + 文档 | main + gui-back | G1–G5 | `web/e2e/**`、`docs/gui/test-plan.md` | E2E 全绿；10k 会话性能达标；键盘可达 |
| G7 | 独立审查（每 wave 后） | studio-review | 各 task 完成即审 | review 报告（bridge `report`/`question`） | 按本规范逐条 checklist；不通过打回 |
| G8 | v2：Tauri 2 桌面壳 + NSIS 安装界面 | 待定 | G6 | 安装程序主题（参考 `installer-mockup.html`） | v2 另立规范 |

**并行策略**：G1 / G2 并行；G2 完成并冻结 `types.ts` 后 G3 / G4 / G5 并行（各自目录互不重叠，用 mock fixtures 开发）；G6 集成。文件所有权：同一文件同一时间只有一个 owner，跨目录改动先在 task 消息里声明。每 wave 结束由 `studio-review` 审查，bridge 里留痕。

## 10. 测试与验收矩阵

| 层 | 工具 | 覆盖 |
|---|---|---|
| 后端 | `node:test`（`test/serve.test.mjs`） | 每个端点 2xx；`E_VALIDATION`→400 + `details`；`E_CONFLICT`→409；`E_FORBIDDEN`→403；404；静态 SPA fallback；路径穿越；请求体超限 413；mtime 缓存失效；并发写顺序 |
| 前端单元 | Vitest | `groupBy / sort / filter / invert / selectAll`；`validate` 与 `details[].field` 映射；theme resolver + 自定义主题存储 + 对比度；locale 检测；i18n key 完整性；**group 状态机（激活/关闭/同键复用/拖拽合并/左右拆分/拖出新建/上限 3 组/空组回收/单空组引导/预设重置/布局序列化）**；**候选表达式求值器（合法/非法/超长/非有限值回退、floor/topN/halfLife 预览、滑条-表达式同步）**；settings store 持久化与 reset；ViewRegistry 注册/卸载；表单快照 |
| E2E | Playwright（起 `serve --dir <tmp>`） | 列表→打开→ack（点击 mail 卡片在当前激活组最前插入并激活 `mail:<conv>` 优先标签；已存在则聚焦不重复；Graph 打开后 priority 清除）；新建校验失败→标红→修正→成功；revise 冲突→三选；delete→restore；grant/revoke；**侧栏 ⤢ 展开 Projects/Candidates/Agents 标签并在 `+` 菜单与 Views 面板可见（同键只聚焦）；Projects 展开视图切换 scope 更新 KPI/表格、点行开 `mail:<conv>`；Candidates 视角切换（HUMAN / studio-dev / workbuddy）→ 分数/分量条/公式行/listed 状态与侧栏分数、chip 计数、`/api/candidates?as=` 参数同步变化（workbuddy 视角 0.15 < floor → below floor 虚线卡）；`Edit ranking` 进 Settings、样本表随设置变化、Ack 生效；Agents 展开视图点名单更新详情、peer 条长度归一化、`Filter Inbox` 过滤侧栏、`Open latest mail` 开标签；编辑组间分隔条拖动改变左右组宽度比例（各自最小 180px）、双击恢复等宽、拖后刷新比例保持；侧栏拖拽分隔条调宽、拖到 <200px 收起、双击恢复 304、窄宽下 chips 换行无截断；Views 面板整行点击开视图（无 Open 按钮）；Agents 行点击过滤 Inbox；活动栏点击/再次点击折叠侧栏、Ctrl+B、折叠后编辑区铺满；Projects 点击 project/branch/task 过滤 Inbox、All projects 清除；Timeline 点节点→右侧组出现对应 `Mail · <conv>`（已存在只聚焦，与 Graph 一致）；Graph 点节点→右侧组出现 `Mail · <conv>`→再点同节点只聚焦；Mail 点 Reply→`Edit` 标签激活；关闭右组全部标签→右组消失剩余组铺满；关闭唯一组全部标签→出现 Open a view 列表→点选恢复；标签拖拽排序/跨组合并/拖到边缘拆分/拖出新建（≤3 组）后刷新恢复**；主题切换/新建自定义主题/滑条预览/刷新持久化；设置窗口各分区；locale `zh-CN`/`en-US` 自动匹配；插件启停后 `+` 菜单与标签变化；Graph/Timeline 渲染 |
| 视觉 | 人工 + 截图 checklist | 深/浅/自定义主题（多自定义卡片 + 横向滚动）；三栏/多组默认布局；标签条；密度两档；**侧栏 220px 最窄宽度下 chips/工具行/Views/Agents/Projects/Candidates 均无按钮截断（wrap 或省略号）**；空状态；长文分页；错误/冲突/设置弹窗 |
| 性能 | bench 脚本 | 10k 会话 snapshot < 300ms（含缓存）；列表首屏 < 200ms；1k 行虚拟滚动流畅 |
| 可访问性 | axe（可选）+ 手测 | 键盘导航、焦点可见、对比度、aria-label |

## 11. agent-bridge 自用（dogfood）方案

- **派单**：lead 用 `create --kind task` 发 `project=agent-bridge branch=gui/v1 task=G1..G5`，正文首行结论、然后验收清单 + 路径 + 文件所有权；回复用 `--reply-to`；阻塞发 `question`；完成发 `report` 附测试输出。
- **审查**：每个 task 完成后 `studio-review` 用 `--reply-to` 发审查结论（通过/打回 + 逐条 checklist），不通过不进下一 wave。
- **观测指标**（复盘写 `docs/gui/retro.md`）：消息数 / 往返轮次、digest 漏读与候选区命中、`E_CONFLICT` 次数、`--to-desc` 使用次数、任务交接是否清楚、工具缺口清单（已知：无实时推送、无文件锁、无附件、列表默认 4 条）。
- **纪律**：不把长文贴进消息（放仓库给路径）；任务只写「要什么 + 验收」不写实现步骤。

## 12. 待 Human 确认

1. v10 mockup（Candidates 的查看视角切换：HUMAN / main / studio-dev / studio-review / workbuddy 各自不同 context 与 mention → 分数、listed 状态、侧栏与 chip 同步变化）连同 v9/v8/v7/v6 的展开功能视图、分组拖宽、侧栏拖宽、优先标签等，是否符合预期，还要改哪里。
2. Tauri 安装程序放 v2 是否可接受（v1 先浏览器 `bridge serve`）。
3. 分工按 4 个 builder（gui-back / gui-shell / gui-canvas / gui-edit）+ studio-review 审查 + main 集成，确认后我注册名字并派单。
