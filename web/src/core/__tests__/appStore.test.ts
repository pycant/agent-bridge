import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SIDEBAR_WIDTH,
  LAYOUT_STORAGE_KEY,
  MAX_GROUPS,
  actions,
  applyPreset,
  closeTab,
  createInitialWorkbench,
  describeTab,
  detachTabToNewGroup,
  detailsKey,
  editKey,
  editNewKey,
  equalizeGroups,
  getAppState,
  loadLayout,
  mailKey,
  moveTabToGroup,
  normalizeGroups,
  openInboxMailReducer,
  openMailBesideReducer,
  openViewReducer,
  pickDefaultConv,
  reorderTabInGroup,
  resetAppStore,
  resizeAdjacentGroups,
  serializeLayout,
  shortConv,
  splitTab,
  type Group,
  type WorkbenchState,
} from '../appStore';
import { resetSettings, getSettings } from '../../settings/settingsStore';
import { setMockMode } from '../../api/client';
import { resetMockState } from '../../api/mock';
import type { Conversation, Snapshot } from '../../api/types';

function conv(over: Partial<Conversation> & { conv: string }): Conversation {
  const ts = '2026-12-22T04:00:00.000Z';
  return {
    owner: 'main',
    project: 'studio',
    branch: 'gui/user-view',
    task: 'v0',
    subject: `subject ${over.conv}`,
    from: 'main',
    to: ['studio-dev'],
    toDesc: null,
    replyTo: null,
    kind: 'task',
    priority: 'normal',
    status: 'open',
    latestVer: 1,
    createdAt: ts,
    updatedAt: ts,
    readBy: [],
    acl: { owner: 'main', manager: null, revise: ['HUMAN', 'main'], delete: ['HUMAN', 'main'] },
    versions: [{ ver: 1, ts, type: 'create', actor: { name: 'main', kind: 'agent' }, chars: 10, subject: 's', deleted: false }],
    ...over,
  };
}

function snap(conversations: Conversation[]): Snapshot {
  return { schemaVersion: 1, generatedAt: '2026-12-22T05:00:00.000Z', agents: [], conversations, reads: [], perms: [] };
}

const G = (id: string, tabs: string[], active: string | null = tabs[0] ?? null, size = 1): Group => ({ id, size, tabs, active });
const ws = (groups: Group[], activeGid = groups[0].id, extra: Partial<WorkbenchState> = {}): WorkbenchState => ({
  groups,
  activeGid,
  presetName: 'Triage',
  priorityTabs: [],
  ...extra,
});

beforeEach(() => {
  localStorage.clear();
  resetMockState();
  resetSettings();
  resetAppStore({ clearStorage: true });
  setMockMode(true);
});

describe('normalizeGroups', () => {
  it('drops empty groups when at least one non-empty group exists', () => {
    const out = normalizeGroups([G('g1', [], null), G('g2', ['a']), G('g3', [], null)]);
    expect(out.map((g) => g.id)).toEqual(['g2']);
    expect(out[0].size).toBe(1);
  });

  it('keeps a single empty group when everything is empty (sole empty → Open a view)', () => {
    const out = normalizeGroups([G('g1', [], null), G('g2', [], null)]);
    expect(out).toEqual([{ id: 'g1', size: 1, tabs: [], active: null }]);
  });

  it('fixes a stale active tab', () => {
    const out = normalizeGroups([G('g1', ['a', 'b'], 'zzz')]);
    expect(out[0].active).toBe('a');
  });

  it('merges more than 3 groups into the third group', () => {
    const out = normalizeGroups([G('g1', ['a'], 'a', 1), G('g2', ['b'], 'b', 2), G('g3', ['c'], 'c', 1), G('g4', ['d', 'e'], 'e', 3), G('g5', ['f'], null, 1)]);
    expect(out).toHaveLength(MAX_GROUPS);
    expect(out[2].tabs).toEqual(['c', 'd', 'e', 'f']);
    expect(out[2].size).toBe(1 + 3 + 1);
    expect(out[2].active).toBe('c');
  });

  it('forces a lone group to size 1 and repairs invalid sizes', () => {
    expect(normalizeGroups([G('g1', ['a'], 'a', 42)])[0].size).toBe(1);
    expect(normalizeGroups([G('g1', ['a'], 'a', 0), G('g2', ['b'], 'b', -3)]).map((g) => g.size)).toEqual([1, 1]);
  });
});

