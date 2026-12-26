/**
 * Tests for clicking sidebar Agent / Project rows (opens new detail tabs +
 * keeps Inbox filter in sync) and the `agent:<code>` / `project:<scope>` views.
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMockMode } from '../../../api/client';
import { resetMockState } from '../../../api/mock';
import { actions, describeTab, getAppState, mailKey, resetAppStore } from '../../../core/appStore';
import { clearViewRegistry, resolveView } from '../../../core/registry';
import { setLocale } from '../../../i18n/i18n';
import { resetFilterStore, getFilter } from '../../sidebar/filterStore';
import { AgentsPanel } from '../../sidebar/AgentsPanel';
import { ProjectsPanel } from '../../sidebar/ProjectsPanel';
import { AgentDetailView, ProjectDetailView, registerSidebarViews, projectViewKey, projectScopeFromViewKey, agentRelationSummary } from '../index';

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

function allTabs(): string[] {
  return getAppState().groups.flatMap((g) => g.tabs);
}

beforeEach(async () => {
  localStorage.clear();
  setLocale('en');
  resetMockState();
  resetAppStore({ clearStorage: true });
  resetFilterStore();
  setMockMode(true);
  clearViewRegistry();
  registerSidebarViews();
  await act(async () => { await actions.refreshSnapshot(); });
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

describe('sidebar row click linkage', () => {
  it('clicking an Agent row opens `agent:<code>` tab (no duplicates on repeat click) and filters Inbox', async () => {
    await mount(<AgentsPanel />);
    expect(allTabs().some((t) => t.startsWith('agent:'))).toBe(false);

    await click(need('ag-row-studio-dev'));
    expect(allTabs()).toContain('agent:studio-dev');
    expect(getFilter().agent).toBe('studio-dev');

    // repeat click focuses existing tab instead of creating duplicates
    await click(need('ag-row-studio-dev'));
    expect(allTabs().filter((k) => k === 'agent:studio-dev')).toHaveLength(1);

    expect(describeTab('agent:studio-dev').title).toBe('studio-dev');
    expect(describeTab('agent:studio-dev').icon).toBe('people');
  });

  it('clicking project / branch rows opens `project:<scope>` detail tabs while All projects only clears filter', async () => {
    await mount(<ProjectsPanel />);
    const before = allTabs().length;

    const projBtn = container!.querySelector('[data-testid="projects-tree"] button[data-scope]:not([data-scope="all"])');
    expect(projBtn).toBeTruthy();
    await click(projBtn);
    const scopeAttr = projBtn!.getAttribute('data-scope')!;
    const expectedKey = projectViewKey(projectScopeFromViewKey(`project:${encodeURIComponent(scopeAttr)}`));
    expect(allTabs()).toContain(expectedKey);
    expect(getFilter().project).toBeTruthy();

    // All projects clears filter without spawning another detail tab
    await click(need('pj-all'));
    expect(getFilter().project).toBeUndefined();
    expect(allTabs().length).toBe(before + 1);
  });
});

describe('AgentDetailView and ProjectDetailView', () => {
  it('renders the agent relationship summary + ego network and opens scoped graph/timeline tabs', async () => {
    await mount(<AgentDetailView viewKey="agent:workbuddy" />);
    expect(need('agent-detail-title').textContent).toBe('workbuddy');
    expect(Number(need('agent-kpi-total').textContent)).toBeGreaterThan(0);
    expect(container!.querySelector('.ego-mini-svg')).toBeTruthy();

    // clicking a neighbour node in the mini graph opens its agent tab
    const neighbour = Array.from(container!.querySelectorAll<SVGGElement>('.ego-node')).find((g) => g.getAttribute('data-testid') !== 'ego-node-workbuddy')!;
    expect(neighbour).toBeTruthy();
    await click(neighbour);
    expect(allTabs().some((k) => k.startsWith('agent:') && k !== 'agent:workbuddy')).toBe(true);

    await click(need('agent-detail-graph'));
    await click(need('agent-detail-timeline'));
    expect(allTabs().some((k) => k.startsWith('graph:') && k.includes('agent=workbuddy'))).toBe(true);
    expect(allTabs().some((k) => k.startsWith('timeline:') && k.includes('agent=workbuddy'))).toBe(true);
  });

  it('renders project scope stats, branch drill-down chips and member links', async () => {
    const scope = { project: 'studio' };
    await mount(<ProjectDetailView viewKey={projectViewKey(scope)} />);
    expect(need('project-detail-title').textContent).toContain('studio');
    expect(Number(need('project-kpi-conversations').textContent)).toBeGreaterThan(0);

    await click(need('project-detail-graph'));
    await click(need('project-detail-timeline'));
    expect(allTabs().some((k) => k.startsWith('graph:') && k.includes('project=studio'))).toBe(true);
    expect(allTabs().some((k) => k.startsWith('timeline:') && k.includes('project=studio'))).toBe(true);
  });

  it('opens a conversation in the same group when clicking a detail table row', async () => {
    await mount(<AgentDetailView viewKey="agent:workbuddy" />);
    const row = container!.querySelector('tr[data-conv]')!;
    const conv = row.getAttribute('data-conv')!;
    await click(row);
    expect(allTabs()).toContain(mailKey(conv));
  });

  it('pure model: projectViewKey round-trip and agentRelationSummary partner counts', () => {
    const s = { project: 'agent-bridge', branch: 'feat/gui', task: 't1' };
    expect(projectScopeFromViewKey(projectViewKey(s))).toEqual(s);
    expect(resolveView(projectViewKey(s))?.icon).toBe('folder');

    const convs = getAppState().snapshot!.conversations;
    const sum = agentRelationSummary(convs, 'workbuddy');
    expect(sum.sent).toBe(14);
    expect(sum.received).toBe(3);
    expect(sum.partners.every((p) => p.sentTo + p.receivedFrom === p.total)).toBe(true);
    expect(sum.partners.reduce((m, p) => m + p.sentTo, 0)).toBeGreaterThanOrEqual(sum.sent);
  });
});
