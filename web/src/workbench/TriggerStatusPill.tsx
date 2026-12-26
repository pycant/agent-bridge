import { useEffect, useState } from 'react';
import { actions } from '../core/appStore';
import { fetchTriggerStatus, phaseColor, type TriggerStatusResponse } from '../features/trigger/WorkbuddyTriggerView';

/**
 * Compact bottom-status-bar indicator for the workbuddy-trigger Runner.
 * Hidden entirely when no trigger routes are configured (zero noise for other users).
 */
export function TriggerStatusPill() {
  const [data, setData] = useState<TriggerStatusResponse | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await fetchTriggerStatus();
        if (alive) setData(d);
      } catch { /* keep last good */ }
    };
    void load();
    const t = setInterval(() => { void load(); }, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (!data || data.routes.length === 0) return null;

  let color = 'var(--ok)';
  let label = '触发: 空闲';
  const runningRoutes = data.routes.filter((r) => r.phase === 'running').length;
  const busyRoutes = data.routes.filter((r) => r.phase === 'human-busy').length;
  const hookOnlyRoutes = data.routes.filter((r) => r.phase === 'hook-only').length;
  const counts = data.counts || {};

  if (!data.runner.online) {
    color = 'var(--muted)';
    label = '触发: Runner离线';
  } else if (runningRoutes > 0 || (counts.running || 0) > 0) {
    color = 'var(--blue)';
    label = `触发: 已激活运行中(${runningRoutes || counts.running || 1})`;
  } else if ((counts.failed || 0) > 0) {
    color = 'var(--danger)';
    label = `触发: 失败(${counts.failed})`;
  } else if (hookOnlyRoutes > 0 && hookOnlyRoutes >= data.routes.filter((r) => r.enabled !== false).length) {
    color = (counts.pending || 0) > 0 ? 'var(--warn)' : 'var(--muted)';
    label = (counts.pending || 0) > 0 ? `触发: 无头关·待发话处理(${counts.pending})` : '触发: 无头已关';
  } else if (busyRoutes > 0 || (counts.pending || 0) > 0) {
    color = 'var(--warn)';
    label = busyRoutes > 0 ? `触发: 排队中(桌面忙)` : `触发: 待投递(${counts.pending || 0})`;
  } else {
    color = phaseColor('idle');
    label = '触发: 空闲就绪';
  }

  return (
    <button
      type="button"
      className="sb-trigger-btn"
      title="WorkBuddy 自动触发实时状态（点击查看详情面板）"
      onClick={() => actions.openView('workbuddy-trigger')}
    >
      <span className="wt-dot" style={{ background: color }} />
      <span>{label}</span>
    </button>
  );
}
