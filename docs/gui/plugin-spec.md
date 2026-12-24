# agent-bridge 插件与自定义视图开发规范（Plugin & View SDK）

> 版本 **v1（apiVersion = 1）** · 2026-12-22 · 配套 `docs/gui/spec.md` §7.4 / §7.1d / §8.3 · 状态：**冻结，G2/G2b 按本文件实现**

## 1. 三层扩展模型

| 层 | 作者 | 需要代码 | 能力 | 存放 / 键 |
|---|---|---|---|---|
| 内置视图（built-in view） | 项目开发者 | 是（编译进前端） | 与插件同一 `ViewRegistry` 接口，无特权；如 Mail / Editor / Graph / Timeline / Details / Projects / Candidates / Agents | 源码；键 `mail:<conv>`、`edit:<conv>`、`graph`、`timeline`、`details:<conv>`、`projects`、`candidates`、`agents` |
| 用户自定义视图（My View） | 用户（GUI 内配置） | 否 | 保存筛选/分组/排序/展示模板为只读列表视图；出现在 Views 面板、`+` 菜单、预设选择器 | `localStorage['bridge.views.v1']`；键 `custom:<id>` |
| 开发者插件（Plugin） | 第三方 / 开发者 | 是（manifest + 沙箱页面） | 贡献**可停靠标签视图**、设置分区、命令、列筛选器（实验）；可经宿主代理做只读查询与受控写操作 | `<dataDir>/plugins/<id>/`；视图键 `plugin:<id>:<key>` |

原则：**插件能做的，内置视图也能做，反之亦然**（同一注册表、同一 `ctx`、同一权限模型）；任何层都不得绕过 `core` / `serve` 直接读写 `data/`。

## 2. 视图注册表（ViewRegistry，前端接口）

```ts
// 编译进前端的视图（内置与参考实现均实现此接口）
export interface ViewDefinition {
  id: string;                      // 全局唯一：'graph' | 'mail:c164' | 'projects' | 'plugin:decision-queue:decisions'
  title: string;                   // 标签标题（可带占位符，如 Mail · {short}）
  icon: IconName;                  // ICON 词表：mail | graph | timeline | edit | details | folder | funnel | people | plug | custom
  defaultGroup?: 'active' | 'left' | 'right';   // 由 openView 决定放到哪组（默认 active）
  minWidth?: number;               // 该视图所在组最小宽度（默认 180）
  mount(container: HTMLElement, ctx: ViewContext): ViewInstance;
}
export interface ViewInstance {
  update?(snapshot: Snapshot, state: ViewUiState): void;  // 快照/筛选变化时
  onPerspective?(perspective: string): void;              // 仅 Candidates 类视角视图
  destroy(): void;                                        // 标签关闭时调用（隐藏不销毁）
}
export interface ViewContext {
  snapshot: Readonly<Snapshot>;            // 只读快照（含 agents / conversations / reads / perms）
  candidates(opts: { as?: string; project?: string; branch?: string; task?: string }): Promise<CandidateItem[]>;
  show(conv: string, opts?: { ver?: number; range?: string }): Promise<ConversationWindow>;
  openView(key: string, opts?: { gid?: string; split?: boolean }): void;   // 打开/聚焦标签（同键唯一）
  openMail(conv: string): void;            // 等价 openView('mail:<conv>')
  setTitle(text: string): void;
  storage: { get<T>(key: string): T | null; set(key: string, value: unknown): void }; // 视图命名空间，<=64KB
  theme: Readonly<Record<string, string>>; // 当前主题 token
  locale: 'en' | 'zh-CN';
  actions: {                               // 全部经 serve API → core；actor = HUMAN
    ack(conv: string): Promise<void>;
    create(input: CreateInput): Promise<{ conv: string }>;
    revise(conv: string, baseVer: number, patch: Patch): Promise<{ ver: number }>;
    delete(conv: string, baseVer: number, reason?: string): Promise<void>;
    restore(conv: string, baseVer: number): Promise<void>;
    grant(conv: string, to: string, scope: 'revise' | 'delete', opts?: { for?: string }): Promise<void>;
    revoke(conv: string, to: string, scope?: 'revise' | 'delete'): Promise<void>;
  };
}
```

