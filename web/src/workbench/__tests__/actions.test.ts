/**
 * Workbench drag/resize actions added to `core/appStore.ts` (`actions.moveTab`,
 * `reorderTab`, `detachTab`, `splitTabWith`, `resizeGroups`, `equalizeGroups`).
 * Pure reducers are covered in `core/__tests__/appStore.test.ts`; here we drive the
 * real store actions and assert the resulting state + persisted layout.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  actions,
  getAppState,
  LAYOUT_STORAGE_KEY,
  loadLayout,
  resetAppStore,
} from '../../core/appStore';
import { resetSettings } from '../../settings/settingsStore';

function ids(): string[] {
  return getAppState().groups.map((g) => g.id);
}

function tabsOf(gid: string): string[] {
  return getAppState().groups.find((g) => g.id === gid)?.tabs ?? [];
}

function persistedGroups(): { id: string; tabs: string[]; active: string | null; size: number }[] {
  const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
  if (!raw) return [];
  return (JSON.parse(raw) as { groups: { id: string; tabs: string[]; active: string | null; size: number }[] }).groups;
}

/** g1: [graph, timeline] (active timeline) · g2: [projects] (active, focused) */
function twoGroups(single = false): void {
  actions.openView('graph');
  actions.openView('timeline');
  if (!single) actions.openView('projects', { split: true });
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  resetAppStore({ clearStorage: true });
});

describe('actions.moveTab', () => {
  it('moves a tab into another group at an explicit index and focuses it', () => {
    twoGroups();
    actions.moveTab('graph', 'g1', 'g2', 0);
    expect(ids()).toEqual(['g1', 'g2']);
    expect(tabsOf('g1')).toEqual(['timeline']);
    expect(tabsOf('g2')).toEqual(['graph', 'projects']);
    const s = getAppState();
    expect(s.activeGid).toBe('g2');
    expect(s.groups.find((g) => g.id === 'g2')?.active).toBe('graph');
    expect(s.groups.find((g) => g.id === 'g1')?.active).toBe('timeline');
    // persisted to bridge.layout.v1
    expect(persistedGroups().map((g) => g.tabs)).toEqual([['timeline'], ['graph', 'projects']]);
    expect(loadLayout()?.activeGid).toBe('g2');
  });

  it('appends to the target group when index is omitted', () => {
    twoGroups();
    actions.moveTab('timeline', 'g1', 'g2');
    expect(tabsOf('g1')).toEqual(['graph']);
    expect(tabsOf('g2')).toEqual(['projects', 'timeline']);
    expect(getAppState().groups.find((g) => g.id === 'g2')?.active).toBe('timeline');
    expect(getAppState().activeGid).toBe('g2');
  });

  it('recycles the source group when its last tab is moved out', () => {
    twoGroups();
    actions.moveTab('projects', 'g2', 'g1', 1);
    expect(ids()).toEqual(['g1']);
    expect(tabsOf('g1')).toEqual(['graph', 'projects', 'timeline']);
    expect(getAppState().activeGid).toBe('g1');
    expect(getAppState().groups).toHaveLength(1);
  });

  it('same group + index reorders (final position after removal)', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects');
    actions.moveTab('projects', 'g1', 'g1', 0);
    expect(tabsOf('g1')).toEqual(['projects', 'graph', 'timeline']);
    expect(getAppState().activeGid).toBe('g1');
    expect(persistedGroups()[0].tabs).toEqual(['projects', 'graph', 'timeline']);
  });

  it('keeps the preset name and priority-tab flags', () => {
    actions.openInboxMail('c164');
    actions.openView('graph');
    actions.openView('projects', { split: true });
    expect(getAppState().priorityTabs).toContain('mail:c164');
    actions.moveTab('graph', 'g1', 'g2', 0);
    expect(getAppState().presetName).toBe('Triage');
    expect(getAppState().priorityTabs).toContain('mail:c164');
    expect(tabsOf('g1')).toEqual(['mail:c164']);
    expect(tabsOf('g2')).toEqual(['graph', 'projects']);
  });

  it('is a no-op for unknown tabs / groups (state identity kept)', () => {
    twoGroups();
    const before = getAppState();
    actions.moveTab('missing', 'g1', 'g2');
    actions.moveTab('graph', 'nope', 'g2');
    actions.moveTab('graph', 'g1', 'nope');
    expect(getAppState()).toBe(before);
  });
});

