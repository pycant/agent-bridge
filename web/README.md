# web/ — agent-bridge GUI 前端

Vite + React 18 + TypeScript 的本地用户视图，构建产物 `web/dist` 由 `bridge serve` 托管（仅 127.0.0.1）。

## 运行

```bash
cd web && npm install        # 已含 package-lock.json
npm run build                                 # 产出 web/dist
cd agent-bridge && node bin/bridge.mjs serve --port 4173 --plugins-dir examples/plugins
# 浏览器打开 http://127.0.0.1:4173/
# 开发模式（热更新，代理 /api /plugins /plugin-sdk 到 4173）：
cd web && npm run dev        # http://127.0.0.1:5173
# 纯前端 mock（不启后端）：在页面 URL 加 ?mock=1
```

## 测试

```bash
cd web && npm test     # Vitest：19 文件 / 485 用例（fileParallelism:false，规避本机 tmp EPERM）
npm run typecheck
cd agent-bridge && npm test         # 后端：41 用例（含 serve 14 条 + 既有 27 条）
```

## 目录

- `src/api/` — `types.ts`（快照/表单/插件/事件类型）、`client.ts`（全部 `/api` 封装 + 自动 mock 回落）、`mock.ts`/`mockFixture.ts`（真实数据 fixture + 可写 mock）
- `src/core/` — `appStore.ts`（通用编辑组：标签栈/拖拽 reducer/空组回收/预设/尺寸权重/布局持久化 + actions）、`registry.ts`（ViewRegistry）、`theme.ts`、`candidates.ts`（表达式求值/排名/预览样本/mock 分量）、`fieldSchema.ts`、`savedViews.ts`
- `src/settings/` — 设置/候选策略/视角 store（localStorage：`bridge.settings.v1` / `bridge.candidate.v1` / `bridge.perspective.v1`）
- `src/i18n/` — en（默认）/zh-CN，按主机语言匹配
- `src/workbench/` — TopBar / ActivityBar / SidebarShell（拖宽 220–480，<200 收起）/ EditorGroups（拖拽排序/合并/左右拆分/拖出新建/分隔条调宽/空组引导）/ ViewMenu / ThemePopover / StatusBar
- `src/settings/ui/` — 设置窗口 6 分区（外观排版/语言/候选排序/视图与插件/工作区/关于）
- `src/plugins/` — 插件 iframe 沙箱宿主（postMessage 协议、权限表、超时/错误卡）+ `plugin:` / `custom:` 视图注册
- `src/features/sidebar/` — Inbox / Projects / Candidates / Agents / Plugins / Views 六面板（筛选/分组/排序/多选/批量/视角/插件目录）— `PluginsPanel` 见 `PluginsPanel.tsx` + `plugins-panel.css`
- `src/features/sidebar-views/` — Projects / Candidates / Agents / **Plugins** 展开标签视图（`PluginsView`：KPI + 插件卡 + 视图快捷打开 + 设置/权限概览）
- `src/features/center/` — Mail（渐进披露/版本/Diff/Ack/Reply）/ Graph（关系图）/ Timeline（泳道）
- `src/features/detail/` — Edit（FIELD_SCHEMA 表单/校验/冲突三选/草稿/perm）/ Details（元信息/ACL/版本/操作）
- `src/views/index.ts` — 汇总各模块 `register*Views()`
- `CONTRACTS.md` — 冻结的模块导出/契约文档

## 说明

- 插件开发规范见 `../docs/gui/plugin-spec.md`；参考插件在 `../examples/plugins/`（decision-queue / agent-heatmap）。
- 全部写操作经 `serve` API → `core`（actor=HUMAN），前端不直接读写 `data/`。
- Mock 模式仅用于演示/测试，会以内存状态模拟写操作。