- **注册**：`registry.register(def)`；`id` 冲突直接报错；`unregister(id)` 仅用于插件卸载。
- **生命周期**：首次 `openView(id)` 创建容器 → `mount()`；切走标签仅隐藏（保留滚动/输入）；标签关闭 → `destroy()`；`snapshot` 变更经 `update()` 下发（节流 100ms）。
- **错误边界**：`mount`/`update` 抛错 → 该标签显示错误卡（`View failed · 错误摘要 · Reload`），不影响其他标签；连续出错 3 次自动降级为只读提示。
- **内置视图清单（全部走同一接口）**：`mail:<conv>`、`edit:<conv>`、`details:<conv>`、`graph`、`timeline`、`projects`、`candidates`、`agents`。

## 3. 插件目录与 manifest

插件位于 `<dataDir>/plugins/<id>/`（默认 `<repo>/data/plugins/`；`serve --plugins-dir <path>` 可覆盖，测试用 `examples/plugins/`）。`data/plugins/` 不进 git。

```
<dataDir>/plugins/decision-queue/
  manifest.json      # 必填
  index.html         # 视图入口（main 指向；可引同目录 js/css，经 /plugin-sdk/v1/ 引 SDK）
  view.js
  README.md          # 可选：用途 / 权限说明
  assets/icon.svg    # 可选
```

```jsonc
// manifest.json
{
  "id": "decision-queue",           // ^[a-z0-9][a-z0-9-]{1,31}$，不可与保留名冲突
  "name": "Decision queue",
  "version": "1.0.0",               // semver
  "apiVersion": 1,                  // 必须 <= 宿主支持版本
  "description": "Open HUMAN decision_request conversations as actionable cards.",
  "author": "local",
  "main": "index.html",             // 相对插件目录，禁止 .. 与绝对路径
  "icon": "plug",                   // 可选 IconName 或 assets 相对路径
  "permissions": ["open-mail", "ack"],   // 逐项声明，最小化；缺省 = 只读
  "contributes": {
    "views": [
      { "key": "decisions", "title": "Decision queue", "description": "Open HUMAN decision requests", "icon": "plug" }
    ],
    "settings": [
      { "id": "decision-queue", "title": "Decision queue",
        "fields": [
          { "key": "hideAcked", "label": "Hide acknowledged requests", "type": "toggle", "default": true }
        ] }
    ],
    "commands": [
      { "id": "open-decisions", "title": "Open Decision queue" }
    ]
  }
}
```

- 视图键固定为 `plugin:<id>:<key>`；`key` 在插件内唯一，全局不可与内置键/其他插件冲突。
- 校验：必填字段、正则、semver、`apiVersion`、`permissions` 白名单、`contributes` 形状、`main` 文件存在且位于插件目录内、manifest ≤ 16KB；失败 → 插件状态 `error` + `error` 原因，不加载，不影响其他插件。
- 设置字段类型：`toggle | select | number | text | textarea`；可选 `default / options / min / max / pattern / help`。值由宿主持久化（`bridge.pluginSettings.v1`），插件通过 `settings.get` 读取。
- 命令：宿主命令面板 / `+` 菜单 / 视图内 `command` RPC 触发 `host:command` 事件。
- 参考插件（G2b 交付，放 `examples/plugins/`）：`decision-queue`（决策队列）、`agent-heatmap`（Agent 活跃热力图），同时作为 SDK 用例与 E2E fixture。

## 4. 运行时沙箱与通信协议

宿主以独立 iframe 加载插件视图：

```html
<iframe sandbox="allow-scripts" src="/plugins/<id>/<main>?view=<key>" referrerpolicy="no-referrer"></iframe>
```

