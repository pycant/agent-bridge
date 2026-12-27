import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  actions,
  describeTab,
  getAppState,
  isPriorityTab,
  openPriorityViewReducer,
  resetAppStore,
  type WorkbenchState,
} from '../../../core/appStore';
import { registerTriggerViews } from '../index';
import { TriggerLiveView } from '../TriggerLiveView';
import { TriggerAutoOpenWatcher } from '../TriggerAutoOpenWatcher';
import { __resetLiveViewSettingsForTests } from '../liveViewSettings';
import type { TriggerStatusResponse } from '../WorkbuddyTriggerView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIVE = 'workbuddy-trigger-live';

function makeWs(groups: WorkbenchState['groups'], activeGid: string): WorkbenchState {
  return { groups, activeGid, presetName: 'Triage', priorityTabs: [] };
}

function fakeStatus(opts: { items?: Array<{ key: string; status: string }>; liveRuns?: unknown[] }): TriggerStatusResponse {
  return {
    ok: true,
    generatedAt: Date.now(),
    headless: true,
    liveStream: true,
    live: null,
    liveRuns: (opts.liveRuns || []) as TriggerStatusResponse['liveRuns'],
    runner: { online: true, pid: 1, port: 47831, activeSessions: [] },
    auth: { ok: true, code: null, reason: null, path: 'x' },
    counts: {},
    routes: [
      { agent: 'workbuddy', label: '前端专家', platform: 'workbuddy', enabled: true, sessionId: 's1', cwd: '', phase: 'running', phaseLabel: '处理中', model: null, modelLabel: '跟随', pendingCount: 0, failedCount: 0 },
      { agent: 'wb-back', label: '后端专家', platform: 'workbuddy', enabled: true, sessionId: 's2', cwd: '', phase: 'idle', phaseLabel: '空闲', model: null, modelLabel: '跟随', pendingCount: 0, failedCount: 0 },
    ],
    items: (opts.items || []).map((x) => ({
      key: x.key, agent: x.key.split(':')[0], conv: x.key.split(':')[1], ver: 1, from: 'HUMAN', kind: 'task',
      subject: '主题-' + x.key, status: x.status, statusLabel: '排队中', skipReason: null, attempts: 0,
      model: 'kimi', lastError: null, replyConv: null, updatedAt: Date.now(), durationMs: null,
    })),
  } as TriggerStatusResponse;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  resetAppStore({ clearStorage: true });
  __resetLiveViewSettingsForTests();
  registerTriggerViews();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
  root = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('priority view placement (new group vs existing group)', () => {
  it('new-group opens a new group to the right and puts the live view in as a priority tab', () => {
    const ws = makeWs([{ id: 'g1', size: 1, tabs: ['graph'], active: 'graph' }], 'g1');
    const out = openPriorityViewReducer(ws, LIVE, { split: true });
    expect(out.groups).toHaveLength(2);
    expect(out.groups[1].tabs).toEqual([LIVE]);
    expect(out.groups[1].active).toBe(LIVE);
    expect(out.activeGid).toBe(out.groups[1].id);
    expect(out.priorityTabs).toContain(LIVE);
    // idempotent when alone in its group
    const again = openPriorityViewReducer(out, LIVE, { split: true });
    expect(again.groups).toHaveLength(2);
  });

  it('existing-group unshifts into active group front with priority flag; real store sets isPriorityTab', () => {
    const ws = makeWs([{ id: 'g1', size: 1, tabs: ['graph', 'inbox'], active: 'graph' }], 'g1');
    const out = openPriorityViewReducer(ws, LIVE, { split: false });
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].tabs).toEqual([LIVE, 'graph', 'inbox']);
    expect(out.groups[0].active).toBe(LIVE);
    expect(out.priorityTabs).toContain(LIVE);

    actions.openPriorityView(LIVE, { split: false });
    expect(isPriorityTab(LIVE)).toBe(true);
    expect(describeTab(LIVE).title).toBe('运行实况');
    expect(describeTab(LIVE).priority).toBe(true);
  });

  it('degrades cleanly to existing-group front insertion when already at MAX_GROUPS (3)', () => {
    const ws = makeWs([
      { id: 'g1', size: 1, tabs: ['a'], active: 'a' },
      { id: 'g2', size: 1, tabs: ['b'], active: 'b' },
      { id: 'g3', size: 1, tabs: ['c'], active: 'c' },
    ], 'g1');
    const out = openPriorityViewReducer(ws, LIVE, { split: true });
    expect(out.groups).toHaveLength(3);
    expect(out.groups[0].tabs[0]).toBe(LIVE);
    expect(out.groups[0].active).toBe(LIVE);
  });
});