describe('reorderTabInGroup', () => {
  it('moves a tab and keeps the active tab', () => {
    const groups = [G('g1', ['a', 'b', 'c'], 'b')];
    const out = reorderTabInGroup(groups, 'g1', 'c', 0);
    expect(out[0].tabs).toEqual(['c', 'a', 'b']);
    expect(out[0].active).toBe('b');
  });

  it('moves down', () => {
    const out = reorderTabInGroup([G('g1', ['a', 'b', 'c', 'd'], 'a')], 'g1', 'a', 2);
    expect(out[0].tabs).toEqual(['b', 'c', 'a', 'd']);
  });

  it('is a no-op for unknown groups / tabs / same index', () => {
    const groups = [G('g1', ['a', 'b'], 'a')];
    expect(reorderTabInGroup(groups, 'nope', 'a', 1)).toBe(groups);
    expect(reorderTabInGroup(groups, 'g1', 'zzz', 1)).toBe(groups);
    expect(reorderTabInGroup(groups, 'g1', 'a', 0)).toBe(groups);
  });
});

describe('moveTabToGroup', () => {
  const base = ws([G('g1', ['a', 'b'], 'a'), G('g2', ['c'], 'c')]);

  it('merges a tab into another group (appended + activated)', () => {
    const out = moveTabToGroup(base, 'a', 'g1', 'g2');
    expect(out.groups.map((g) => g.tabs)).toEqual([['b'], ['c', 'a']]);
    expect(out.groups.map((g) => g.active)).toEqual(['b', 'a']);
    expect(out.activeGid).toBe('g2');
  });

  it('inserts at a given index', () => {
    const out = moveTabToGroup(ws([G('g1', ['a', 'b', 'c'], 'a'), G('g2', ['x', 'y'], 'x')]), 'c', 'g1', 'g2', 1);
    expect(out.groups[1].tabs).toEqual(['x', 'c', 'y']);
    expect(out.groups[1].active).toBe('c');
  });

  it('recycles the source group when its last tab moves out', () => {
    const out = moveTabToGroup(base, 'c', 'g2', 'g1');
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].id).toBe('g1');
    expect(out.groups[0].tabs).toEqual(['a', 'b', 'c']);
    expect(out.groups[0].active).toBe('c');
    expect(out.groups[0].size).toBe(1);
    expect(out.activeGid).toBe('g1');
  });

  it('same group + index reorders without changing the active tab', () => {
    const out = moveTabToGroup(base, 'b', 'g1', 'g1', 0);
    expect(out.groups[0].tabs).toEqual(['b', 'a']);
    expect(out.groups[0].active).toBe('a');
  });

  it('ignores invalid inputs', () => {
    expect(moveTabToGroup(base, 'zzz', 'g1', 'g2')).toBe(base);
    expect(moveTabToGroup(base, 'a', 'g1', 'missing')).toBe(base);
  });
});

describe('detachTabToNewGroup', () => {
  it('creates a new group right after the source', () => {
    const out = detachTabToNewGroup(ws([G('g1', ['a', 'b', 'c'], 'a'), G('g2', ['x'], 'x')]), 'b', 'g1');
    expect(out.groups.map((g) => g.tabs)).toEqual([['a', 'c'], ['b'], ['x']]);
    expect(out.activeGid).toBe(out.groups[1].id);
    expect(out.groups[1].active).toBe('b');
  });

  it('drops the source group when the detached tab was its only tab', () => {
    const out = detachTabToNewGroup(ws([G('g1', ['a'], 'a'), G('g2', ['x', 'y'], 'x')]), 'x', 'g2');
    expect(out.groups.map((g) => g.tabs)).toEqual([['a'], ['y'], ['x']]);
    // the new group is inserted after the (later removed) source position → ['a', new, 'y'] normalized → source gone
    expect(out.groups.find((g) => g.tabs[0] === 'x')).toBeTruthy();
    expect(out.activeGid).toBe(out.groups.find((g) => g.tabs.includes('x'))!.id);
  });

  it('degrades to merging into the nearest group when 3 groups are open', () => {
    const base = ws([G('g1', ['a', 'b'], 'a'), G('g2', ['c'], 'c'), G('g3', ['d'], 'd')]);
    const out = detachTabToNewGroup(base, 'a', 'g1');
    expect(out.groups).toHaveLength(3);
    expect(out.groups[1].tabs).toEqual(['c', 'a']);
    expect(out.activeGid).toBe('g2');
    // rightmost group: neighbour from g2 falls back to g1 (left)
    const out2 = detachTabToNewGroup(base, 'd', 'g3');
    expect(out2.groups[1].tabs).toEqual(['c', 'd']);
  });

  it('keeps the tab when it is already alone in its group', () => {
    const base = ws([G('g1', ['a'], 'a'), G('g2', ['b'], 'b')]);
    expect(detachTabToNewGroup(base, 'b', 'g2')).toBe(base);
  });
});