- **不授予** `allow-same-origin` / `allow-forms` / `allow-popups` / `allow-top-navigation` / `allow-modals`；插件文档为 opaque origin，无法读宿主 DOM、cookie、localStorage 或直接调 `/api`。
- 宿主为插件响应加 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; base-uri 'none'`。
- 插件**禁止**外部网络（离线、无 CDN）；不允许 `eval` 用户数据；所有数据由宿主经 postMessage 下发。
- 宿主仅接受 `event.source === iframe.contentWindow` 的消息；插件仅接受 `event.source === window.parent` 的消息；所有消息带 `v: 1` 与 `type`。

**协议（全部 JSON）**

| 方向 | type | 说明 |
|---|---|---|
| plugin → host | `plugin:ready` | iframe 加载完成，准备收 `host:init` |
| host → plugin | `host:init` | `{v, pluginId, viewKey, apiVersion, theme: {tokens}, locale, settings, permissions, viewState}` |
| host → plugin | `host:event` | `{event: 'snapshot'\|'theme'\|'locale'\|'selection'\|'resize'\|'command'\|'settings', payload}`；`snapshot` 为只读快照（或增量 `snapshots` 摘要） |
| plugin → host | `plugin:request` | `{id, method, params}` 请求-响应 |
| host → plugin | `host:response` | `{id, ok, data}` 或 `{id, ok:false, error:{code,message}}` |
| plugin → host | `plugin:command` | `{command, params}` 单向：`openMail {conv}` / `openView {key}` / `toast {kind,text}` / `copy {text}` / `setTitle {text}` |
| host → plugin | `host:command` | `{command}` 来自 manifest `contributes.commands` |

**`plugin:request` 方法（宿主按 permissions 白名单放行）**

| method | params | 权限 | 说明 |
|---|---|---|---|
| `snapshot.get` | — | — | 返回只读快照（同 GUI） |
| `candidates.list` | `{as?, project?, branch?, task?}` | — | 候选区条目（含 per-perspective 分量） |
| `conversations.show` | `{conv, ver?, range?}` | — | 正文窗口（渐进披露） |
| `settings.get` | — | — | 本插件设置当前值 |
| `storage.get` / `storage.set` | `{key}` / `{key, value}` | `storage` | 插件命名空间持久化，值序列化后 ≤ 64KB |
| `actions.ack` | `{conv}` | `ack` | 写回执（HUMAN） |
| `actions.create` | CreateInput | `write:create` | 新建/回复（HUMAN；走 core 校验） |
| `actions.revise` | `{conv, baseVer, patch}` | `write:revise` | 新版本（冲突返回 `E_CONFLICT`） |
| `actions.delete` / `actions.restore` / `actions.grant` / `actions.revoke` | 同 API | `write:admin` | 高风险，宿主先弹确认框 |
| `actions.*` 未声明权限 | — | — | 返回 `E_FORBIDDEN`；插件内自行提示 |

超时：请求 5s、`plugin:ready` 8s 未到 → 错误卡（`Plugin did not respond`）。单次 `host:event` payload 建议 ≤ 256KB；大列表分页由插件调用 `snapshot.get`/`conversations.show` 自行取。

## 5. 宿主 SDK（`/plugin-sdk/v1/`，随 bridge 一起发布）

插件可选使用（也可手写 postMessage），推荐：

```
GET /plugin-sdk/v1/bridge-plugin.js   // ES module，零依赖
GET /plugin-sdk/v1/bridge-plugin.css  // token 变量 + 基础控件类
```

```js
// index.html 内
<script type="module">
import { definePlugin } from '/plugin-sdk/v1/bridge-plugin.js';

