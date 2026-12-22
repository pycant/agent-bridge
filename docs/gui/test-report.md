# GUI v1 测试与验收报告

> 2026-12-22 · 对应 `docs/gui/spec.md` v1.0 + `docs/gui/plugin-spec.md` v1 的实现验收。

## 1. 自动化测试

| 套件 | 命令 | 结果 |
|---|---|---|
| 后端（node:test） | `npm test`（仓库根） | **41 / 41 通过**（既有 27 条 + `test/serve.test.mjs` 14 条） |
| 前端类型检查 | `cd web && npm run typecheck` | 通过（0 错误） |
| 前端单测（Vitest） | `cd web && npm test` | **20 文件 / 491 用例全过** |
| 前端构建 | `cd web && npm run build` | 通过（`web/dist` ≈ 660 KB，gzip JS ≈ 177 KB） |

覆盖要点：`appStore` 通用编辑组状态机（标签排序/合并/左右拆分/拖出/上限 3 组/空组回收/单空组/priority/组宽权重/布局持久化/预设）、候选表达式安全求值与预览样本/视角分量、主题 tokens/自定义创建/对比度、i18n 词典、settings store、插件 manifest/协议/权限、Inbox 分组排序筛选选择、Projects 树、Agents 统计、展开视图、Mail 窗口/差异、Graph 数据与布局、Timeline 泳道/映射、Edit 表单校验/冲突三选/perm/草稿。

## 2. 实机联调（真实 `bridge serve`，非 mock）

启动：`node bin/bridge.mjs serve --port 4173 --plugins-dir examples/plugins`（127.0.0.1），Edge 无头 + CDP 逐项操作：

- 页面加载：TopBar / 活动栏（Inbox、Projects、Candidates、Agents、Views + 齿轮）/ 侧栏 / 双编辑组（Triage 默认：`邮件·<conv> | 关系图 | 时间线` + `编辑·<conv> | 详情·<conv>`）/ 状态栏正常；真实数据 21 会话、10 agents、2 未读。
- 活动栏 Candidates：显示 `Viewing as` 下选 + 候选卡（context/mention/recency 分量、score `0.74`、listed），切换 `workbuddy` 视角 → 0.14 < floor → 虚线卡 + `below floor`，Inbox `候选 n` chip 计数联动为 0。
- 展开 Candidates（侧栏 ⤢）：新标签 `Candidates` 入当前组；视角胶囊条（HUMAN + 全部已注册 agent）切换重算分数/分量条/公式行/样本表实时联动；`Edit ranking` 跳设置。
- 设置窗口：6 分区齐全；`视图与插件` 列出两个参考插件（状态正常、权限 chips、通用设置表单、重载/开关、Saved views 区）；Esc 关闭正常。
- 插件视图：Views 面板整行点击 `Decision queue` → 标签打开，`iframe sandbox="allow-scripts"` 加载 `/plugins/decision-queue/index.html?view=decisions`，内容正确渲染（“决策队列 / 等待 HUMAN 答复的未决决策请求 / 0 条待处理”），SDK 握手、`snapshot.get`、主题变量生效。
- 插件面板（侧栏 `插件` 分区）：活动栏 6 分区（Inbox/Projects/Candidates/Agents/Plugins/Views + 齿轮）；面板列出两个参考插件（状态点、版本、权限 chips、视图行、启停 switch、重载、配置计数）；点击视图行在激活组打开 `Decision queue` 标签并渲染；展开视图 `plugins`（`⤢`）显示 KPI 行（Installed 2 / Enabled 2 / Views 2 / Problems 0）与完整卡片（权限、apiVersion、视图行、设置项预览 `days`/`hideAcked`、配置/重载/路径）。
- Timeline：23 个可点击节点；点击首节点 → 右侧组新增 `邮件 · bf50` 标签（同键复用/右侧组语义正确）。
- Inbox 行点击：在激活组打开/聚焦 `邮件 · bf50[priority]` 优先标签。
- 主题面板：Midnight / Paper / Graphite + 自定义 `+` 卡片正常。
- 后端 API：`/api/health`、`/api/plugins`（2 插件 ok）、`/api/candidates?as=HUMAN`（返回 `perspective/contextUsed/items`）实测通过。

## 3. 已知偏差 / 后续可选

- 插件 `host:command`（manifest commands 命令面板入口）未派发；`setTitle` 命令按设计忽略；`write:admin` 用 `window.confirm`。
- `Settings → 视图与插件` 的 "打开插件目录" 改为显示路径提示（浏览器无系统文件 API）。
- 真实 API 与 mock 的候选差异：真实 `/api/candidates?as=studio-dev` 会按规则排除已被该 agent 读取过的候选；mock 演示数据保留固定分量用于展示视角重算差异。
- Inbox 无正文摘要：`snapshot` 不含 body（不直读 `data/` 约束），摘要以 `owner · reply → · toDesc` 兜底。
- 列表未做 Decisions 快捷 chip（spec §7.1 提到；Agents/Candidates/Projects 等主视图均已实现）。
- E2E 使用 CDP 手工冒烟脚本（未提交 Playwright 工程；如后续要 CI 化可把 `web/e2e` 接 Playwright）。
- 虚拟滚动为 200 行窗口 + 滚动加载（无第三方库）。

## 4. 变更入口

- 后端：`bin/serve.mjs`、`bin/plugins.mjs`、`bin/bridge.mjs`（serve/plugins 装配 + readState 缓存）、`test/serve.test.mjs`、`test/bridge.test.mjs`（仅更新 serve 断言）。
- 插件 SDK 与参考插件：`bin/plugin-sdk/v1/**`、`examples/plugins/**`。
- 前端：`web/**`（构建产物 `web/dist/**` 一并提交，clone 后 `bridge serve` 可直接打开；改前端后需 `npm run build`）。