describe('splitTab', () => {
  it('splits a tab to the right of another group', () => {
    const out = splitTab(ws([G('g1', ['a', 'b'], 'a'), G('g2', ['x'], 'x')]), 'b', 'g1', 'g2', 'right');
    expect(out.groups.map((g) => g.tabs)).toEqual([['a'], ['x'], ['b']]);
    expect(out.activeGid).toBe(out.groups[2].id);
  });

  it('splits a tab to the left of the target group', () => {
    const out = splitTab(ws([G('g1', ['a', 'b'], 'a'), G('g2', ['x'], 'x')]), 'b', 'g1', 'g2', 'left');
    expect(out.groups.map((g) => g.tabs)).toEqual([['a'], ['b'], ['x']]);
  });

  it('splits a tab out of the same group at the right edge', () => {
    const out = splitTab(ws([G('g1', ['a', 'b', 'c'], 'b')]), 'a', 'g1', 'g1', 'right');
    expect(out.groups.map((g) => g.tabs)).toEqual([['b', 'c'], ['a']]);
    expect(out.groups[0].active).toBe('b');
    expect(out.groups[1].active).toBe('a');
  });

  it('degrades to merging when 3 groups are already open', () => {
    const base = ws([G('g1', ['a', 'b'], 'a'), G('g2', ['c'], 'c'), G('g3', ['d'], 'd')]);
    const out = splitTab(base, 'a', 'g1', 'g3', 'right');
    expect(out.groups).toHaveLength(3);
    expect(out.groups[2].tabs).toEqual(['d', 'a']);
    expect(out.activeGid).toBe('g3');
  });

  it('does nothing when the tab is alone in its own group or missing', () => {
    const base = ws([G('g1', ['a'], 'a'), G('g2', ['b'], 'b')]);
    expect(splitTab(base, 'a', 'g1', 'g1', 'left')).toBe(base);
    expect(splitTab(base, 'zzz', 'g1', 'g2', 'right')).toBe(base);
  });
});

describe('closeTab', () => {
  it('closes a tab and activates the neighbour when the active tab closes', () => {
    const out = closeTab(ws([G('g1', ['a', 'b', 'c'], 'b')]), 'g1', 'b');
    expect(out.groups[0].tabs).toEqual(['a', 'c']);
    expect(out.groups[0].active).toBe('c');
  });

  it('recycles an emptied group when other groups remain and moves focus', () => {
    const base = ws([G('g1', ['a'], 'a', 1), G('g2', ['x'], 'x', 2)], 'g2');
    const out = closeTab(base, 'g2', 'x');
    expect(out.groups.map((g) => g.id)).toEqual(['g1']);
    expect(out.groups[0].size).toBe(1);
    expect(out.activeGid).toBe('g1');
  });

  it('keeps the sole group empty (Open a view placeholder)', () => {
    const out = closeTab(ws([G('g1', ['a'], 'a')]), 'g1', 'a');
    expect(out.groups).toEqual([{ id: 'g1', size: 1, tabs: [], active: null }]);
    expect(out.activeGid).toBe('g1');
  });

  it('clears the priority flag of the closed tab', () => {
    const out = closeTab(ws([G('g1', ['a', 'b'], 'a')], 'g1', { priorityTabs: ['a', 'b'] }), 'g1', 'a');
    expect(out.priorityTabs).toEqual(['b']);
  });

  it('ignores unknown group / tab', () => {
    const base = ws([G('g1', ['a'], 'a')]);
    expect(closeTab(base, 'g1', 'zzz')).toBe(base);
    expect(closeTab(base, 'nope', 'a')).toBe(base);
  });
});

