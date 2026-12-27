import { useEffect, useRef, useState } from 'react';
import type { ViewProps } from '../../core/registry';
import { actions } from '../../core/appStore';
import {
  fetchTriggerStatus,
  itemStatusColor,
  phaseColor,
  type LiveRunBatch,
  type TriggerStatusResponse,
} from './WorkbuddyTriggerView';
import { LIVE_KIND_LABELS, formatLiveTime } from './liveFormat';
import { useLiveViewSettings, setLiveViewSettings, type LivePlacement } from './liveViewSettings';

export function TriggerLiveView(_props: ViewProps) {
  const [data, setData] = useState<TriggerStatusResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string>('all');
  const settings = useLiveViewSettings();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await fetchTriggerStatus();
        if (!alive) return;
        setData(d);
        setErr(null);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const hasRunning = Boolean(data?.liveRuns?.some((r) => r.running));
    const t = setInterval(() => { void load(); }, hasRunning ? 1500 : 3500);
    return () => { alive = false; clearInterval(t); };
  }, [data?.liveRuns]);

  const routes = data?.routes || [];
  const runs = data?.liveRuns || [];
  const agentsFromRuns = runs.map((r) => r.agent);
  const agentsFromItems = (data?.items || []).map((i) => i.agent);
  const orderedAgents: string[] = [];
  for (const a of [...routes.map((r) => r.agent), ...agentsFromRuns, ...agentsFromItems]) {
    if (a && !orderedAgents.includes(a)) orderedAgents.push(a);
  }

  const labelFor = (agent: string): string => routes.find((r) => r.agent === agent)?.label || agent;

  const visibleAgents = selectedAgent === 'all'
    ? orderedAgents.filter((a) => runs.some((r) => r.agent === a) || (data?.items || []).some((i) => i.agent === a))
    : [selectedAgent];

  // Scroll each live log box to bottom when its entries grow
  const containerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!containerRef.current) return;
    containerRef.current.querySelectorAll<HTMLElement>('[data-autoscroll="1"]').forEach((el) => {
      el.scrollTop = el.scrollHeight;
    });
  }, [runs]);

  return (
    <div className="wt-view" ref={containerRef} data-testid="trigger-live-view">
      <div className="wt-header">
        <div>
          <h2 className="wt-title">运行实况（多角色执行反馈）</h2>
          <div className="wt-sub">按角色分开展示自动触发的实时思考、工具调用与回信台账。新触发到达时可自动打开并聚焦本标签页。</div>
        </div>
        <div className="wt-live-controls">
          <label className="wt-check-label" title="收到新触发邮件或开始拉起批次时，自动打开并聚焦本标签页">
            <input
              type="checkbox"
              data-testid="live-autoopen-toggle"
              checked={settings.autoOpen}
              onChange={(e) => setLiveViewSettings({ autoOpen: e.target.checked })}
            />
            新触发自动打开
          </label>
          <select
            className="wt-select"
            data-testid="live-placement-select"
            value={settings.placement}
            onChange={(e) => setLiveViewSettings({ placement: e.target.value as LivePlacement })}
            title="运行实况作为优先标签放置的位置"
          >
            <option value="new-group">新建分组（优先标签）</option>
            <option value="existing-group">现有分组（优先标签）</option>
          </select>
          <button type="button" className="wt-btn" onClick={() => void fetchTriggerStatus().then(setData).catch(() => {})}>刷新</button>
        </div>
      </div>

      {err ? <div className="wt-banner wt-banner-err">读取状态失败：{err}</div> : null}

      <div className="wt-role-chips" data-testid="live-role-chips">
        <button
          type="button"
          className={`wt-role-chip${selectedAgent === 'all' ? ' on' : ''}`}
          data-testid="live-role-all"
          onClick={() => setSelectedAgent('all')}
        >
          全部角色
        </button>
        {orderedAgents.map((agent) => {
          const rt = routes.find((r) => r.agent === agent);
          const color = rt ? phaseColor(rt.phase) : 'var(--muted)';
          const runningForAgent = runs.some((r) => r.agent === agent && r.running);
          return (
            <button
              type="button"
              key={agent}
              className={`wt-role-chip${selectedAgent === agent ? ' on' : ''}`}
              data-testid={`live-role-${agent}`}
              onClick={() => setSelectedAgent(agent)}
            >
              <span className="wt-dot" style={{ background: runningForAgent ? 'var(--blue)' : color }} />
              {labelFor(agent)}
              {labelFor(agent) !== agent ? <span className="wt-muted"> · {agent}</span> : null}
              {rt && rt.failedCount > 0 ? <span className="wt-chip-badge err">{rt.failedCount} 失败</span> : null}
            </button>
          );
        })}
      </div>

      {visibleAgents.length === 0 ? (
        <div className="wt-empty">还没有任何触发批次或投递记录。发一封邮件给已绑定角色后，这里会按角色分开展示实时执行过程。</div>
      ) : null}

      <div className={`wt-role-grid${visibleAgents.length <= 1 ? ' single' : ''}`}>
        {visibleAgents.map((agent) => {
          const agentRuns = runs.filter((r) => r.agent === agent);
          const shownRuns = selectedAgent === 'all' ? agentRuns.slice(0, 1) : agentRuns.slice(0, 4);
          const recentItems = (data?.items || []).filter((it) => it.agent === agent).slice(0, 5);
          const rt = routes.find((r) => r.agent === agent);
          return (
            <div key={agent} className="wt-role-col" data-testid={`live-role-col-${agent}`}>
              <div className="wt-role-col-head">
                <span className="wt-dot" style={{ background: rt ? phaseColor(rt.phase) : 'var(--muted)' }} />
                <strong>{labelFor(agent)}</strong>
                {rt && rt.label !== agent ? <code className="wt-muted">{agent}</code> : null}
                <span className="wt-muted wt-role-col-phase">{rt?.phaseLabel || '未配置路由'}</span>
              </div>

              {shownRuns.length === 0 ? (
                <div className="wt-live-card" style={{ marginBottom: 10 }}>
                  <div className="wt-empty" style={{ padding: 14 }}>当前没有带实时流的批次（空闲中或旧批次）。</div>
                </div>
              ) : shownRuns.map((b: LiveRunBatch) => (
                <div key={b.batchId} className="wt-live-card" data-testid={`live-batch-${b.batchId}`} style={{ marginBottom: 12 }}>
                  <div className="wt-live-head">
                    <span className="wt-pill" style={{ color: b.running ? 'var(--blue)' : 'var(--ok)', borderColor: b.running ? 'var(--blue)' : 'var(--ok)' }}>
                      <span className="wt-dot" style={{ background: b.running ? 'var(--blue)' : 'var(--ok)' }} />
                      {b.running ? '直播中' : '已结束'}
                    </span>
                    <span className="wt-muted wt-live-meta">批次 {b.batchId.slice(0, 6)} · 更新 {formatLiveTime(b.updatedAt)}</span>
                  </div>
                  {b.items && b.items.length > 0 ? (
                    <div className="wt-live-mails">
                      {b.items.map((it) => (
                        <div key={it.conv} className="wt-live-mail-item">
                          <span className="wt-pill sm" style={{ color: itemStatusColor(it.status), borderColor: itemStatusColor(it.status) }}>{it.statusLabel}</span>
                          <button
                            type="button"
                            className="wt-link"
                            title={`查看原邮件全文 ${it.conv}`}
                            data-testid={`live-mail-link-${it.conv.slice(-4)}`}
                            onClick={() => actions.openView('mail:' + it.conv)}
                          >
                            {it.subject || it.conv.slice(-4)}
                          </button>
                          {it.replyConv ? (
                            <button
                              type="button"
                              className="wt-link"
                              title="查看回信"
                              onClick={() => actions.openView('mail:' + it.replyConv)}
                            >
                              回信
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="wt-live-box tall" data-autoscroll="1">
                    {b.entries.length === 0 ? (
                      <div className="wt-muted">等待 Agent 输出第一步动作…</div>
                    ) : b.entries.map((e, idx) => (
                      <div key={`${e.ts}-${idx}`} className={`wt-live-row wt-live-${e.kind}`}>
                        <span className="wt-live-time">{formatLiveTime(e.ts)}</span>
                        <span className={`wt-live-tag wt-live-tag-${e.kind}`}>{LIVE_KIND_LABELS[e.kind] || e.kind}</span>
                        <span className="wt-live-text">{e.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className="wt-role-recent">
                <div className="wt-role-recent-title">该角色最近投递</div>
                {recentItems.length === 0 ? <div className="wt-muted">暂无投递记录</div> : recentItems.map((it) => (
                  <div key={it.key} className="wt-role-recent-row">
                    <span className="wt-dot" style={{ background: itemStatusColor(it.status) }} />
                    <button type="button" className="wt-link wt-ellipsis" title={it.subject} onClick={() => actions.openView('mail:' + it.conv)}>
                      {it.subject || it.conv.slice(-4)}
                    </button>
                    <span className="wt-muted" style={{ fontSize: 11 }}>{it.statusLabel}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="wt-footer-links">
        <button type="button" className="wt-link" onClick={() => actions.openView('workbuddy-trigger')}>打开「自动触发状态」总表（含全部配置与投递历史）</button>
      </div>
    </div>
  );
}
