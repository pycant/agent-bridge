import { useEffect, useRef, useState, useCallback } from 'react';
import { actions } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { renameRouteLabel, setTriggerHeadless } from './triggerStore';

export interface TriggerRouteRow {
  agent: string;
  label: string;
  platform: string;
  enabled: boolean;
  sessionId: string | null;
  cwd: string | null;
  phase: string;
  phaseLabel: string;
  headless?: boolean;
  model: string | null;
  modelLabel: string;
  pendingCount: number;
  failedCount: number;
}

export interface TriggerItemRow {
  key: string;
  agent: string;
  conv: string;
  ver: number;
  from: string;
  kind: string;
  subject: string;
  status: string;
  statusLabel: string;
  headless?: boolean;
  skipReason: string | null;
  note?: string | null;
  attempts: number;
  model: string | null;
  lastError: string | null;
  replyConv: string | null;
  updatedAt: number;
  durationMs: number | null;
}

export interface LiveBatchItem {
  conv: string;
  subject: string;
  kind: string;
  from: string;
  status: string;
  statusLabel: string;
  model: string | null;
  replyConv: string | null;
}

export interface LiveRunBatch {
  batchId: string;
  agent: string;
  label?: string;
  sessionId?: string | null;
  running: boolean;
  startedAt: number | null;
  updatedAt: number;
  items?: LiveBatchItem[];
  entries: Array<{ ts: number; kind: string; name?: string; text: string; durationMs?: number }>;
}

export interface TriggerStatusResponse {
  ok: boolean;
  generatedAt: number;
  headless?: boolean;
  liveStream?: boolean;
  live?: LiveRunBatch | null;
  liveRuns?: LiveRunBatch[];
  runner: { online: boolean; pid: number | null; port: number; activeSessions: string[] };
  auth: { ok: boolean; code: string | null; reason: string | null; path: string };
  counts: Record<string, number>;
  routes: TriggerRouteRow[];
  items: TriggerItemRow[];
}

export function phaseColor(phase: string): string {
  switch (phase) {
    case 'idle': return 'var(--ok)';
    case 'running': return 'var(--blue)';
    case 'human-busy': return 'var(--warn)';
    case 'hook-only': return 'var(--muted)';
    case 'offline': return 'var(--muted)';
    default: return 'var(--faint)';
  }
}

export function itemStatusColor(status: string, item?: TriggerItemRow): string {
  if (status === 'pending' && item?.headless === false) return 'var(--muted)';
  switch (status) {
    case 'done': return 'var(--ok)';
    case 'running':
    case 'drafted':
    case 'sent': return 'var(--blue)';
    case 'pending': return 'var(--warn)';
    case 'failed': return 'var(--danger)';
    default: return 'var(--muted)';
  }
}