describe('resizeAdjacentGroups / equalizeGroups', () => {
  it('changes the ratio of two adjacent groups while keeping their size sum', () => {
    const groups = [G('g1', ['a'], 'a', 1), G('g2', ['b'], 'b', 1), G('g3', ['c'], 'c', 1)];
    const out = resizeAdjacentGroups(groups, 'g1', 'g2', 300, 1000);
    expect(out[0].size).toBeCloseTo(2 * 0.3, 10);
    expect(out[1].size).toBeCloseTo(2 * 0.7, 10);
    expect(out[2].size).toBe(1);
    expect(out[0].size + out[1].size).toBeCloseTo(2, 10);
  });

  it('clamps each group to at least 180px', () => {
    const groups = [G('g1', ['a'], 'a', 1), G('g2', ['b'], 'b', 1)];
    const out = resizeAdjacentGroups(groups, 'g1', 'g2', 10, 1000);
    expect(out[0].size).toBeCloseTo(2 * (180 / 1000), 10);
    expect(out[1].size).toBeCloseTo(2 * (820 / 1000), 10);
    const out2 = resizeAdjacentGroups(groups, 'g1', 'g2', 990, 1000);
    expect(out2[0].size).toBeCloseTo(2 * (820 / 1000), 10);
  });

  it('ignores resizes when the total is too small or ids are invalid', () => {
    const groups = [G('g1', ['a'], 'a', 1), G('g2', ['b'], 'b', 1)];
    expect(resizeAdjacentGroups(groups, 'g1', 'g2', 100, 300)).toBe(groups);
    expect(resizeAdjacentGroups(groups, 'g1', 'nope', 100, 1000)).toBe(groups);
  });

  it('equalizeGroups averages the two sizes', () => {
    const out = equalizeGroups([G('g1', ['a'], 'a', 3), G('g2', ['b'], 'b', 1)], 'g1', 'g2');
    expect(out.map((g) => g.size)).toEqual([2, 2]);
  });
});

describe('view opening semantics', () => {
  it('openView adds a tab to the active group, dedupes and focuses existing tabs anywhere', () => {
    const base = ws([G('g1', ['a'], 'a'), G('g2', ['graph'], 'graph')], 'g1');
    const out = openViewReducer(base, 'timeline');
    expect(out.groups[0].tabs).toEqual(['a', 'timeline']);
    expect(out.groups[0].active).toBe('timeline');
    const again = openViewReducer(out, 'graph');
    expect(again.groups[1].tabs).toEqual(['graph']);
    expect(again.activeGid).toBe('g2');
    expect(again.groups[0].tabs).toEqual(['a', 'timeline']);
  });

  it('openView split creates a new group on the right (max 3)', () => {
    const base = ws([G('g1', ['a'], 'a')]);
    const out = openViewReducer(base, 'graph', { split: true });
    expect(out.groups.map((g) => g.tabs)).toEqual([['a'], ['graph']]);
    expect(out.activeGid).toBe(out.groups[1].id);
    const full = ws([G('g1', ['a']), G('g2', ['b']), G('g3', ['c'])]);
    const degraded = openViewReducer(full, 'graph', { split: true });
    expect(degraded.groups).toHaveLength(3);
    expect(degraded.groups[0].tabs).toEqual(['a', 'graph']);
  });

  it('openView clears a priority flag, openInboxMail sets it', () => {
    const base = openInboxMailReducer(ws([G('g1', ['graph'], 'graph')]), 'c-1');
    expect(base.priorityTabs).toEqual([mailKey('c-1')]);
    expect(base.groups[0].tabs).toEqual([mailKey('c-1'), 'graph']);
    expect(base.groups[0].active).toBe(mailKey('c-1'));
    const normal = openViewReducer(base, mailKey('c-1'));
    expect(normal.priorityTabs).toEqual([]);
  });

  it('openInboxMail inserts at the FRONT of the active group and activates it', () => {
    const base = ws([G('g1', ['a', 'b'], 'a'), G('g2', ['x'], 'x')], 'g2');
    const out = openInboxMailReducer(base, 'c-9');
    expect(out.groups[1].tabs).toEqual([mailKey('c-9'), 'x']);
    expect(out.groups[1].active).toBe(mailKey('c-9'));
    expect(out.activeGid).toBe('g2');
  });

  it('openInboxMail focuses an existing tab anywhere (no duplicate) and sets priority', () => {
    const base = ws([G('g1', ['graph'], 'graph'), G('g2', [mailKey('c-9'), 'x'], 'x')], 'g1');
    const out = openInboxMailReducer(base, 'c-9');
    expect(out.groups.map((g) => g.tabs)).toEqual([['graph'], [mailKey('c-9'), 'x']]);
    expect(out.groups[1].active).toBe(mailKey('c-9'));
    expect(out.activeGid).toBe('g2');
    expect(out.priorityTabs).toEqual([mailKey('c-9')]);
  });

  it('openMailBeside opens in the group to the right of the anchor, or creates one', () => {
    const base = ws([G('g1', ['graph'], 'graph')]);
    const out = openMailBesideReducer(base, 'graph', 'c-7');
    expect(out.groups.map((g) => g.tabs)).toEqual([['graph'], [mailKey('c-7')]]);
    expect(out.activeGid).toBe(out.groups[1].id);
    // existing right group is reused
    const withRight = ws([G('g1', ['graph'], 'graph'), G('g2', ['details:c-1'], 'details:c-1')]);
    const out2 = openMailBesideReducer(withRight, 'graph', 'c-7');
    expect(out2.groups[1].tabs).toEqual(['details:c-1', mailKey('c-7')]);
    expect(out2.activeGid).toBe('g2');
  });

  it('openMailBeside focuses an already-open mail tab and clears its priority flag', () => {
    const base = ws([G('g1', ['graph'], 'graph'), G('g2', [mailKey('c-7'), 'x'], 'x')], 'g1', { priorityTabs: [mailKey('c-7')] });
    const out = openMailBesideReducer(base, 'graph', 'c-7');
    expect(out.groups.map((g) => g.tabs)).toEqual([['graph'], [mailKey('c-7'), 'x']]);
    expect(out.activeGid).toBe('g2');
    expect(out.groups[1].active).toBe(mailKey('c-7'));
    expect(out.priorityTabs).toEqual([]);
  });

  it('openMailBeside at 3 groups uses the group right of the anchor, else the rightmost group', () => {
    const base = ws([G('g1', ['a', 'graph'], 'graph'), G('g2', ['x'], 'x'), G('g3', ['y'], 'y')], 'g1');
    const beside = openMailBesideReducer(base, 'graph', 'c-7');
    expect(beside.groups.map((g) => g.tabs)).toEqual([['a', 'graph'], ['x', mailKey('c-7')], ['y']]);
    expect(beside.activeGid).toBe('g2');
    const rightmost = ws([G('g1', ['a'], 'a'), G('g2', ['x'], 'x'), G('g3', ['y', 'graph'], 'graph')], 'g3');
    const out = openMailBesideReducer(rightmost, 'graph', 'c-7');
    expect(out.groups).toHaveLength(3);
    expect(out.groups[2].tabs).toEqual(['y', 'graph', mailKey('c-7')]);
    expect(out.groups[2].active).toBe(mailKey('c-7'));
    expect(out.activeGid).toBe('g3');
  });
});

