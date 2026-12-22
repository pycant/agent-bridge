# web/ 冻结契约（Wave 1 → Wave 2 接口）

> 来源：`web-foundation` 已完成的地基（`npm run typecheck` / `npm run build` 通过；`npm test` = 6 files / 197 tests 通过）。
> 所有 Wave 2 功能模块必须只使用下列导出，不要改 `src/core/**`、`src/api/**`、`src/settings/**`、`src/i18n/**`、`src/styles/**`（除非在自身目录内补充样式文件）。需要地基缺口时先在报告里列出，由 lead 统一补。

## 目录与所有权（Wave 2）
| 目录 | Owner | 内容 |
|---|---|---|
| `src/app/App.tsx`、`src/workbench/**`、`src/settings/ui/**`、`src/plugins/**` | workbench | App 壳、TopBar、ActivityBar、SidebarShell、EditorGroups（标签/拖拽/拆分/调宽/空组/预设/priority）、SettingsModal（6 分区）、PluginHost + 插件 SDK 接入 |
| `src/features/sidebar/**`、`src/features/sidebar-views/**` | sidebar | 侧栏五面板 + Projects/Candidates/Agents 展开标签视图 + 视角切换 |
| `src/features/center/**` | center | Mail / Graph / Timeline |
| `src/features/detail/**` | detail | Edit / Details + 表单校验 + 冲突三选 + perm |
| `src/views/index.ts` | lead（集成时） | 汇总调用各 `registerXxxViews()` |

## State：`src/core/appStore.ts`
```ts
useAppStore(): AppState             // { snapshot, ui{loading,error,toast}, groups[{id,size,tabs,active}], activeGid, presetName, sidebar{visible,section,width}, priorityTabs, refreshState, ... }
getAppState(); subscribeAppState(fn)
actions: {
  init(), refreshSnapshot(), openView(key, opts?: {gid?,split?}), activateTab(gid,key), closeTab(gid,key),
  openMailBeside(fromKey, conv), openInboxMail(conv), clearPriority(key),
  toggleSidebar(section?), setSidebarVisible(bool), setSection(section), setSidebarWidth(px), setActiveGid(gid),
  applyPreset(name), resetLayout(), setPerspective(p), setToast(text, kind?), clearToast(),
  startPolling(ms?), stopPolling(), isInitialized(), lastGeneratedAt()
}
helpers: shortConv(conv), mailKey(conv), editKey(conv), editNewKey(), detailsKey(conv), convFromKey(key),
         describeTab(key, snapshot?): {title, icon, priority?}, isPriorityTab(key),
         serializeLayout(state), loadLayout(), PRESETS, LAYOUT_STORAGE_KEY
pure reducers (tests only): reorderTabInGroup, moveTabToGroup, detachTabToNewGroup, splitTab, closeTab,
         normalizeGroups, resizeAdjacentGroups, equalizeGroups, openViewReducer, openInboxMailReducer,
         openMailBesideReducer, activateTabReducer, applyPreset
```
- 侧栏 component 由 workbench 渲染，按 `state.sidebar.section` 从注册表/固定映射取各 section 组件（sidebar 模块导出 `SidebarPanels` 组件或分组件，见下）。
- 点击 Graph/Timeline 节点 → `actions.openMailBeside('graph'|'timeline', conv)`；点击 Inbox 卡片 → `actions.openInboxMail(conv)`；`actions.openView('projects')` 等开标签。

## View registry：`src/core/registry.ts`
```ts
registerView(key, { key, title, icon, render: React.ComponentType<{viewKey:string}>, description?, kind? })
registerViewPattern(prefix, (key) => ViewEntry | null)     // e.g. 'mail:' 'edit:' 'details:' 'plugin:' 'custom:'
resolveView(key): ViewEntry | null
listRegisteredViews(); useViewRegistryVersion()
BUILTIN_MENU_VIEWS: [{key:'mail'|'edit'|'details'|'graph'|'timeline'|'projects'|'candidates'|'agents', title,titleKey,descKey,icon,group,needsConv}]
menuViewKey(base, conv?)
```
- 视图组件从 `useAppStore()`、`api`（或 ctx 等）自行取数据；Props 只有 `{viewKey}`。
- 每模块导出 `registerXxxViews()`（幂等，内部 try/catch 已注册同名跳过）：
  - sidebar-views: `registerSidebarViews()` → `projects`、`candidates`、`agents`；
  - center: `registerCenterViews()` → pattern `'mail:'`、`graph`、`timeline`；
  - detail: `registerDetailViews()` → patterns `'edit:'`（含 `edit:new`）、`'details:'`；
  - workbench: `registerPluginViews()` → pattern `'plugin:'`（iframe host）；`custom:` 视图（Saved View 列表）也由 workbench 注册。

## API：`src/api/client.ts` + `src/api/errors.ts`
```ts
api.health(), snapshot(), candidates({as?,project?,branch?,task?}), show(conv,{ver?,range?,full?,next?}),
  diff(conv,a,b), create(input), revise(conv, body), remove(conv, baseVer, reason?), restore(conv, baseVer),
  grant(conv,{to,scope,for?,note?}), revoke(conv,{to,scope?}), ack(conv,{ver?}), ackAll(),
  requestPerm(conv,{scope?,note?}), search(query), spec(full?), plugins(), pluginAction(id,'enable'|'disable'|'reload'),
  pluginState(id), savePluginState(id, state)
BridgeApiError {code,status,hint?,details?,spec?,specFailCount?}  // isBridgeApiError(e), errorMessage(e)
isMockMode(), setMockMode(bool)
```
- 默认 `/api`；`?mock=1` 或 health 失败自动落到内嵌 mock（有真实数据快照 + 候选/视角 mock，支持 create/revise/ack/delete 等内存写）。
- 错误码映射：`E_VALIDATION.details[].field`、`E_CONFLICT.details {currentVer,currentActor,currentTs}`、`E_FORBIDDEN{owner}`。