describe('actions.reorderTab', () => {
  it('reorders inside a group to the final index', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects');
    actions.activateTab('g1', 'graph');
    actions.reorderTab('g1', 'graph', 2);
    expect(tabsOf('g1')).toEqual(['timeline', 'projects', 'graph']);
    // active key stays put
    expect(getAppState().groups[0].active).toBe('graph');
    expect(persistedGroups()[0].tabs).toEqual(['timeline', 'projects', 'graph']);
  });

  it('is a no-op when the index does not change or the tab is missing', () => {
    actions.openView('graph');
    actions.openView('timeline');
    const before = getAppState();
    actions.reorderTab('g1', 'graph', 0);
    actions.reorderTab('g1', 'nope', 1);
    actions.reorderTab('nope', 'graph', 1);
    expect(getAppState()).toBe(before);
  });
});

describe('actions.detachTab', () => {
  it('detaches a tab into a new group placed after its source group', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects');
    actions.detachTab('timeline', 'g1');
    expect(ids()).toEqual(['g1', 'g2']);
    expect(tabsOf('g1')).toEqual(['graph', 'projects']);
    expect(tabsOf('g2')).toEqual(['timeline']);
    const s = getAppState();
    expect(s.activeGid).toBe('g2');
    expect(s.groups[1].active).toBe('timeline');
    expect(loadLayout()?.groups).toHaveLength(2);
  });

  it('supports an explicit group position when detaching', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects');
    actions.detachTab('timeline', 'g1', 0);
    expect(ids()).toEqual(['g2', 'g1']);
    expect(tabsOf('g2')).toEqual(['timeline']);
    expect(getAppState().activeGid).toBe('g2');
  });

  it('degrades into moving to the nearest right neighbour when 3 groups are open', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects', { split: true });
    actions.openView('agents', { split: true });
    expect(ids()).toEqual(['g1', 'g2', 'g3']);
    actions.detachTab('graph', 'g1');
    expect(ids()).toEqual(['g1', 'g2', 'g3']);
    expect(tabsOf('g1')).toEqual(['timeline']);
    expect(tabsOf('g2')).toEqual(['projects', 'graph']);
    expect(getAppState().activeGid).toBe('g2');
  });

  it('is a no-op for a lone tab without an explicit position', () => {
    twoGroups();
    const before = getAppState();
    actions.detachTab('projects', 'g2');
    expect(getAppState()).toBe(before);
  });
});

describe('actions.splitTabWith', () => {
  it('splits a tab to the right of its own group as a new group', () => {
    twoGroups();
    // g1 [graph, timeline] · g2 [projects]
    actions.splitTabWith('graph', 'g1', 'g1', 'right');
    // new group id is the next free id (g3); inserted right after g1, before g2
    expect(ids()).toEqual(['g1', 'g3', 'g2']);
    expect(tabsOf('g1')).toEqual(['timeline']);
    expect(tabsOf('g3')).toEqual(['graph']);
    expect(tabsOf('g2')).toEqual(['projects']);
    expect(getAppState().activeGid).toBe('g3');
  });

  it('splits to the left of another group', () => {
    twoGroups();
    actions.splitTabWith('graph', 'g1', 'g2', 'left');
    expect(ids()).toEqual(['g1', 'g3', 'g2']);
    expect(tabsOf('g1')).toEqual(['timeline']);
    expect(tabsOf('g3')).toEqual(['graph']);
    expect(tabsOf('g2')).toEqual(['projects']);
    expect(getAppState().activeGid).toBe('g3');
  });

  it('splits to the right of another group', () => {
    twoGroups();
    actions.splitTabWith('timeline', 'g1', 'g2', 'right');
    expect(ids()).toEqual(['g1', 'g2', 'g3']);
    expect(tabsOf('g1')).toEqual(['graph']);
    expect(tabsOf('g2')).toEqual(['projects']);
    expect(tabsOf('g3')).toEqual(['timeline']);
    expect(getAppState().activeGid).toBe('g3');
  });

  it('degrades into merging into the target group at 3 groups', () => {
    actions.openView('graph');
    actions.openView('timeline');
    actions.openView('projects', { split: true });
    actions.openView('agents', { split: true });
    actions.splitTabWith('graph', 'g1', 'g2', 'left');
    expect(ids()).toEqual(['g1', 'g2', 'g3']);
    expect(tabsOf('g1')).toEqual(['timeline']);
    expect(tabsOf('g2')).toEqual(['projects', 'graph']);
    expect(getAppState().activeGid).toBe('g2');
  });

  it('is a no-op when the tab is alone and the target is its own group', () => {
    twoGroups();
    const before = getAppState();
    actions.splitTabWith('projects', 'g2', 'g2', 'right');
    expect(getAppState()).toBe(before);
  });
});