describe('applyPreset', () => {
  const snapshot = snap([
    conv({ conv: 'c-aaa-1111', updatedAt: '2026-12-22T04:00:00.000Z' }),
    conv({ conv: 'c-bbb-2222', owner: 'studio-review', from: 'studio-review', to: ['studio-dev', 'HUMAN'], kind: 'question', updatedAt: '2026-12-22T03:00:00.000Z' }),
    conv({ conv: 'c-ccc-3333', updatedAt: '2026-12-22T05:00:00.000Z', latestVer: 3 }),
  ]);

  it('prefers a HUMAN-addressed non-info conversation as the default conv', () => {
    expect(pickDefaultConv(snapshot)).toBe('c-bbb-2222');
    expect(pickDefaultConv(snapshot, 'c-explicit')).toBe('c-explicit');
    expect(pickDefaultConv(null)).toBeNull();
  });

  it('Triage = Mail | Edit (with graph/timeline and details stacked)', () => {
    const out = applyPreset('Triage', snapshot);
    expect(out.presetName).toBe('Triage');
    expect(out.groups.map((g) => g.tabs)).toEqual([
      ['mail:c-bbb-2222', 'graph', 'timeline'],
      ['edit:c-bbb-2222', 'details:c-bbb-2222'],
    ]);
    expect(out.groups.map((g) => g.active)).toEqual(['mail:c-bbb-2222', 'edit:c-bbb-2222']);
    expect(out.groups.map((g) => g.size)).toEqual([1, 1]);
    expect(out.activeGid).toBe('g1');
  });

  it('Explore = Graph | Details', () => {
    const out = applyPreset('Explore', snapshot);
    expect(out.presetName).toBe('Explore');
    expect(out.groups.map((g) => g.active)).toEqual(['graph', 'details:c-bbb-2222']);
  });

  it('Review = Timeline | Edit', () => {
    const out = applyPreset('Review', snapshot);
    expect(out.presetName).toBe('Review');
    expect(out.groups.map((g) => g.active)).toEqual(['timeline', 'edit:c-bbb-2222']);
  });

  it('falls back to graph/timeline + edit:new without a snapshot', () => {
    const out = applyPreset('Triage', null);
    expect(out.groups.map((g) => g.tabs)).toEqual([['graph', 'timeline'], ['edit:new']]);
    expect(out.groups[0].active).toBe('graph');
    expect(out.groups[1].active).toBe('edit:new');
    expect(out.presetName).toBe('Triage');
    expect(applyPreset('nonsense', snapshot).presetName).toBe('Triage');
  });
});

