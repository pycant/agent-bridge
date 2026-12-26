import { registerView, resolveView } from '../../core/registry';
import { WorkbuddyTriggerView } from './WorkbuddyTriggerView';
import './trigger.css';

/** Register the WorkBuddy auto-trigger status board view (idempotent). */
export function registerTriggerViews(): void {
  if (resolveView('workbuddy-trigger')) return;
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

export { WorkbuddyTriggerView };