describe('actions.resizeGroups / actions.equalizeGroups', () => {
  it('updates the two adjacent sizes while keeping their sum', () => {
    twoGroups();
    expect(getAppState().groups.map((g) => g.size)).toEqual([1, 1]);
    actions.resizeGroups('g1', 'g2', 300, 1000);
    const sizes = getAppState().groups.map((g) => g.size);
    expect(sizes[0]).toBeCloseTo(0.6, 6);
    expect(sizes[1]).toBeCloseTo(1.4, 6);
    expect(sizes[0] + sizes[1]).toBeCloseTo(2, 6);
    // layout persisted with the new weights
    expect(persistedGroups()[0].size).toBeCloseTo(0.6, 6);
    expect(persistedGroups()[1].size).toBeCloseTo(1.4, 6);
  });

  it('clamps each side to the 180px minimum', () => {
    twoGroups();
    actions.resizeGroups('g1', 'g2', 50, 1000);
    expect(getAppState().groups[0].size).toBeCloseTo(0.36, 6);
    expect(getAppState().groups[1].size).toBeCloseTo(1.64, 6);
    actions.resizeGroups('g1', 'g2', 999, 1000);
    expect(getAppState().groups[0].size).toBeCloseTo(1.64, 6);
    expect(getAppState().groups[1].size).toBeCloseTo(0.36, 6);
  });

  it('is a no-op for invalid ids or a too-small total width', () => {
    twoGroups();
    const before = getAppState();
    actions.resizeGroups('g1', 'nope', 300, 1000);
    actions.resizeGroups('g1', 'g1', 300, 1000);
    actions.resizeGroups('g1', 'g2', 150, 300);
    expect(getAppState()).toBe(before);
  });

  it('equalizes two groups to the average size', () => {
    twoGroups();
    actions.resizeGroups('g1', 'g2', 300, 1000);
    actions.equalizeGroups('g1', 'g2');
    const sizes = getAppState().groups.map((g) => g.size);
    expect(sizes[0]).toBeCloseTo(1, 6);
    expect(sizes[1]).toBeCloseTo(1, 6);
    expect(persistedGroups().map((g) => g.size)).toEqual(sizes);
  });

  it('equalize is a no-op for invalid ids', () => {
    twoGroups();
    const before = getAppState();
    actions.equalizeGroups('g1', 'nope');
    actions.equalizeGroups('g1', 'g1');
    expect(getAppState()).toBe(before);
  });

  it('keeps group ids, tabs and active tab untouched while resizing', () => {
    twoGroups();
    actions.activateTab('g1', 'graph');
    actions.resizeGroups('g1', 'g2', 420, 1000);
    const s = getAppState();
    expect(s.activeGid).toBe('g1');
    expect(s.groups[0].tabs).toEqual(['graph', 'timeline']);
    expect(s.groups[0].active).toBe('graph');
    expect(s.groups[1].tabs).toEqual(['projects']);
  });
});