describe('serializeLayout / loadLayout', () => {
  it('round-trips groups, activeGid, preset and sidebar state', () => {
    const state = {
      groups: [G('g1', ['graph'], 'graph', 2), G('g2', ['timeline'], 'timeline', 1)],
      activeGid: 'g2',
      presetName: 'Explore' as const,
      sidebar: { visible: false, section: 'agents' as const, width: 360 },
    };
    const layout = serializeLayout(state);
    expect(layout.sideWidth).toBe(360);
    expect(layout.preset).toBe('Explore');
    expect(layout.sidebar).toEqual({ visible: false, section: 'agents', width: 360 });
    expect(layout.activeGid).toBe('g2');
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    const loaded = loadLayout();
    expect(loaded).toEqual(layout);
  });

  it('accepts the spec §6 legacy/compact shape (preset + sideWidth only)', () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({
      groups: [{ id: 'g1', size: 1, active: 'graph', tabs: ['graph'] }],
      activeGid: 'g1',
      preset: 'Review',
      sideWidth: 250,
    }));
    const loaded = loadLayout()!;
    expect(loaded.presetName).toBe('Review');
    expect(loaded.sidebar).toEqual({ visible: true, section: 'inbox', width: 250 });
  });

  it('clamps sidebar widths and repairs corrupt layouts', () => {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ groups: [{ id: 'g1', tabs: ['graph'] }], sidebar: { width: 9999, section: 'bogus' } }));
    expect(loadLayout()!.sidebar).toEqual({ visible: true, section: 'inbox', width: 480 });
    localStorage.setItem(LAYOUT_STORAGE_KEY, '{not json');
    expect(loadLayout()).toBeNull();
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ groups: [] }));
    expect(loadLayout()).toBeNull();
  });
});

describe('describeTab & key helpers', () => {
  it('shortConv / key helpers', () => {
    expect(shortConv('c-1797916975523-c164')).toBe('c164');
    expect(shortConv('abc')).toBe('abc');
    expect(mailKey('c-1')).toBe('mail:c-1');
    expect(editKey('c-1')).toBe('edit:c-1');
    expect(detailsKey('c-1')).toBe('details:c-1');
    expect(editNewKey()).toBe('edit:new');
  });

  it('resolves dynamic titles and icons', () => {
    expect(describeTab('mail:c-1797916975523-c164')).toMatchObject({ title: 'Mail · c164', icon: 'mail', priority: false });
    expect(describeTab('edit:c-1797916975523-c164')).toMatchObject({ title: 'Edit · c164', icon: 'edit' });
    expect(describeTab('edit:new')).toMatchObject({ title: 'New message', icon: 'edit' });
    expect(describeTab('details:c-1797916975523-c164')).toMatchObject({ title: 'Details · c164', icon: 'details' });
    expect(describeTab('graph')).toMatchObject({ title: 'Graph', icon: 'graph', kind: 'builtin' });
    expect(describeTab('timeline')).toMatchObject({ title: 'Timeline', icon: 'timeline' });
    expect(describeTab('projects')).toMatchObject({ title: 'Projects', icon: 'folder' });
    expect(describeTab('candidates')).toMatchObject({ title: 'Candidates', icon: 'funnel' });
    expect(describeTab('agents')).toMatchObject({ title: 'Agents', icon: 'people' });
  });

  it('falls back for unknown plugin / custom keys', () => {
    expect(describeTab('plugin:decision-queue:decisions')).toMatchObject({ title: 'Plugin · decision-queue:decisions', icon: 'plug', kind: 'plugin' });
    expect(describeTab('custom:v-1234')).toMatchObject({ title: 'View · v-1234', icon: 'custom', kind: 'custom' });
    expect(describeTab('mystery')).toMatchObject({ title: 'View · mystery', kind: 'unknown' });
  });

  it('reflects the Inbox priority flag from the live store', async () => {
    await actions.init();
    const c = getAppState().snapshot!.conversations[0].conv;
    actions.openInboxMail(c);
    expect(describeTab(mailKey(c)).priority).toBe(true);
    actions.clearPriority(mailKey(c));
    expect(describeTab(mailKey(c)).priority).toBe(false);
  });
});

