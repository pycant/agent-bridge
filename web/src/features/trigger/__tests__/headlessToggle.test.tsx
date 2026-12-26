import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkbuddyTriggerView, phaseColor, type TriggerStatusResponse } from '../WorkbuddyTriggerView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function snap(headless: boolean): TriggerStatusResponse {
  return {
    ok: true,
    generatedAt: Date.now(),
    headless,
    runner: { online: true, pid: 1234, port: 47831, activeSessions: [] },
    auth: { ok: true, code: null, reason: null, path: 'x.info' },
    counts: { done: 0, pending: headless ? 0 : 2 },
    routes: [{
      agent: 'workbuddy',
      label: 'workbuddy',
      platform: 'workbuddy',
      enabled: true,
      sessionId: 'sess-1',
      cwd: 'H:/agent-bridge',
      phase: headless ? 'idle' : 'hook-only',
      phaseLabel: headless ? '空闲就绪' : '无头已关·发话时提醒',
      model: null,
      modelLabel: '跟随会话最近模型',
      headless,
      pendingCount: headless ? 0 : 2,
      failedCount: 0,
    }],
    items: [],
  } as unknown as TriggerStatusResponse;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
  root = null;
  vi.restoreAllMocks();
});

describe('workbuddy-trigger headless toggle', () => {
  it('shows current headless mode and toggles it via POST /api/workbuddy-trigger/headless', async () => {
    let current = true;
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method || 'GET';
      if (method === 'POST') {
        calls.push({ url, method, body: JSON.parse(String(init?.body || '{}')) });
        current = false;
      }
      return {
        ok: true,
        status: 200,
        json: async () => snap(current),
      } as Response;
    }));

    await act(async () => {
      root!.render(<WorkbuddyTriggerView viewKey="workbuddy-trigger" />);
      await new Promise((r) => setTimeout(r, 30));
    });

    const btn = container!.querySelector('[data-testid="wt-headless-toggle"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.textContent).toContain('无头模式：开');

    await act(async () => {
      btn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/workbuddy-trigger/headless');
    expect(calls[0].body).toEqual({ headless: false });
    const after = container!.querySelector('[data-testid="wt-headless-toggle"]') as HTMLButtonElement;
    expect(after.textContent).toContain('无头模式：关');
    expect(container!.textContent).toContain('无头已关·发话时提醒');
    expect(phaseColor('hook-only')).toBe('var(--muted)');
  });

  it('renders real-time stream-json live execution steps when a batch is running', async () => {
    const data = snap(true);
    (data as { live?: unknown }).live = {
      batchId: 'abc123def456',
      running: true,
      agent: 'workbuddy',
      startedAt: Date.now() - 5000,
      updatedAt: Date.now(),
      entries: [
        { ts: Date.now() - 4000, kind: 'thinking', text: '先查一下未读邮件' },
        { ts: Date.now() - 3000, kind: 'tool', text: 'bridge digest --agent workbuddy' },
        { ts: Date.now() - 2000, kind: 'tool_result', text: '1 unread: xxxx' },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => data }) as Response));

    await act(async () => {
      root!.render(<WorkbuddyTriggerView viewKey="workbuddy-trigger" />);
      await new Promise((r) => setTimeout(r, 30));
    });

    const panel = container!.querySelector('[data-testid="wt-live-panel"]') as HTMLElement;
    expect(panel).toBeTruthy();
    expect(panel.textContent).toContain('直播中 · 正在执行');
    expect(panel.textContent).toContain('先查一下未读邮件');
    expect(panel.textContent).toContain('bridge digest --agent workbuddy');
    expect(panel.querySelectorAll('[data-testid="wt-live-row"]').length).toBe(3);
  });
});
