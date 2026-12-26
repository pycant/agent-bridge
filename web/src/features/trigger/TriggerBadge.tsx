/**
 * TriggerBadge — compact per-mail badge showing the auto-trigger state.
 *
 * Visual hierarchy (user rule: failures / non-success stand out, normal stays calm):
 * - `failed`                → danger (opaque red-tinted surface, bold border/text)
 * - `skipped`               → warn strong (opaque amber surface, clear reason)
 * - `cancelled-self-read`   → warn calm (amber border/text on panel mix: taken over)
 * - `pending/running/sent`  → accent/blue info (queued / processing)
 * - `done`                  → quiet muted green text (no loud background)
 */

import type { MouseEvent } from 'react';
import { actions } from '../../core/appStore';
import { pickTriggerItemForConv, shouldShowTriggerBadge, useTriggerSnapshot } from './triggerStore';
import type { TriggerItemRow } from './WorkbuddyTriggerView';
import './trigger.css';

function skipReasonText(reason: string | null): string {
  switch (reason) {
    case 'kind-filter': return '邮件类型不在自动触发白名单';
    case 'from-filter': return '发件人不在自动触发白名单';
    case 'conv-deleted': return '原邮件已删除';
    default: return reason || '不符合触发条件';
  }
}

function badgeSpec(it: TriggerItemRow): { label: string; cls: string; tip: string } {
  const baseTip = `自动触发：${it.statusLabel}（处理身份 ${it.agent}）`;
  switch (it.status) {
    case 'failed':
      return { label: '自动触发失败', cls: 'wt-b wt-b-danger', tip: `${baseTip}\n失败原因：${it.lastError || '未知'}\n点击查看详情` };
    case 'skipped':
      return { label: `已跳过·${it.skipReason === 'kind-filter' || it.skipReason === 'from-filter' ? '规则未放行' : '未触发'}`, cls: 'wt-b wt-b-warn', tip: `${baseTip}\n跳过原因：${skipReasonText(it.skipReason)}（点看详情）` };
    case 'cancelled-self-read':
      return { label: '已撤单·人工接管', cls: 'wt-b wt-b-warn-line', tip: `${baseTip}\n该邮件已被桌面会话读取，Runner 撤单并标记已读，不再自动推送（点看详情）` };
    case 'pending':
      if (it.headless === false) {
        return { label: '待处理·无头已关', cls: 'wt-b wt-b-muted', tip: `无头模式已关闭：不会自动拉起会话。请在该会话发话由 Hook 提醒，或手动处理后 ack。` };
      }
      return { label: '自动触发排队中', cls: 'wt-b wt-b-info', tip: `${baseTip}\n点击查看详情` };
    case 'running':
    case 'drafted':
    case 'sent':
      return { label: it.status === 'sent' ? '回信确认中' : '自动触发处理中', cls: 'wt-b wt-b-info', tip: `${baseTip}\n点击查看详情` };
    case 'done':
      return { label: it.note === 'acked-externally' ? '已由外部确认' : '已自动回信', cls: 'wt-b wt-b-ok-quiet', tip: `${baseTip}\n点击查看详情` };
    default:
      return { label: it.statusLabel || it.status, cls: 'wt-b wt-b-muted', tip: `${baseTip}（点看详情）` };
  }
}

export function TriggerBadge({ conv, latestVer, readBy }: { conv: string; latestVer?: number; readBy?: string[] }) {
  const snap = useTriggerSnapshot();
  const raw = pickTriggerItemForConv(snap?.items, conv, latestVer);
  const it = shouldShowTriggerBadge(raw, latestVer, readBy) ? raw : null;
  if (!it) return null;
  const spec = badgeSpec(it);
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    actions.openView('workbuddy-trigger');
  };
  return (
    <span
      role="button"
      tabIndex={-1}
      className={spec.cls}
      data-testid={`trigger-badge-${it.status}`}
      data-conv={conv}
      title={spec.tip}
      onClick={onClick}
    >
      {spec.label}
    </span>
  );
}

export default TriggerBadge;
