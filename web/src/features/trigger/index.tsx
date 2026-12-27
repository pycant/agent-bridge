import { registerView, resolveView } from '../../core/registry';
import { WorkbuddyTriggerView } from './WorkbuddyTriggerView';
import { TriggerLiveView } from './TriggerLiveView';
import { LIVE_VIEW_KEY } from './liveViewSettings';
import './trigger.css';

/** Register the WorkBuddy auto-trigger status board and live-run views (idempotent). */
export function registerTriggerViews(): void {
  if (!resolveView('workbuddy-trigger')) {
    try {
      registerView('workbuddy-trigger', {
        key: 'workbuddy-trigger',
        title: '自动触发状态',
        icon: 'plug',
        render: WorkbuddyTriggerView,
        description: '查看后台 WorkBuddy 会话是否被激活、每封邮件的回信与已读状态',
        kind: 'builtin',
      });
    } catch {
      /* already registered */
    }
  }
  if (!resolveView(LIVE_VIEW_KEY)) {
    try {
      registerView(LIVE_VIEW_KEY, {
        key: LIVE_VIEW_KEY,
        title: '运行实况',
        icon: 'timeline',
        render: TriggerLiveView,
        description: '按角色分开展示自动触发的实时执行流与详情',
        kind: 'builtin',
      });
    } catch {
      /* already registered */
    }
  }
}

export { WorkbuddyTriggerView, TriggerLiveView };
