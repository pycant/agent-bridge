/**
 * DOM tests for the new Graph / Timeline navigation & filtering features:
 * time/project dropdowns, wheel zoom, blank-area left-drag pan, node drag,
 * spacing toggle and scoped `graph:<query>` / `timeline:<query>` tabs.
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setMockMode } from '../../../api/client';
import { resetMockState } from '../../../api/mock';
import { actions, getAppState, resetAppStore } from '../../../core/appStore';
import { clearViewRegistry } from '../../../core/registry';
import { setLocale } from '../../../i18n/i18n';
import { GraphView } from '../GraphView';
import { TimelineView } from '../TimelineView';
import { registerCenterViews } from '../index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
  await settle();
  return container;
}

function need<T extends Element = HTMLElement>(id: string): T {
  const el = container?.querySelector(`[data-testid="${id}"]`) as T | null;
  if (!el) throw new Error(`missing [data-testid="${id}"]`);
  return el;
}

async function click(el: Element | null): Promise<void> {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await settle();
}

async function setSelect(el: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

async function wheel(svg: SVGSVGElement, deltaY: number): Promise<void> {
  await act(async () => {
    svg.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: 380, clientY: 260, bubbles: true, cancelable: true }));
  });
  await settle(1);
}

async function dragBlank(svg: SVGSVGElement, from: [number, number], to: [number, number]): Promise<void> {
  await act(async () => {
    svg.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: from[0], clientY: from[1], bubbles: true, cancelable: true }));
  });
  await act(async () => {
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: to[0], clientY: to[1], bubbles: true }));
  });
  await act(async () => {
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await settle(1);
}

beforeEach(async () => {
  localStorage.clear();
  setLocale('en');
  resetMockState();
  resetAppStore({ clearStorage: true });
  setMockMode(true);
  clearViewRegistry();
  registerCenterViews();
  await act(async () => { await actions.refreshSnapshot(); });
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

describe('GraphView filters + pan/zoom', () => {
  it('filters by project and rolling time range, and resets via filter bar', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T08:50:00.000Z'));
    await mount(<GraphView viewKey="graph" />);
    const before = container!.querySelectorAll('[data-testid="graph-edges"] path').length;
    expect(before).toBe(13);

    await setSelect(need<HTMLSelectElement>('graph-project-filter'), 'agent-bridge');
    expect(need('graph-filter-count').textContent).toContain('agent-bridge'.length ? '/' : '');
    expect(need('graph-filter-reset')).toBeTruthy();

    // pick 24h window relative to mocked now (2026-12-22T08:50Z)
    await setSelect(need<HTMLSelectElement>('graph-range-filter'), '24h');
    expect(need('graph-filter-count').classList.contains('active')).toBe(true);

    // older-only cutoff excludes everything (mock data is all on 12-22 morning; test a tiny 24h window via cutoff 07:00Z)
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-23T08:50:00.000Z'));
    await setSelect(need<HTMLSelectElement>('graph-project-filter'), 'studio');
    const studioCount = container!.querySelectorAll('[data-testid="graph-edges"] path').length;
    expect(studioCount).toBeLessThan(before);

    await click(need('graph-filter-reset'));
    expect(need<HTMLSelectElement>('graph-range-filter').value).toBe('all');
    expect(need<HTMLSelectElement>('graph-project-filter').value).toBe('');
    expect(container!.querySelectorAll('[data-testid="graph-edges"] path')).toHaveLength(13);
  });

  it('supports mouse wheel zoom centred on cursor, left-drag blank pan, zoom buttons and reset', async () => {
    await mount(<GraphView viewKey="graph" />);
    const svg = need<SVGSVGElement>('graph-canvas').querySelector('svg')!;
    expect(svg.getAttribute('data-viewbox')).toBe('0 0 760 520');
    expect(need<HTMLButtonElement>('graph-reset-view').disabled).toBe(true);

    await wheel(svg, -300); // zoom in
    const zoomed = svg.getAttribute('data-viewbox')!;
    expect(zoomed).not.toBe('0 0 760 520');
    expect(Number(zoomed.split(' ')[2])).toBeLessThan(760);
    expect(Number(need('graph-zoom-pct').textContent!.replace('%', ''))).toBeGreaterThan(100);
    expect(need<HTMLButtonElement>('graph-reset-view').disabled).toBe(false);

    await dragBlank(svg, [200, 200], [260, 235]);
    const panned = svg.getAttribute('data-viewbox')!.split(' ').map(Number);
    const afterZoom = zoomed.split(' ').map(Number);
    expect(panned[0]).not.toBe(afterZoom[0]);

    await click(need('graph-reset-view'));
    expect(svg.getAttribute('data-viewbox')).toBe('0 0 760 520');
    expect(need<HTMLButtonElement>('graph-reset-view').disabled).toBe(true);

    await click(need('graph-zoom-in'));
    expect(Number(svg.getAttribute('data-viewbox')!.split(' ')[2])).toBeLessThan(760);
    await click(need('graph-zoom-out'));
    await click(need('graph-zoom-out'));
    expect(Number(svg.getAttribute('data-viewbox')!.split(' ')[2])).toBeGreaterThan(760);
  });

  it('supports node dragging without triggering click navigation, and opens pre-filtered scoped tabs', async () => {
    act(() => { actions.openView('graph:range=all&agent=workbuddy', { gid: 'g1' }); });
    await mount(<GraphView viewKey="graph:range=all&agent=workbuddy" />);

    const agentChip = need('graph-agent-chip');
    expect(agentChip.textContent).toContain('workbuddy');
    expect(need('graph-open-detail')).toBeTruthy();

    // node count is restricted to workbuddy + its neighbours
    expect(container!.querySelectorAll('.gnode').length).toBeLessThan(10);

    // drag a node: transform changes, mail is NOT opened
    const node = need('graph-node-workbuddy');
    const beforeT = node.getAttribute('transform')!;
    await act(async () => {
      node.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 200, clientY: 200, bubbles: true, cancelable: true }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 255, clientY: 240, bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    await settle();
    expect(need('graph-node-workbuddy').getAttribute('transform')).not.toBe(beforeT);
    expect(getAppState().groups.find((g) => g.id === 'g1')!.tabs).toEqual(['graph:range=all&agent=workbuddy']);

    // click after drag is suppressed; subsequent clean click opens mail beside
    await click(node);
    await click(node);
    expect(getAppState().groups.length).toBe(2);
  });
});

describe('TimelineView spacing, filters and pan/zoom', () => {
  it('defaults to even spacing, toggles to real-time ratio, and filters by project', async () => {
    await mount(<TimelineView viewKey="timeline" />);
    const spacingBtn = need('timeline-spacing-toggle');
    expect(spacingBtn.textContent).toBe('Spacing: even');
    expect(spacingBtn.getAttribute('aria-pressed')).toBe('true');

    const totalPts = container!.querySelectorAll('.tpoint').length;
    await click(spacingBtn);
    expect(need('timeline-spacing-toggle').textContent).toBe('Spacing: time');
    expect(container!.querySelectorAll('.tpoint')).toHaveLength(totalPts);

    await setSelect(need<HTMLSelectElement>('timeline-project-filter'), 'studio');
    expect(need('timeline-filter-count').classList.contains('active')).toBe(true);
    expect(container!.querySelectorAll('.tpoint').length).toBeLessThan(totalPts);
  });

  it('wheel zooms (and Shift+wheel stretches X only), blank drag pans, Fit width resets', async () => {
    await mount(<TimelineView viewKey="timeline" />);
    const svg = need<SVGSVGElement>('timeline-canvas').querySelector('svg')!;
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(true);

    await wheel(svg, -240);
    const vb1 = svg.getAttribute('data-viewbox')!.split(' ').map(Number);
    expect(vb1[2]).toBeLessThan(760);
    expect(vb1[3]).toBeLessThan(520);
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(false);

    await act(async () => {
      svg.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, shiftKey: true, clientX: 300, clientY: 200, bubbles: true, cancelable: true }));
    });
    const vb2 = svg.getAttribute('data-viewbox')!.split(' ').map(Number);
    expect(vb2[3]).toBeCloseTo(vb1[3], 1); // Y height unchanged under Shift+wheel
    expect(vb2[2]).toBeLessThan(vb1[2]);

    await dragBlank(svg, [100, 200], [60, 180]);
    const vb3 = svg.getAttribute('data-viewbox')!.split(' ').map(Number);
    expect(vb3[0]).toBeGreaterThan(vb2[0]);
    expect(vb3[1]).toBeGreaterThan(vb2[1]);

    await click(need('timeline-fit'));
    expect(svg.getAttribute('data-viewbox')).toBe('0 0 760 520');
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(true);
  });
});
