import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actions, getAppState, resetAppStore } from '../../core/appStore';
import { EditorGroups } from '../EditorGroups';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  resetAppStore({ clearStorage: true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
  root = null;
});

describe('tab strip overflow scroll & tab list menu', () => {
  it('opens the » tab list menu to find/select tabs and close them without activating', async () => {
    const keys = Array.from({ length: 14 }, (_, i) => `mail:c-test-${i}`);
    for (const k of keys) actions.openView(k);
    const gid = getAppState().activeGid;

    await act(async () => { root!.render(<EditorGroups />); });

    const btn = container!.querySelector(`[data-testid="tablist-btn-${gid}"]`) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    await act(async () => { btn.click(); });

    const menu = container!.querySelector(`[data-testid="tablist-menu-${gid}"]`) as HTMLElement;
    expect(menu).toBeTruthy();
    const items = menu.querySelectorAll<HTMLElement>('[data-testid="tablist-item"]');
    expect(items).toHaveLength(14);

    // Select the first tab from menu -> activates it and closes menu
    await act(async () => { items[0].click(); });
    expect(getAppState().groups[0].active).toBe(keys[0]);
    expect(container!.querySelector(`[data-testid="tablist-menu-${gid}"]`)).toBeNull();

    // Re-open and close a tab via its × inside menu -> closes without activating
    await act(async () => { btn.click(); });
    const closeBtn = container!.querySelector(`[data-testid="tablist-menu-${gid}"] .activity-ctx-close`) as HTMLElement;
    await act(async () => { closeBtn.click(); });
    expect(getAppState().groups[0].tabs).not.toContain(keys[0]);
    expect(getAppState().groups[0].active).toBe(keys[1]);
    expect(container!.querySelector(`[data-testid="tablist-menu-${gid}"]`)).not.toBeNull();
  });

  it('vertical mouse wheel over tab strip scrolls it horizontally', async () => {
    for (let i = 0; i < 12; i += 1) actions.openView(`mail:c-wheel-${i}`);
    await act(async () => { root!.render(<EditorGroups />); });

    const scroller = container!.querySelector('.tabs-scroll') as HTMLElement;
    Object.defineProperty(scroller, 'scrollWidth', { value: 2400, configurable: true });
    Object.defineProperty(scroller, 'clientWidth', { value: 500, configurable: true });
    let left = 0;
    Object.defineProperty(scroller, 'scrollLeft', {
      get: () => left,
      set: (v: number) => { left = v; },
      configurable: true,
    });

    await act(async () => {
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    });
    expect(left).toBe(120);
  });
});
