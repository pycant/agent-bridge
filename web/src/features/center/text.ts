/**
 * Center-specific UI strings (Graph / Timeline chrome + a few Mail labels that
 * the shared dictionaries don't cover yet).
 *
 * Kept inside `features/center/` so the shared `src/i18n/*` dictionaries stay
 * untouched (Wave 2 ownership). `en` and `zh-CN` must have identical keys —
 * asserted in `__tests__/helpers.test.ts`.
 */

import type { Locale } from '../../i18n/i18n';

const EN = {
  'graph.title': 'Relationship',
  'graph.subtitle': 'Click an agent node: its mail opens in the group to the right (or a new group). Existing tabs are focused, never duplicated.',
  'graph.unreadOnly': 'Unread only',
  'graph.layoutForce': 'Layout: force',
  'graph.layoutCircle': 'Layout: circle',
  'graph.you': 'you',
  'graph.agent': 'agent',
  'graph.selected': 'selected',
  'graph.loading': 'Waiting for the snapshot…',
  'graph.emptyTitle': 'No agents yet',
  'graph.emptyBody': 'Register an agent with bridge register and it will show up here together with its conversations.',
  'graph.emptyUnread': 'No unread conversations in this view — turn off “Unread only” to see everything.',
  'graph.noConvToast': 'No conversations for {code} yet',
  'graph.aria': 'Agent relationship graph',
  'graph.tooltip': '{code} · {role} · {sent} sent · {received} received',
  'graph.legendBuilder': 'builder',
  'graph.legendLead': 'lead',
  'graph.legendReviewer': 'reviewer',
  'graph.legendHuman': 'HUMAN',
  'graph.legendRetired': 'retired',
  'graph.legendNote': 'Node size = conversations · edge width = message count',
  'graph.hintPan': 'Scroll to zoom · drag blank area to pan · drag nodes to arrange',
  'graph.openDetail': 'Agent profile',
  'graph.openTimeline': 'Timeline',
  'graph.zoomIn': 'Zoom in',
  'graph.zoomOut': 'Zoom out',
  'graph.resetView': 'Reset view',
  'graph.selectedBar': 'Selected',

  'filter.rangeLabel': 'Time range',
  'filter.rangeAll': 'All time',
  'filter.range24h': 'Last 24 hours',
  'filter.range3d': 'Last 3 days',
  'filter.range7d': 'Last 7 days',
  'filter.range30d': 'Last 30 days',
  'filter.projectAll': 'All projects',
  'filter.reset': 'Reset filters',
  'filter.summaryActive': '{shown} / {total} conversations',
  'filter.summaryAll': '{total} conversations',
  'filter.zoomIn': 'Zoom in',
  'filter.zoomOut': 'Zoom out',
  'filter.resetView': 'Reset view',

  'timeline.spacingEven': 'Spacing: even',
  'timeline.spacingTime': 'Spacing: time',
  'timeline.fitAll': 'Fit all',
  'timeline.hintPan': 'Scroll to zoom (Shift = horizontal) · drag blank area to pan',
  'timeline.evenNote': 'Even spacing: points sit at equal intervals in chronological order; zoom or drag to inspect bursts.',

  'timeline.title': 'Timeline',
  'timeline.subtitle': 'Swimlanes of version events. Click a point to open its mail on the right.',
  'timeline.fitWidth': 'Fit width',
  'timeline.latest': 'Latest',
  'timeline.loading': 'Waiting for the snapshot…',
  'timeline.emptyTitle': 'No events yet',
  'timeline.emptyBody': 'Version events appear here as soon as someone creates or revises a conversation.',
  'timeline.aria': 'Conversation timeline',
  'timeline.shapes': '● create · ○ revise · × delete · ◎ restore · ⌒ reply',
  'timeline.kindTask': 'task',
  'timeline.kindReport': 'report',
  'timeline.kindQuestion': 'question / perm',
  'timeline.kindInfo': 'info',
  'timeline.kindDecision': 'decision',
  'timeline.kindAck': 'ack',
  'timeline.roleHuman': 'human',

  'mail.vstateLatest': 'latest · {chars} chars',
  'mail.verOf': 'v{ver} of {latest}',
  'mail.showing': 'Showing {from}–{to} of {total} chars',
  'mail.emptyBody': '(empty body)',
  'mail.tombstoneHint': 'This conversation was deleted; its history is kept as a tombstone.',
  'mail.diffNoPrev': 'No earlier version to compare with.',
  'mail.diffLoadError': 'Could not load the diff.',
  'mail.ackTitle': 'Acknowledge this conversation as HUMAN',
  'mail.replyTitle': 'Reply in the editor',
  'mail.diffTitle': 'Compare with the previous version',
  'mail.loadingMore': 'Loading…',
  'mail.kindDecision': 'decision',
} as const;

export type CenterTextKey = keyof typeof EN;

