import { useCallback, useEffect, useState } from 'react';
import { actions } from '../../core/appStore';
import {
  fetchTriggerStatus,
  phaseColor,
  type TriggerStatusResponse,
} from './WorkbuddyTriggerView';
import { setTriggerHeadless } from './triggerStore';
import { LIVE_KIND_LABELS, formatLiveTime } from './liveFormat';
import { openTriggerLiveView, setLiveViewSettings, useLiveViewSettings, type LivePlacement } from './liveViewSettings';

/**
 * Compact left-sidebar view for workbuddy-trigger (VS Code Run-and-Debug sidebar style):
 * shows only brief per-role status, latest mail subject and last 2–3 live steps; full details live
 * in the center/group "运行实况" tab and "自动触发状态" table view.
 */
export function TriggerSidebarSummary() {
  const [data, setData] = useState<TriggerStatusResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const settings = useLiveViewSettings();

  const load = useCallback(async () => {
    try { setData(await fetchTriggerStatus()); } catch { /* keep last */ }
  }, []);

  const running = Boolean(data?.liveRuns?.some((r) => r.running));
  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, running ? 1500 : 3500);
    return () => clearInterval(t);
  }, [load, running]);

  const toggleHeadless = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await setTriggerHeadless(!(data.headless !== false));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const counts = data?.counts || {};

  return (
    <div className="wt-sb-wrap" data-testid="trigger-sidebar-summary">
      <div className="wt-sb-top">
        <button
          type="button"
          className={`wt-btn ${data?.headless !== false ? '' : 'wt-btn-off'}`}
          data-testid="sb-headless-toggle"
          disabled={busy}
          title="无头模式开启：后台自动拉起会话；关闭：不拉起无头进程，仅发话时 Hook 提醒"
          onClick={() => void toggleHeadless()}
        >
          无头唤醒：{data?.headless !== false ? '开' : '关'}
        </button>
        <label className="wt-check-label tiny">
          <input
            type="checkbox"
            data-testid="sb-autoopen-check"
            checked={settings.autoOpen}
            onChange={(e) => setLiveViewSettings({ autoOpen: e.target.checked })}
          />
          自动打开实况
        </label>
      </div>
      <div className="wt-sb-row2">
        <span className="wt-muted">落位方式</span>
        <select
          className="wt-select flex1"
          data-testid="sb-placement-select"
          value={settings.placement}
          onChange={(e) => setLiveViewSettings({ placement: e.target.value as LivePlacement })}
        >
          <option value="new-group">新建分组优先标签</option>
          <option value="existing-group">现有分组优先标签</option>
        </select>
      </div>

      {data && data.routes.length === 0 ? <div className="wt-empty">尚未绑定任何角色会话。</div> : null}

      {(data?.routes || []).map((r) => {
        const rRuns = (data?.liveRuns || []).filter((b) => b.agent === r.agent);
        const active = rRuns[0] || null;
        const latestMail = active?.items?.[0] || data?.items?.find((it) => it.agent === r.agent);
        const lastSteps = (active?.entries || []).slice(-3);
        return (
          <div key={r.agent} className="wt-sb-role" data-testid={`sb-role-${r.agent}`}>
            <div className="wt-sb-role-head">
              <span className="wt-dot" style={{ background: phaseColor(r.phase) }} />
              <strong className="wt-ellipsis" title={`${r.label} (${r.agent})`}>{r.label}</strong>
              <span className="wt-muted wt-sb-phase">{r.phaseLabel}</span>
            </div>
            {latestMail ? (
              <div className="wt-sb-mail" title={latestMail.subject}>
                {latestMail.subject || latestMail.conv.slice(-4)}
              </div>
            ) : null}
            {lastSteps.length > 0 ? (
              <div className="wt-sb-steps">
                {lastSteps.map((e, i) => (
                  <div key={`${e.ts}-${i}`} className="wt-sb-step" title={e.text}>
                    <span className="wt-sb-step-tag">{LIVE_KIND_LABELS[e.kind] || e.kind}</span>
                    <span className="wt-ellipsis">{e.text}</span>
                  </div>
                ))}
                <div className="wt-muted wt-sb-time">更新 {formatLiveTime(active?.updatedAt || 0)}</div>
              </div>
            ) : null}
            <div className="wt-sb-btns">
              <button
                type="button"
                className="wt-btn"
                data-testid={`sb-open-live-${r.agent}`}
                onClick={() => openTriggerLiveView()}
              >
                实况
              </button>
              {latestMail ? (
                <button type="button" className="wt-btn" onClick={() => actions.openView('mail:' + latestMail.conv)}>
                  原邮件
                </button>
              ) : null}
              <button type="button" className="wt-btn" title="打开完整状态与投递记录看板" onClick={() => actions.openView('workbuddy-trigger')}>
                看板
              </button>
            </div>
          </div>
        );
      })}

      <div className="wt-sb-foot">
        排队 {counts.pending || 0} · 处理 {counts.running || 0} · 完成 {counts.done || 0} · 失败 {counts.failed || 0}
      </div>
    </div>
  );
}