describe('TriggerLiveView multi-role columns', () => {
  it('renders separate per-role live cards and filters by role chip', async () => {
    const status = fakeStatus({
      liveRuns: [
        { batchId: 'batch-aa-111111', agent: 'workbuddy', label: '前端专家', running: true, startedAt: 1, updatedAt: Date.now(),
          items: [{ conv: 'c-1000-aaaa', subject: '前端任务信', kind: 'task', from: 'HUMAN', status: 'running', statusLabel: '处理中', model: 'kimi', replyConv: null }],
          entries: [{ ts: Date.now(), kind: 'tool', text: 'bridge digest --agent workbuddy' }] },
        { batchId: 'batch-bb-222222', agent: 'wb-back', label: '后端专家', running: false, startedAt: 1, updatedAt: Date.now(),
          items: [],
          entries: [{ ts: Date.now(), kind: 'result', text: '后端完成总结' }] },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => status }) as Response));

    await act(async () => {
      root!.render(<TriggerLiveView viewKey={LIVE} />);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(container!.querySelector('[data-testid="live-role-col-workbuddy"]')!.textContent).toContain('bridge digest --agent workbuddy');
    expect(container!.querySelector('[data-testid="live-role-col-wb-back"]')!.textContent).toContain('后端完成总结');
    expect(container!.textContent).toContain('前端专家');
    expect(container!.textContent).toContain('后端专家');

    await act(async () => {
      (container!.querySelector('[data-testid="live-role-wb-back"]') as HTMLButtonElement).click();
    });
    expect(container!.querySelector('[data-testid="live-role-col-workbuddy"]')).toBeNull();
    expect(container!.querySelector('[data-testid="live-role-col-wb-back"]')).toBeTruthy();
  });
});

describe('TriggerAutoOpenWatcher', () => {
  it('opens/focuses the fixed live priority tab on NEW active trigger item using configured placement, never on initial load', async () => {
    vi.useFakeTimers();
    __resetLiveViewSettingsForTests(); // default: autoOpen true, placement new-group
    let items = [{ key: 'workbuddy:c-1@v1', status: 'pending' }];
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => fakeStatus({ items }) }) as Response));

    // Start with an existing user group active
    actions.openView('graph');
    const baseGid = getAppState().activeGid;

    await act(async () => {
      root!.render(<TriggerAutoOpenWatcher />);
      await vi.advanceTimersByTimeAsync(50);
    });
    // Initial baseline must NOT auto-open
    expect(getAppState().groups.some((g) => g.tabs.includes(LIVE))).toBe(false);

    // A new trigger mail arrives -> auto-opens in a NEW group
    items = [...items, { key: 'workbuddy:c-2@v1', status: 'pending' }];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3050);
    });
    const liveGroup = getAppState().groups.find((g) => g.tabs.includes(LIVE));
    expect(liveGroup).toBeTruthy();
    expect(liveGroup!.id).not.toBe(baseGid);
    expect(getAppState().activeGid).toBe(liveGroup!.id);
    expect(isPriorityTab(LIVE)).toBe(true);
  });
});