describe('store actions (mock backend)', () => {
  it('init() loads the snapshot and applies the default Triage preset when there is no saved layout', async () => {
    await actions.init();
    const s = getAppState();
    expect(s.snapshot).not.toBeNull();
    expect(s.snapshot!.conversations.length).toBe(21);
    expect(s.ui.loading).toBe(false);
    expect(s.ui.error).toBeNull();
    expect(s.ui.ready).toBe(true);
    expect(s.presetName).toBe('Triage');
    expect(s.groups).toHaveLength(2);
    const conv0 = pickDefaultConv(s.snapshot)!;
    expect(s.groups[0].tabs).toEqual([mailKey(conv0), 'graph', 'timeline']);
    expect(s.groups[1].tabs).toEqual([editKey(conv0), detailsKey(conv0)]);
    expect(s.groups[0].active).toBe(mailKey(conv0));
    expect(s.refreshState.mock).toBe(true);
    expect(s.refreshState.lastRefreshAt).not.toBeNull();
    expect(s.perspective).toBe('HUMAN');
    // persisted
    const saved = loadLayout()!;
    expect(saved.groups.map((g) => g.tabs)).toEqual(s.groups.map((g) => g.tabs));
  });

  it('openInboxMail / openMailBeside / closeTab update and persist the layout', async () => {
    await actions.init();
    const s0 = getAppState();
    const target = s0.snapshot!.conversations.find((c) => c.conv !== pickDefaultConv(s0.snapshot))!.conv;
    actions.openInboxMail(target);
    let s = getAppState();
    expect(s.groups[0].tabs[0]).toBe(mailKey(target));
    expect(s.groups[0].active).toBe(mailKey(target));
    expect(s.priorityTabs).toEqual([mailKey(target)]);
    expect(s.activeGid).toBe('g1');
    expect(loadLayout()!.groups[0].tabs[0]).toBe(mailKey(target));

    // open another mail beside graph → goes to the right group (g2)
    const other = s.snapshot!.conversations.find((c) => c.conv !== target && c.conv !== pickDefaultConv(s.snapshot))!.conv;
    actions.openMailBeside('graph', other);
    s = getAppState();
    expect(s.groups[1].tabs).toContain(mailKey(other));
    expect(s.groups[1].active).toBe(mailKey(other));
    expect(s.activeGid).toBe('g2');

    // openMailBeside for an already-open priority tab: focuses it and clears the flag
    actions.openMailBeside('graph', target);
    s = getAppState();
    expect(s.groups[0].active).toBe(mailKey(target));
    expect(s.priorityTabs).toEqual([]);

    // closing the last tab of g2 removes the group and focuses g1
    for (const k of [...s.groups[1].tabs]) actions.closeTab('g2', k);
    s = getAppState();
    expect(s.groups).toHaveLength(1);
    expect(s.activeGid).toBe('g1');
    expect(s.groups[0].size).toBe(1);

    // closing everything leaves a single empty group
    for (const k of [...s.groups[0].tabs]) actions.closeTab('g1', k);
    s = getAppState();
    expect(s.groups).toEqual([{ id: 'g1', size: 1, tabs: [], active: null }]);
    expect(getAppState().snapshot).not.toBeNull();
  });

  it('openView focuses existing tabs, split opens a new group; activateTab / setActiveGid', async () => {
    await actions.init();
    actions.openView('graph');
    expect(getAppState().groups[0].active).toBe('graph');
    expect(getAppState().groups[0].tabs.filter((k) => k === 'graph')).toHaveLength(1);
    const before = getAppState().groups.length;
    actions.openView('candidates', { split: true });
    const s = getAppState();
    expect(s.groups.length).toBe(Math.min(3, before + 1));
    expect(s.groups[1].tabs).toEqual(['candidates']);
    expect(s.activeGid).toBe(s.groups[1].id);
    actions.activateTab('g1', 'timeline');
    expect(getAppState().groups[0].active).toBe('timeline');
    expect(getAppState().activeGid).toBe('g1');
    actions.setActiveGid(s.groups[0].id);
    expect(getAppState().activeGid).toBe('g1');
  });

  it('sidebar toggle / section / width persist', async () => {
    await actions.init();
    expect(getAppState().sidebar).toEqual({ visible: true, section: 'inbox', width: DEFAULT_SIDEBAR_WIDTH });
    actions.toggleSidebar('agents');
    expect(getAppState().sidebar).toEqual({ visible: true, section: 'agents', width: 304 });
    actions.toggleSidebar('agents');
    expect(getAppState().sidebar.visible).toBe(false);
    actions.toggleSidebar('agents');
    expect(getAppState().sidebar).toEqual({ visible: true, section: 'agents', width: 304 });
    actions.toggleSidebar();
    expect(getAppState().sidebar.visible).toBe(false);
    actions.setSidebarVisible(true);
    expect(getAppState().sidebar.visible).toBe(true);
    actions.setSidebarWidth(360);
    expect(getAppState().sidebar.width).toBe(360);
    actions.setSidebarWidth(9999);
    expect(getAppState().sidebar.width).toBe(480);
    actions.setSection('projects');
    expect(getAppState().sidebar.section).toBe('projects');
    const saved = loadLayout()!;
    expect(saved.sidebar).toEqual({ visible: true, section: 'projects', width: 480 });
    actions.setSidebarVisible(false);
    expect(loadLayout()!.sidebar.visible).toBe(false);
  });

  it('applyPreset / resetLayout', async () => {
    await actions.init();
    actions.applyPreset('Review');
    let s = getAppState();
    expect(s.presetName).toBe('Review');
    expect(s.groups[0].active).toBe('timeline');
    actions.applyPreset('Explore');
    s = getAppState();
    expect(s.groups[0].active).toBe('graph');
    expect(s.groups[1].active).toContain('details:');
    actions.setSidebarWidth(400);
    actions.setSection('views');
    actions.setSidebarVisible(false);
    actions.resetLayout();
    s = getAppState();
    expect(s.presetName).toBe('Triage');
    expect(s.sidebar).toEqual({ visible: true, section: 'inbox', width: 304 });
    expect(s.groups[0].active).toBe(mailKey(pickDefaultConv(s.snapshot)!));
    expect(s.priorityTabs).toEqual([]);
  });

  it('restores a saved layout on init unless restoreTabs is "never"', async () => {
    await actions.init();
    actions.openInboxMail('c-1797914405922-cc81');
    actions.setSidebarWidth(333);
    actions.setSection('agents');
    actions.toggleSidebar(); // hide
    const expected = getAppState().groups.map((g) => g.tabs);

    resetAppStore(); // keep localStorage
    await actions.init();
    let s = getAppState();
    expect(s.groups.map((g) => g.tabs)).toEqual(expected);
    expect(s.sidebar).toEqual({ visible: false, section: 'agents', width: 333 });
    expect(s.priorityTabs).toEqual([]); // priority flags are per-session

    resetSettings();
    // settings update: restoreTabs = never → persisted layout ignored, default preset applied
    const { updateSettings } = await import('../../settings/settingsStore');
    updateSettings({ workspace: { restoreTabs: 'never' } });
    resetAppStore();
    await actions.init();
    s = getAppState();
    expect(s.groups[0].active).toBe(mailKey(pickDefaultConv(s.snapshot)!));
    expect(s.sidebar).toEqual({ visible: true, section: 'inbox', width: 304 });
    updateSettings({ workspace: { restoreTabs: 'always' } });
  });

  it('setPerspective mirrors settings (bridge.perspective.v1) and toast helpers work', async () => {
    await actions.init();
    actions.setPerspective('studio-dev');
    expect(getAppState().perspective).toBe('studio-dev');
    expect(getSettings().candidates.activePerspective).toBe('studio-dev');
    expect(localStorage.getItem('bridge.perspective.v1')).toBe('studio-dev');
    actions.setToast('hello', 'ok');
    expect(getAppState().ui.toast).toMatchObject({ text: 'hello', kind: 'ok' });
    actions.clearToast();
    expect(getAppState().ui.toast).toBeNull();
  });
});

describe('createInitialWorkbench', () => {
  it('starts with a lone empty group', () => {
    expect(createInitialWorkbench('Explore')).toEqual({
      groups: [{ id: 'g1', size: 1, tabs: [], active: null }],
      activeGid: 'g1',
      presetName: 'Explore',
      priorityTabs: [],
    });
  });
});