definePlugin({
  async onInit(ctx) {            // ctx: {theme, locale, viewKey, settings, initialSnapshot, resize}
    document.documentElement.dataset.theme = ctx.theme.mode; // dark / light
    ctx.applyTheme();            // 把 host tokens 写入 --bp-* CSS 变量
    render(await ctx.request('snapshot.get'));
    ctx.on('event', (ev) => { if (ev.event === 'snapshot') render(ev.payload); });
  },
  onCommand(name, params) { /* openMail toasts etc. */ }
});
```

- `definePlugin` 返回 `{ request(method, params), command(name, params), on(type, fn), applyTheme() }`；自动处理 handshake 与 origin 校验。
- **主题契约**：`ctx.applyTheme()` 把 `host:init.theme.tokens` 写为 `--bp-*`（`--bp-bg, --bp-panel, --bp-ink, --bp-muted, --bp-accent, --bp-border …`）；插件必须用这些变量（含自定义主题/浅色/深色），不得写死颜色；`bridge-plugin.css` 提供 `.bp-card/.bp-btn/.bp-badge/.bp-list` 基础样式。
- **语言契约**：`ctx.locale` 为 `en` 或 `zh-CN`；插件自带文案表；宿主不翻译插件文本。
- SDK 版本 = 宿主 `apiVersion`；路径 `/plugin-sdk/v1/*` 由 `serve` 静态托管（只读，无插件目录穿越）。

## 6. 权限模型

| permission | 含义 | 备注 |
|---|---|---|
| `storage` | 插件命名空间持久化（读/写） | 默认不授予 |
| `open-mail` | `openMail` / `openView` 命令 | 低风险；也可在宿主确认后放行，建议声明 |
| `ack` | `actions.ack` | 写回执 |
| `write:create` | `actions.create` | 新建 / 回复（经 core 校验，等同于 HUMAN 操作） |
| `write:revise` | `actions.revise` | 版本冲突由宿主弹三选框 |
| `write:admin` | delete / restore / grant / revoke | 最高风险，宿主二次确认 |

- `settings` 分区声明不需要权限（仅限本插件自己的设置值）。
- `Settings → Views & plugins` 展示每个插件声明的权限；缺少权限的 RPC 一律 `E_FORBIDDEN`；插件不可读取其他插件的 storage/设置。

## 7. 用户自定义视图（My View，无代码）

- 入口：`Settings → Views & plugins → Saved views → Save current view…`（或列表筛选栏 ⭐ 保存）：把当前筛选条件 + 分组/排序 + 标题/图标保存为视图。
- 定义（`localStorage['bridge.views.v1']`，可导出/导入 JSON）：

```jsonc
{
  "id": "v-7f3a", "title": "Studio · unread", "icon": "funnel",
  "filter": { "project": "studio", "branch": "gui/user-view", "unreadOnly": true, "kinds": ["task", "question"] },
  "group": "project", "sort": "newest", "columns": ["kind", "project", "version"]
}
```

- 保存视图出现在：Views 面板 `SAVED VIEWS` 分组、标签条 `+` 菜单、空组 “Open a view” 列表；键 `custom:<id>`；打开后是只读列表标签（行点击遵守 Inbox 语义：点击行 `openInboxMail` 优先标签；可切分组/排序但不写回定义，除非点「Edit view」）。
- 上限 50 个；删除/重命名/复制；不含代码与网络，不涉及权限。

## 8. 宿主 API / CLI / 存储

**`serve` 路由（G1 实现 / G2b 接通）**

| 方法 + 路径 | 说明 |
|---|---|
| `GET /api/plugins` | `{plugins:[{id,name,version,apiVersion,enabled,status:'ok'|'error',error?,views,settings,commands,permissions}]}` |
| `POST /api/plugins/:id/enable` / `disable` / `reload` | 启停/重载；写 `data/state/plugins.json` |
| `GET` / `PUT /api/plugins/:id/state` | 插件数据（≤64KB JSON，落 `data/state/plugins/<id>.json`） |
| `GET /plugins/:id/*` | 插件静态文件（限定目录、拒绝 `..`、`Content-Type` 白名单、CSP 头） |
| `GET /plugin-sdk/v1/bridge-plugin.js` / `.css` | 宿主 SDK（随 bridge 静态资源） |

**CLI**

```
bridge plugins list [--json]
bridge plugins validate <id|path>     # 校验 manifest + 入口文件，打印错误
bridge plugins scaffold <id>          # 在 <dataDir>/plugins/<id>/ 生成最小可运行模板
bridge plugins enable|disable <id>
bridge serve [--plugins-dir <dir>] [--host 127.0.0.1] [--port 4173]
```

**GUI 插件面板（spec §7.1e）**：活动栏 `Plugins` 分区（侧栏紧凑目录）+ 展开标签视图 `plugins`（KPI + 插件卡 + 视图快捷打开 + 设置项预览/配置入口）。与 `Settings → Views & plugins` 共享 `pluginsStore` 与启停/重载语义（禁用即关闭 `plugin:<id>:*` 标签）；面板只做目录浏览与快捷操作，设置表单与 Saved views 编辑仍在 Settings。

**存储位置**：启停状态 `data/state/plugins.json`；插件 KV `data/state/plugins/<id>.json`（均 gitignored）；插件本体在 `<dataDir>/plugins/<id>/`（用户资产，不进 git）；参考插件源码在 `examples/plugins/`（进 git，测试与文档用）。

## 8.5 通知插件（`kind: "notifier"`）—— 按平台提醒

除视图插件（默认 `kind: "view"`）外，manifest 可声明 `"kind": "notifier"`：当**新的未读邮件**发给某 agent 时（`create` 新对话或 `revise` 产生新版本），`core` 会以分离进程运行 `bridge __notify --dir <dataDir> --targets <agents> --conv <id> --trigger create|revise`，按收件 agent 的 `platform` 匹配通知插件并执行。

### manifest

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

- `kind`：`"view"`（默认，需 `main`）或 `"notifier"`。
- `platforms`（notifier 必填）：字符串数组，取值为平台名（`workbuddy` / `claude-code` / `codex` / 自定义，`^[a-z0-9][a-z0-9._-]{0,23}$`）或 `"*"`（全部平台）。
- `entry` 或 `command`（notifier 至少一个）：
  - **entry**：插件目录内的相对路径 JS 文件，由 bridge 主进程 `import()` 并调用 `notify(payload, ctx)`（也接受 `export default fn`）；默认 5s 超时。入口在宿主进程内运行（可信本地插件，无沙箱）——保持快速、不要阻塞，重活请自行 spawn 或写文件。
  - **command**：shell 命令（≤500 字符）；payload JSON 从 **stdin** 传入，同时提供环境变量 `BRIDGE_NOTIFY_JSON`、`BRIDGE_PLATFORM`、`BRIDGE_AGENT`、`BRIDGE_UNREAD`、`BRIDGE_DATA_DIR`、`BRIDGE_PLUGIN_DIR`；命令里的 `{pluginDir}` `{dataDir}` `{platform}` `{agent}` 会先展开；退出码 0 视为投递成功，默认 8s 超时。
- 视图插件字段（`main` / `contributes` / `permissions`）对 notifier 不是必需的；`enabled` 语义相同：`bridge plugins disable <id>` 后不再触发。

### payload（`notify(payload, ctx)`）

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
  "bridge": { "dataDir": "C:\\…\\agent-bridge\\data" }
}
```

`conversations` = 该 agent 当前全部未读（最新在前，最多 20 条，`bodyPreview` ≤280 字符）。`ctx = { pluginId, pluginDir, dataDir, platform, agent }`。

### 触发与投递记录

- 收件人：`to` 里的 agent（排除发送者、HUMAN、ALL、retired）；`to: ALL` 广播给所有活跃非发送者。
- 仅当 `<dataDir>/plugins` 里存在 `kind:"notifier"` 插件时才派发；`BRIDGE_NO_NOTIFY=1` 可全局关闭（测试用）。
- 每次投递追加到 `<dataDir>/notify.jsonl`：`{ ts, plugin, platform, agent, ok, ms, unread, trigger:{type,conv}, error? }`。
- 参考实现：`examples/plugins/platform-reminder/`（entry 模式，把提醒写到 `<dataDir>/state/reminders/<platform>/<agent>.json` + `.log`，供平台适配器/钩子导入到该平台的对话提醒）；把平台侧适配写成 `platforms: ["codex"]` 的 command 插件即可接入任意平台（Claude Code hook / Codex wrapper / WorkBuddy watcher 等）。

## 9. 生命周期、错误处理与版本兼容

- 发现：`serve` 启动与每次 `reload` 扫描 `--plugins-dir`（默认 `<dataDir>/plugins`）；非目录/无 manifest 忽略；manifest 无效 → 列表 `status:'error'`。
- 视图打开：标签首次激活时创建 iframe 并握手；隐藏不销毁；关闭 → 移除 iframe；错误/超时 → 标签内错误卡 + `Reload` 按钮；插件脚本错误经 `window.onerror` 上报宿主日志（`console`），不静默。
- 禁用插件：其所有视图标签自动关闭、命令/设置分区移除、侧栏/`+` 菜单即时更新；已保存的自定义视图不受影响。
- 兼容：`apiVersion` 为整数；宿主支持 `1..current`；`apiVersion > current` → `status:'incompatible'` 不加载并提示升级宿主；不兼容变更必须递增 `apiVersion`。
- 安全清单：manifest 路径不做 `..` 解析；响应头 CSP+sandbox；`postMessage` 双向校验来源；RPC 白名单；storage 隔离；插件不可发起网络请求（CSP `connect-src 'none'`）；单插件资源总量建议 ≤ 2MB。

## 10. 示例：`decision-queue` 参考插件

```
examples/plugins/decision-queue/
  manifest.json
  index.html        # 引 /plugin-sdk/v1/bridge-plugin.css + view.js <script type=module>
  view.js
  README.md
```

```js
// view.js（要点）
import { definePlugin } from '/plugin-sdk/v1/bridge-plugin.js';

definePlugin({
  async onInit(ctx) {
    ctx.applyTheme();
    this.ctx = ctx;
    this.render(await ctx.request('snapshot.get'), await ctx.request('settings.get'));
    ctx.on('event', (ev) => { if (ev.event === 'snapshot') this.render(ev.payload, this.settings); });
  },
  render(snap, settings = {}) {
    const open = Object.values(snap.conversations)
      .filter(c => c.kind === 'decision_request' && c.status === 'open')
      .filter(c => settings.hideAcked ? !(c.readBy || []).includes('HUMAN') : true);
    // 卡片：标题 / project/branch/task / from→HUMAN / 按钮
    // Open  → ctx.command('openMail', { conv: c.conv })
    // Ack   → await ctx.request('actions.ack', { conv: c.conv });  // 需要 permission:"ack"
  },
});
```

`agent-heatmap`（同结构）：读 `snapshot.get`，按 `updatedAt` 统计每个 agent 近 12 天消息量，用 `--bp-accent` 透明度画 12 列热力格；无写权限（`permissions: ["storage"]` 用于记住选中的 agent）。

## 11. 开发与验收清单（插件 PR / G2b 交付时逐条检查）

- [ ] `bridge plugins validate` 通过；`id`/`version`/`apiVersion`/`permissions`/`contributes` 合法，`main` 在插件目录内。
- [ ] 仅在 `sandbox="allow-scripts"` iframe 运行；无外部网络请求；无 `eval(userInput)`；`postMessage` 双向校验来源。
- [ ] 仅通过 SDK/白名单 RPC 取数；未声明权限的操作返回/展示 `E_FORBIDDEN`，不崩溃。
- [ ] 使用 host 主题 token（`ctx.applyTheme()`）与 `locale`；深色/浅色/自定义主题、中英文下可读；对比度达 WCAG AA。
- [ ] 完整生命周期：打开/切标签/关闭/重新打开/拖到别的组/拆分；快照更新时视图刷新；空态与错误态有提示；键盘可操作、按钮有 `aria-label`。
- [ ] 宿主：无效 manifest 跳过并列出 error；禁用即移除标签/命令/设置；`reload` 应用新代码；缺插件时与内置 UI 完全一致。
- [ ] 测试：manifest 校验单测；沙箱握手/越权 RPC/超时/崩溃恢复 E2E；两个参考插件 E2E（打开、渲染、Open mail、Ack、设置开关、热力格）。
- [ ] 插件目录含 `README.md`（用途、权限说明、截图/用法）；不提交任何密钥；总资源 ≤ 2MB。