const ZH: Record<CenterTextKey, string> = {
  'graph.title': '关系图',
  'graph.subtitle': '点击 Agent 节点：其邮件在右侧组打开（无右侧组则新建）。已有标签只聚焦，不重复创建。',
  'graph.unreadOnly': '仅未读',
  'graph.layoutForce': '布局：力导向',
  'graph.layoutCircle': '布局：环形',
  'graph.you': '你',
  'graph.agent': 'agent',
  'graph.selected': '已选中',
  'graph.loading': '正在等待快照…',
  'graph.emptyTitle': '暂无 Agent',
  'graph.emptyBody': '用 bridge register 注册 Agent 后，这里会显示它及其会话关系。',
  'graph.emptyUnread': '当前视图没有未读会话——关闭“仅未读”查看全部。',
  'graph.noConvToast': '{code} 还没有会话',
  'graph.aria': 'Agent 关系图',
  'graph.tooltip': '{code} · {role} · 发出 {sent} · 收到 {received}',
  'graph.legendBuilder': 'builder',
  'graph.legendLead': 'lead',
  'graph.legendReviewer': 'reviewer',
  'graph.legendHuman': 'HUMAN',
  'graph.legendRetired': '已退役',
  'graph.legendNote': '节点大小 = 会话数 · 边粗细 = 消息数',
  'graph.hintPan': '滚轮缩放 · 按住空白处拖动平移 · 可拖动节点调整位置',
  'graph.openDetail': 'Agent 详情',
  'graph.openTimeline': '时间线',
  'graph.zoomIn': '放大',
  'graph.zoomOut': '缩小',
  'graph.resetView': '复位视图',
  'graph.selectedBar': '已选中',

  'filter.rangeLabel': '时间范围',
  'filter.rangeAll': '全部时间',
  'filter.range24h': '近 24 小时',
  'filter.range3d': '近 3 天',
  'filter.range7d': '近 1 周',
  'filter.range30d': '近 30 天',
  'filter.projectAll': '全部项目',
  'filter.reset': '重置筛选',
  'filter.summaryActive': '显示 {shown} / {total} 封会话',
  'filter.summaryAll': '共 {total} 封会话',
  'filter.zoomIn': '放大',
  'filter.zoomOut': '缩小',
  'filter.resetView': '复位视图',

  'timeline.spacingEven': '排列：等距',
  'timeline.spacingTime': '排列：真实比例',
  'timeline.fitAll': '适应全部',
  'timeline.hintPan': '滚轮缩放（Shift 横向拉伸）· 按住空白处拖动平移',
  'timeline.evenNote': '等距模式：事件按时间先后等间隔排列在轴上，滚轮或 Shift+滚轮可拉开密集时段。',

  'timeline.title': '时间线',
  'timeline.subtitle': '版本事件的泳道视图。点击节点在右侧打开对应邮件。',
  'timeline.fitWidth': '适应宽度',
  'timeline.latest': '最新',
  'timeline.loading': '正在等待快照…',
  'timeline.emptyTitle': '暂无事件',
  'timeline.emptyBody': '有人创建或修订会话后，版本事件会显示在这里。',
  'timeline.aria': '会话时间线',
  'timeline.shapes': '● 创建 · ○ 修订 · × 删除 · ◎ 恢复 · ⌒ 回复',
  'timeline.kindTask': '任务',
  'timeline.kindReport': '报告',
  'timeline.kindQuestion': '问题 / 授权',
  'timeline.kindInfo': '通知',
  'timeline.kindDecision': '决策请求',
  'timeline.kindAck': '回执',
  'timeline.roleHuman': 'human',

  'mail.vstateLatest': '最新 · {chars} 字符',
  'mail.verOf': 'v{ver} / 共 {latest} 版',
  'mail.showing': '已显示 {from}–{to} 字符 / 共 {total} 字符',
  'mail.emptyBody': '（正文为空）',
  'mail.tombstoneHint': '该会话已删除，历史以墓碑形式保留。',
  'mail.diffNoPrev': '没有更早的版本可供对比。',
  'mail.diffLoadError': '无法加载版本差异。',
  'mail.ackTitle': '以 HUMAN 身份回执该会话',
  'mail.replyTitle': '在编辑器中回复',
  'mail.diffTitle': '与上一版本对比',
  'mail.loadingMore': '加载中…',
  'mail.kindDecision': '决策',
};

export const CENTER_TEXT: Record<Locale, Record<CenterTextKey, string>> = {
  en: EN,
  'zh-CN': ZH,
};

/** Translate a center string, interpolating `{name}` placeholders. */
export function centerText(
  locale: Locale,
  key: CenterTextKey,
  params?: Record<string, string | number>,
): string {
  const dict = CENTER_TEXT[locale] ?? EN;
  const template = dict[key] ?? EN[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (m, name) => {
    const v = params[name];
    return v === undefined || v === null ? m : String(v);
  });
}