## 类型：`src/api/types.ts`
`IconName`, `Agent`, `Conversation{conv,owner,project,branch,task,subject,from,to[],toDesc,replyTo,kind,priority,status,latestVer,createdAt,updatedAt,readBy[],acl{revise[],delete[]},versions[]}`, `Snapshot{agents,conversations,reads,perms,...}`, `ConversationWindow{text?,...}`, `DiffResult`, `CreateInput`, `ReviseInput`, `WriteEvent`, `CandidateQuery/CandidateResponse/CandidateItem`, `PluginInfo`, `FieldSchemaField` 等。

## Settings / 视角 / 候选：`src/settings/settingsStore.ts`、`src/core/candidates.ts`
```ts
useSettings(): Settings        // appearance{...}, language{...}, candidates{defaults, profiles, activePerspective}, workspace{...}
updateSettings(patch), resetSettings(section?), applyAppearance()
getActivePerspective(), setPerspective(p), getCandidateProfile(p?), setCandidateProfile(patch, p?), resetCandidateProfile(p?), clearCandidateProfile(p)
// candidates.ts
compileExpression(expr), validateExpression(expr)->{ok,error?}, evaluateScore(expr|compiled, comps), evaluateScoreSafe,
DEFAULT_PROFILE {expr,floor,topN,halfLifeH}, DEFAULT_PROFILE_EXPR, getProfileSettings(settings,perspective?),
rankCandidates(items, profile) -> [{ item, score, status:'listed'|'cut'|'below floor' }],
PREVIEW_SAMPLES, previewSamples(profile) -> {rows:[...], listed, ...}, formatScore, formatWeightExpression, extractWeights,
PROFILE_LIMITS, normalizeWeights, bigramDice, MOCK_PERSPECTIVE_CONTEXTS
```
- 候选视图（侧栏面板 + 展开视图）流程：`const resp = await api.candidates({ as: perspective })` 取 items（含 scores/score/ageHours）；本地用 `getProfileSettings(settings, perspective)` + `rankCandidates` 重算（支持 per-perspective 自定义表达式/floor/topN）；默认视角 HUMAN；切换视角调用 `setPerspective(next)`（settingsStore 会广播）。
- 预览样本（Settings）：`previewSamples(profile)`。

## 主题：`src/core/theme.ts`
```ts
useThemeState(): ThemeState   // {activeId, def, customThemes, ...}
BUILTIN_THEMES, PRESET_THEME_IDS, getBuiltinTheme, loadThemeState, applyThemeState, applyThemeDraft/previewThemeDraft,
setActiveTheme(key), applyCustomTheme(theme), deleteCustomTheme(id), cyclePresetTheme(),
buildCustomTheme(draft), resolveThemeDraft, cleanThemeName, THEME_NAME_MAX,
hexToHsl, hslToHex, setHue, contrastRatio, relativeLuminance, bestInkFor, mixHex, rgbaFromHex, isValidHex, parseHex, tokensToVars,
TOKEN_VAR, TOKEN_KEYS, CSS_TOKEN_VARS, BUILTIN_TOKENS, customThemeToDef
```
- 主题编辑器 UI（workbench/settings）：用 `THEME_NAME_MAX`、`ThemeDraft`、`resolveThemeDraft`、`previewThemeDraft`（实时预览）、`buildCustomTheme` + `applyCustomTheme`、`deleteCustomTheme`、`setActiveTheme`。

## i18n：`src/i18n/i18n.ts`
```ts
useLocale(): {locale, t, setLocale, ...}; t(key, params?), hasKey, getLocale, setLocale
fieldLabel(key, locale?), fieldHint(key, locale?), localizedFieldSchema(locale?)
formatTime, formatDateTime, formatRelative, intlLocaleOf
```
- 词典 key 见 `en.ts` / `zh-CN.ts`（含大量 `sidebar.*`, `settings.*`, `candidates.*`, `agents.*`, `projects.*`, `plugin.*`, `conflict.*` 等；缺失 key 时 `t` 回退 key 字符串，可用 `hasKey` 检查）。新增 key 请同时加 `en.ts` 与 `zh-CN.ts`（属于 i18n 目录，Wave 2 允许追加 key，不得改结构）。

## Saved views：`src/core/savedViews.ts`
`useSavedViews()`, listViews, getView, createView, updateView, removeView, exportViewsJson, importViewsJson, clearViews, customViewKey(id), parseCustomViewKey(key), DEFAULT_SAVED_VIEW_ICON, MAX_SAVED_VIEWS`。

## 字段表单：`src/core/fieldSchema.ts`
`FIELD_SCHEMA`（zh label/hint 兼容）、`getField`, `getFieldLimits`, `cpLen`, `validateConversationDraft(draft, {partial?}) -> ValidationDetail[]`, `KINDS`, `PRIORITIES`, `DraftLike`。

## 样式
- `src/styles/tokens.css`（主题变量）+ `src/styles/base.css`（mockup 基础类：`.btn/.ghost/.primary/.badge/.kdot/.mono/.tiny/.kicker/.icon-btn/.field/.chip/.pill-count` 等）。每个 feature 在自身目录写 `*.css` 并通过模块顶层 `import './x.css'` 引入；类名沿用 mockup（如 `.vtab/.editor-group/.group-body/.empty-group/.row/.meta/.cand-card/.scope-row/.conv-table/.comp-row/.formula/.agv-row/.peer-row` 等）以便视觉一致。
- 图标：registry `IconName`（`mail|graph|timeline|edit|details|folder|funnel|people|plug|custom`）；SVG 图标自己内联（可参考 mockup）。