export async function fetchTriggerStatus(): Promise<TriggerStatusResponse> {
  const res = await fetch('/api/workbuddy-trigger/status', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as TriggerStatusResponse;
}

function fmtTime(ms: number): string {
  if (!ms) return '-';
  const d = new Date(ms);
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function fmtDur(ms: number | null): string {
  if (ms == null) return '-';
  return ms >= 10000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.max(0, Math.round(ms / 100) * 100)}ms`;
}

const LIVE_KIND_LABELS: Record<string, string> = {
  status: '状态',
  thinking: '思考',
  text: '发言',
  tool: '执行',
  tool_result: '返回',
  result: '结果',
  error: '错误',
};

export function WorkbuddyTriggerView(_props: ViewProps) {
  const [data, setData] = useState<TriggerStatusResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [expandedErr, setExpandedErr] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [headlessBusy, setHeadlessBusy] = useState(false);
  const liveBoxRef = useRef<HTMLDivElement | null>(null);
  const lastLiveCountRef = useRef(0);

  const toggleHeadless = async (next: boolean) => {
    setHeadlessBusy(true);
    try {
      await setTriggerHeadless(next);
      await load();
      actions.setToast(next ? '已开启无头自动唤醒（收到邮件后台拉起会话）' : '已关闭无头模式：不再后台拉起，发话时由 Hook 提醒未读', 'ok');
    } catch (e) {
      actions.setToast(`切换失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setHeadlessBusy(false);
    }
  };

  const submitRename = async (agent: string) => {
    setRenameBusy(true);
    try {
      await renameRouteLabel(agent, renameDraft.trim());
      setRenaming(null);
      await load();
      actions.setToast(renameDraft.trim() ? `已命名为「${renameDraft.trim()}」` : '已恢复默认名称', 'ok');
    } catch (e) {
      actions.setToast(`重命名失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setRenameBusy(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const d = await fetchTriggerStatus();
      setData(d);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const liveRunning = Boolean(data?.live?.running);
  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, liveRunning ? 1500 : 4000);
    return () => clearInterval(t);
  }, [load, liveRunning]);

  const liveLen = data?.live?.entries.length || 0;
  const liveBatchId = data?.live?.batchId;
  useEffect(() => {
    const box = liveBoxRef.current;
    if (!box) return;
    if (liveBatchId !== undefined && liveLen !== lastLiveCountRef.current) {
      box.scrollTop = box.scrollHeight;
    }
    lastLiveCountRef.current = liveLen;
  }, [liveLen, liveBatchId]);

  const counts = data?.counts || {};

  return (
    <div className="wt-view">
      <div className="wt-header">
        <div>
          <h2 className="wt-title">WorkBuddy 自动触发 · 实时状态</h2>
          <div className="wt-sub">每 3 秒自动刷新。显示后台 Runner 是否在线、目标会话是否被激活、每封邮件的回信与已读进度。</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="wt-btn"
            data-testid="wt-headless-toggle"
            disabled={headlessBusy}
            title="无头模式：开启时后台 codebuddy -p 自动唤醒绑定会话；关闭时不拉起任何无头进程，仅在你于该会话发话时由 Hook 提醒未读邮件"
            onClick={() => void toggleHeadless(!(data?.headless !== false))}
          >
            {data?.headless !== false ? '无头模式：开（点击关闭）' : '无头模式：关（点击开启）'}
          </button>
          <button type="button" className="wt-btn" onClick={() => void load()}>立即刷新</button>
        </div>
      </div>

      {err ? <div className="wt-banner wt-banner-err">读取状态失败：{err}</div> : null}

      {data && data.routes.length === 0 ? (
        <div className="wt-empty">当前还没有绑定任何 WorkBuddy 路由（routes 为空）。先在普通 PowerShell 用 cli.mjs bind 绑定已有会话。</div>
      ) : null}

      {data ? (
        <>
          <div className="wt-cards">
            <div className="wt-card">
              <div className="wt-card-label">Runner 调度器</div>
              <div className="wt-card-val" style={{ color: data.runner.online ? 'var(--ok)' : 'var(--muted)' }}>
                <span className="wt-dot" style={{ background: data.runner.online ? 'var(--ok)' : 'var(--muted)' }} />
                {data.runner.online ? `在线 (pid ${data.runner.pid})` : '未运行 / 离线'}
              </div>
              <div className="wt-card-foot">端口 {data.runner.port} · 正在处理的会话 {data.runner.activeSessions.length} 个</div>
            </div>
            <div className="wt-card">
              <div className="wt-card-label">独立登录凭证</div>
              <div className="wt-card-val" style={{ color: data.auth.ok ? 'var(--ok)' : 'var(--danger)' }}>
                {data.auth.ok ? '可用（明文模式已就绪）' : `不可用（${data.auth.code || '未登录'}）`}
              </div>
              <div className="wt-card-foot" title={data.auth.path}>{data.auth.ok ? 'CLI 会自动刷新 token' : data.auth.reason}</div>
            </div>
            <div className="wt-card">
              <div className="wt-card-label">投递计数（累计台账）</div>
              <div className="wt-card-nums">
                <span style={{ color: 'var(--warn)' }}>排队 {counts.pending || 0}</span>
                <span style={{ color: 'var(--blue)' }}>处理 {counts.running || 0}</span>
                <span style={{ color: 'var(--ok)' }}>完成 {counts.done || 0}</span>
                <span style={{ color: 'var(--danger)' }}>失败 {counts.failed || 0}</span>
                <span className="wt-muted">跳过 {counts.skipped || 0}</span>
              </div>
            </div>
          </div>

          {data.live ? (
            <div className="wt-live-card" data-testid="wt-live-panel">
              <div className="wt-live-head">
                <span className="wt-live-title">
                  实时执行过程 {data.liveStream !== false ? <span className="wt-muted">（stream-json 实时流）</span> : null}
                </span>
                <span className="wt-pill" style={{ color: data.live.running ? 'var(--blue)' : 'var(--muted)', borderColor: data.live.running ? 'var(--blue)' : 'var(--muted)' }}>
                  <span className="wt-dot" style={{ background: data.live.running ? 'var(--blue)' : 'var(--muted)' }} />
                  {data.live.running ? '直播中 · 正在执行' : '最近一轮已结束'}
                </span>
                <span className="wt-muted wt-live-meta">批次 {data.live.batchId.slice(0, 6)} · {data.live.agent}</span>
              </div>
              <div className="wt-live-box" ref={liveBoxRef} data-testid="wt-live-box">
                {data.live.entries.length === 0 ? (
                  <div className="wt-muted">正在等待 Agent 输出第一步动作…</div>
                ) : data.live.entries.map((e, idx) => (
                  <div key={`${e.ts}-${idx}`} className={`wt-live-row wt-live-${e.kind}`} data-testid="wt-live-row">
                    <span className="wt-live-time">{fmtTime(e.ts)}</span>
                    <span className={`wt-live-tag wt-live-tag-${e.kind}`}>{LIVE_KIND_LABELS[e.kind] || e.kind}</span>
                    <span className="wt-live-text">{e.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="wt-section-title">角色与会话映射（当前是否被激活）</div>
          <div className="wt-routes">
            {data.routes.map((r) => (
              <div key={r.agent} className="wt-route-card">
                <div className="wt-route-top">
                  {renaming === r.agent ? (
                    <span className="wt-rename-box">
                      <input
                        className="wt-rename-input"
                        data-testid={`wt-rename-input-${r.agent}`}
                        value={renameDraft}
                        placeholder={`角色名，如 前端专家`}
                        maxLength={40}
                        autoFocus
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void submitRename(r.agent); if (e.key === 'Escape') setRenaming(null); }}
                      />
                      <button type="button" className="wt-btn" disabled={renameBusy} data-testid={`wt-rename-save-${r.agent}`} onClick={() => void submitRename(r.agent)}>保存</button>
                      <button type="button" className="wt-btn" onClick={() => setRenaming(null)}>取消</button>
                    </span>
                  ) : (
                    <span className="wt-route-name">
                      {r.label} <span className="wt-muted">({r.agent})</span>
                      <button
                        type="button"
                        className="wt-link"
                        style={{ marginLeft: 6, fontSize: 11 }}
                        data-testid={`wt-rename-btn-${r.agent}`}
                        title="给该角色起一个人类可识别的名称（如：前端专家），侧栏同步显示"
                        onClick={() => { setRenaming(r.agent); setRenameDraft(r.label === r.agent ? '' : r.label); }}
                      >
                        重命名
                      </button>
                    </span>
                  )}
                  <span className="wt-pill" style={{ color: phaseColor(r.phase), borderColor: phaseColor(r.phase) }}>
                    <span className="wt-dot" style={{ background: phaseColor(r.phase) }} />
                    {r.phaseLabel}
                  </span>
                </div>
                <div className="wt-kv"><span>会话</span><code>{r.sessionId || '-'}</code></div>
                <div className="wt-kv"><span>目录</span><code className="wt-ellipsis" title={r.cwd || ''}>{r.cwd || '-'}</code></div>
                <div className="wt-kv"><span>无头唤醒</span><span>{r.headless !== false ? '开启（后台自动拉起）' : '关闭（仅发话时 Hook 提醒）'}</span></div>
                <div className="wt-kv"><span>模型</span><span>{r.modelLabel}</span></div>
                <div className="wt-kv"><span>队列</span><span>待处理 {r.pendingCount} · 失败挂起 {r.failedCount}</span></div>
              </div>
            ))}
          </div>

          <div className="wt-section-title">最近投递记录（点击查看原邮件或回信）</div>
          <div className="wt-table-wrap">
            <table className="wt-table">
              <thead>
                <tr>
                  <th>状态</th>
                  <th>收件身份</th>
                  <th>邮件主题</th>
                  <th>模型</th>
                  <th>耗时</th>
                  <th>更新时间</th>
                  <th>跳转</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 ? (
                  <tr><td colSpan={7} className="wt-muted" style={{ textAlign: 'center', padding: 18 }}>暂无投递记录</td></tr>
                ) : data.items.map((it) => (
                  <tr key={it.key}>
                    <td>
                      <span className="wt-pill" style={{ color: itemStatusColor(it.status, it), borderColor: itemStatusColor(it.status, it) }}>
                        {it.statusLabel}
                      </span>
                    </td>
                    <td><code>{it.agent}</code></td>
                    <td>
                      <div>{it.subject || it.conv.slice(-4)}</div>
                      <div className="wt-subline">
                        <span className="wt-muted">{it.kind} · from {it.from} · {it.conv.slice(-4)}</span>
                        {it.skipReason ? <span className="wt-muted"> · 原因 {it.skipReason}</span> : null}
                        {it.attempts > 0 ? <span className="wt-muted"> · 尝试 {it.attempts} 次</span> : null}
                      </div>
                      {it.lastError ? (
                        <div className="wt-err-line" onClick={() => setExpandedErr((s) => ({ ...s, [it.key]: !s[it.key] }))}>
                          {expandedErr[it.key] ? it.lastError : `错误详情（点击展开）：${it.lastError.slice(0, 90)}${it.lastError.length > 90 ? '…' : ''}`}
                        </div>
                      ) : null}
                    </td>
                    <td><code className="wt-model">{it.model || '-'}</code></td>
                    <td>{fmtDur(it.durationMs)}</td>
                    <td className="wt-muted">{fmtTime(it.updatedAt)}</td>
                    <td>
                      <div className="wt-actions">
                        <button type="button" className="wt-link" onClick={() => actions.openView(`mail:${it.conv}`)}>原邮件</button>
                        {it.replyConv ? (
                          <button type="button" className="wt-link wt-link-accent" onClick={() => actions.openView(`mail:${it.replyConv}`)}>回信</button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
}
