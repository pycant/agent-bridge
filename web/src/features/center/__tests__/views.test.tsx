/**
 * DOM tests for the center views (Mail / Graph / Timeline) + view registration.
 * Uses the real app store + in-memory mock backend (no network).
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, setMockMode } from '../../../api/client';
import { resetMockState } from '../../../api/mock';
import { actions, editKey, getAppState, mailKey, resetAppStore } from '../../../core/appStore';
import { clearViewRegistry, resolveView } from '../../../core/registry';
import { setLocale } from '../../../i18n/i18n';
import { GraphView, MailView, TimelineView, registerCenterViews } from '../index';
import { pickLatestConvForAgent } from '../helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(node);
  });
  await settle();
  return container;
}

function tid<T extends Element = HTMLElement>(id: string): T | null {
  return container ? (container.querySelector(`[data-testid="${id}"]`) as T | null) : null;
}

function need<T extends Element = HTMLElement>(id: string): T {
  const el = tid<T>(id);
  if (!el) throw new Error(`missing [data-testid="${id}"]`);
  return el;
}

async function click(el: Element | null): Promise<void> {
  expect(el, 'element to click').toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
  await settle();
}

function convBySuffix(suffix: string) {
  const c = getAppState().snapshot?.conversations.find((x) => x.conv.endsWith(suffix));
  if (!c) throw new Error(`no conversation ending with ${suffix}`);
  return c;
}

function normalize(s: string): string {
  return s.replace(/\s+/g, '');
}

beforeEach(async () => {
  localStorage.clear();
  setLocale('en');
  resetMockState();
  resetAppStore({ clearStorage: true });
  setMockMode(true);
  await act(async () => {
    await actions.refreshSnapshot();
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  resetMockState();
});

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

describe('registerCenterViews', () => {
  it('registers the mail: pattern plus graph and timeline, and is idempotent', () => {
    clearViewRegistry();
    registerCenterViews();

    const mail = resolveView('mail:c-1797916975523-c164');
    expect(mail).toBeTruthy();
    expect(mail!.key).toBe('mail:c-1797916975523-c164');
    expect(mail!.title).toBe('Mail · c164');
    expect(mail!.icon).toBe('mail');
    expect(mail!.render).toBe(MailView);
    expect(resolveView('mail:')).toBeNull(); // no conversation id → not a view

    const graph = resolveView('graph');
    expect(graph).toMatchObject({ key: 'graph', title: 'Graph', icon: 'graph', kind: 'builtin' });
    expect(graph!.render).toBe(GraphView);

    const timeline = resolveView('timeline');
    expect(timeline).toMatchObject({ key: 'timeline', title: 'Timeline', icon: 'timeline', kind: 'builtin' });
    expect(timeline!.render).toBe(TimelineView);

    // second call must not throw and must keep the same entries
    expect(() => registerCenterViews()).not.toThrow();
    expect(resolveView('graph')).toBe(graph);
    expect(resolveView('mail:abc-1234')!.render).toBe(MailView);
    expect(resolveView('mail:abc-1234')!.key).toBe('mail:abc-1234');
  });
});

/* ------------------------------------------------------------------ */
/* MailView                                                            */
/* ------------------------------------------------------------------ */

describe('MailView', () => {
  it('renders header meta and the first 300-char window with paging actions', async () => {
    const c = convBySuffix('c164'); // 859 chars, studio-dev → workbuddy, report, v1
    await mount(<MailView viewKey={mailKey(c.conv)} />);

    expect(need('mail-view').querySelector('.kicker')!.textContent).toBe(`${c.project} · ${c.branch} · ${c.task}`);
    expect(need('mail-view').querySelector('h1')!.textContent).toBe(c.subject);
    const meta = need('mail-view').querySelector('.mail-meta')!;
    expect(meta.textContent).toContain('studio-dev');
    expect(meta.textContent).toContain('workbuddy');
    expect(meta.textContent).toContain('report');
    expect(meta.textContent).toContain('v1 of 1');

    expect(need('mail-vstate').textContent).toBe('latest · 859 chars');
    expect(need('mail-footer').textContent).toContain('Showing 0–300 of 859 chars');
    expect(need('mail-footer').getAttribute('data-end')).toBe('300');
    expect(need('mail-body').textContent).toContain('体验复审的 5 条建议已处理');
    expect(tid('mail-load-next')).toBeTruthy();
    expect(tid('mail-load-all')).toBeTruthy();

    // kind badge uses the semantic dot class
    expect(meta.querySelector('.kdot.k-report')).toBeTruthy();
    // version button v1 is active
    expect(need('mail-ver-1').classList.contains('on')).toBe(true);
    // Diff is disabled on v1; Ack & Reply available
    expect(need<HTMLButtonElement>('mail-diff').disabled).toBe(true);
    expect(need<HTMLButtonElement>('mail-ack').disabled).toBe(false);
    expect(need<HTMLButtonElement>('mail-reply').disabled).toBe(false);
  });

  it('Load next appends the next window and Load all reveals the full text', async () => {
    const c = convBySuffix('ca9b'); // 3315 chars with inline `code` and numbered items
    const full = await api.show(c.conv, { ver: 1, range: 'full' });
    await mount(<MailView viewKey={mailKey(c.conv)} />);

    expect(need('mail-footer').getAttribute('data-end')).toBe('300');
    expect(need('mail-footer').textContent).toContain('Showing 0–300 of 3315 chars');

    await click(need('mail-load-next'));
    expect(need('mail-footer').getAttribute('data-end')).toBe('600');
    expect(need('mail-footer').textContent).toContain('Showing 0–600 of 3315 chars');
    expect(tid('mail-load-next')).toBeTruthy();

    await click(need('mail-load-all'));
    expect(need('mail-footer').getAttribute('data-end')).toBe('3315');
    expect(need('mail-footer').textContent).toContain('Showing 0–3315 of 3315 chars');
    expect(need('mail-footer').textContent).toContain('End of text');
    expect(tid('mail-load-next')).toBeNull();
    expect(tid('mail-load-all')).toBeNull();
    // the whole body is rendered (lead + paragraphs + numbered items + inline code)
    // inline `code` is rendered as <code> elements (backticks are not shown)
    expect(normalize(need('mail-body').textContent ?? '')).toBe(normalize(full.text).replace(/`/g, ''));
    expect(need('mail-body').querySelector('p.lead')).toBeTruthy();
    expect(need('mail-body').querySelector('.item .num')).toBeTruthy();
    expect(need('mail-body').querySelector('code')).toBeTruthy();
  });

  it('short conversations show the full text without Load next / Load all', async () => {
    const c = convBySuffix('4069'); // 191 chars, question, addressed to studio-dev + HUMAN
    await mount(<MailView viewKey={mailKey(c.conv)} />);
    expect(need('mail-footer').textContent).toContain('Showing 0–191 of 191 chars');
    expect(tid('mail-load-next')).toBeNull();
    expect(tid('mail-load-all')).toBeNull();
    expect(need('mail-body').textContent).toContain('Request revise access');
    expect(need('mail-view').querySelector('.kdot.k-question')).toBeTruthy();
  });

  it('switches versions, disables Diff on v1 and toggles the inline diff panel', async () => {
    const c = convBySuffix('734e'); // v1..v3
    await mount(<MailView viewKey={mailKey(c.conv)} />);

    expect(need('mail-vstate').textContent).toBe('latest · 42 chars');
    expect(need('mail-body').textContent).toContain('manager 补充 v3');
    expect(tid('mail-ver-1')).toBeTruthy();
    expect(tid('mail-ver-2')).toBeTruthy();
    expect(need('mail-ver-3').classList.contains('on')).toBe(true);
    expect(need<HTMLButtonElement>('mail-diff').disabled).toBe(false);

    // open diff v2 → v3
    await click(need('mail-diff'));
    const panel = need('mail-diff-panel');
    expect(panel.textContent).toContain('Compare v2 → v3');
    expect(panel.textContent).toContain('- 结论：reviewer 校对后的 v2。');
    expect(panel.textContent).toContain('+ 结论：manager 补充 v3。');
    expect(panel.querySelector('.dl.del')).toBeTruthy();
    expect(panel.querySelector('.dl.add')).toBeTruthy();

    // toggle closed
    await click(need('mail-diff'));
    expect(tid('mail-diff-panel')).toBeNull();

    // switch to the oldest version
    await click(need('mail-ver-1'));
    expect(need('mail-ver-1').classList.contains('on')).toBe(true);
    expect(need('mail-ver-3').classList.contains('on')).toBe(false);
    expect(need('mail-vstate').textContent).toBe('v1 of 3 · 20 chars');
    expect(need('mail-body').textContent).toContain('接口读完了');
    expect(need<HTMLButtonElement>('mail-diff').disabled).toBe(true);
    expect(need('mail-footer').textContent).toContain('Showing 0–20 of 20 chars');

    // back to latest
    await click(need('mail-ver-3'));
    expect(need('mail-vstate').textContent).toBe('latest · 42 chars');
    expect(need('mail-body').textContent).toContain('manager 补充 v3');
  });

  it('Ack posts as HUMAN, refreshes the snapshot and flips to the Acked state', async () => {
    const c = convBySuffix('c164');
    await mount(<MailView viewKey={mailKey(c.conv)} />);
    expect(need('mail-ack').textContent).toBe('Ack');
    expect(convBySuffix('c164').readBy).not.toContain('HUMAN');

    await click(need('mail-ack'));

    const state = getAppState();
    expect(state.snapshot!.conversations.find((x) => x.conv === c.conv)!.readBy).toContain('HUMAN');
    expect(state.ui.toast?.text).toBe('Acknowledged');
    expect(state.ui.toast?.kind).toBe('ok');
    expect(need('mail-ack').textContent).toBe('Acked');
    expect(need<HTMLButtonElement>('mail-ack').disabled).toBe(true);
  });

  it('Reply opens edit:<conv> in the same group as the mail tab', async () => {
    const a = convBySuffix('c164');
    const b = convBySuffix('4069');
    act(() => {
      actions.openView(mailKey(a.conv), { gid: 'g1' });
      actions.openView('graph', { gid: 'g1', split: true }); // g2: [graph]
      actions.openView(mailKey(b.conv), { gid: 'g2' }); // g2: [graph, mail:b]
    });
    await mount(<MailView viewKey={mailKey(b.conv)} />);
    await click(need('mail-reply'));

    const st = getAppState();
    expect(st.groups.map((g) => g.id)).toEqual(['g1', 'g2']);
    const g2 = st.groups.find((g) => g.id === 'g2')!;
    expect(g2.tabs).toEqual(['graph', mailKey(b.conv), editKey(b.conv)]);
    expect(g2.active).toBe(editKey(b.conv));
    expect(st.activeGid).toBe('g2');
  });

  it('shows a deleted banner for tombstones', async () => {
    const c = convBySuffix('c164');
    await act(async () => {
      await api.remove(c.conv, c.latestVer, 'cleanup');
      await actions.refreshSnapshot();
    });
    await mount(<MailView viewKey={mailKey(c.conv)} />);

    const banner = need('mail-deleted-banner');
    expect(banner.textContent).toContain('Deleted');
    expect(need('mail-body').textContent).toContain('(deleted: cleanup)');
    expect(need<HTMLButtonElement>('mail-ack').disabled).toBe(true);
    expect(need('mail-vstate').textContent).toBe('latest · 18 chars');
    expect(need('mail-ver-2').classList.contains('on')).toBe(true); // v1 + the delete tombstone
    expect(tid('mail-ver-3')).toBeNull();
  });

  it('handles missing conversations and a missing snapshot', async () => {
    await mount(<MailView viewKey="mail:c-does-not-exist" />);
    expect(need('mail-not-found').textContent).toContain('c-does-not-exist');
    expect(tid('mail-body')).toBeNull();

    await act(async () => {
      root!.unmount();
    });
    root = null;
    container!.remove();
    container = null;

    resetAppStore({ clearStorage: true });
    await mount(<MailView viewKey={mailKey('c-1797916975523-c164')} />);
    expect(tid('mail-loading')).toBeTruthy();
    expect(tid('mail-body')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* GraphView                                                           */
/* ------------------------------------------------------------------ */

describe('GraphView', () => {
  it('renders HUMAN + agents as nodes and aggregated edges from the snapshot', async () => {
    await mount(<GraphView viewKey="graph" />);

    const nodes = container!.querySelectorAll('.gnode');
    expect(nodes).toHaveLength(10);
    expect(tid('graph-node-HUMAN')).toBeTruthy();
    expect(tid('graph-node-studio-dev')).toBeTruthy();
    expect(tid('graph-node-workbuddy')).toBeTruthy();
    expect(tid('graph-node-probe-x')).toBeNull(); // retired, no conversations

    // default selection: first builder (studio-dev) gets the dashed ring + "selected" sub-label
    const dev = need('graph-node-studio-dev');
    expect(dev.classList.contains('selected')).toBe(true);
    expect(dev.querySelector('.gnode-ring')).toBeTruthy();
    expect(dev.querySelectorAll('text')[1].textContent).toBe('studio-dev');
    expect(dev.querySelectorAll('text')[2].textContent).toBe('builder · selected');
    expect(dev.querySelector('circle')!.getAttribute('stroke')).toBe('var(--accent)');
    expect(dev.querySelector('title')!.textContent).toContain('studio-dev · builder · 4 sent · 7 received');
    expect(need('graph-node-workbuddy').querySelector('title')!.textContent).toContain('14 sent · 3 received');

    // edges: 13 ordered pairs; the strongest (5) is accent with a count bubble
    const lines = container!.querySelectorAll('[data-testid="graph-edges"] line');
    expect(lines).toHaveLength(13);
    const strong = Array.from(lines).filter((l) => l.getAttribute('stroke') === 'var(--accent)' && Number(l.getAttribute('stroke-width')) > 4);
    expect(strong).toHaveLength(1);
    const bubbles = Array.from(container!.querySelectorAll('svg g[aria-hidden="true"] text')).map((t) => t.textContent);
    expect(bubbles).toContain('5');
    expect(bubbles).toContain('3');
    expect(bubbles.filter((t) => t === '2').length).toBe(4);

    // toolbar + legend
    expect(need('graph-layout-toggle').textContent).toBe('Layout: force');
    expect(need('graph-unread-toggle').textContent).toBe('Unread only');
    expect(need('graph-unread-toggle').getAttribute('aria-pressed')).toBe('false');
    expect(need('graph-legend').textContent).toContain('Node size = conversations');
    expect(container!.querySelector('.view-head h2')!.textContent).toBe('Relationship');
  });

  it('clicking a node opens its latest conversation in the group to the right (and only focuses it again)', async () => {
    act(() => {
      actions.openView('graph', { gid: 'g1' });
    });
    await mount(<GraphView viewKey="graph" />);

    const humanConv = pickLatestConvForAgent(getAppState().snapshot, 'HUMAN')!;
    await click(need('graph-node-HUMAN'));

    let st = getAppState();
    expect(st.groups.map((g) => g.id)).toEqual(['g1', 'g2']);
    expect(st.groups[1].tabs).toEqual([mailKey(humanConv.conv)]);
    expect(st.groups[1].active).toBe(mailKey(humanConv.conv));
    expect(st.activeGid).toBe('g2');
    expect(need('graph-node-HUMAN').classList.contains('selected')).toBe(true);
    expect(need('graph-node-HUMAN').querySelectorAll('text')[2].textContent).toBe('you · selected');

    // clicking again focuses the existing tab — never duplicates
    await click(need('graph-node-HUMAN'));
    st = getAppState();
    expect(st.groups).toHaveLength(2);
    expect(st.groups[1].tabs).toEqual([mailKey(humanConv.conv)]);

    // another node opens beside in the same right-hand group
    const devConv = pickLatestConvForAgent(st.snapshot, 'studio-dev')!;
    await click(need('graph-node-studio-dev'));
    st = getAppState();
    expect(st.groups[1].tabs).toEqual([mailKey(humanConv.conv), mailKey(devConv.conv)]);
    expect(st.groups[1].active).toBe(mailKey(devConv.conv));
    expect(st.groups[0].tabs).toEqual(['graph']);
  });

  it('toggles between force and circle layouts', async () => {
    await mount(<GraphView viewKey="graph" />);
    const transform = () => need('graph-node-studio-dev').getAttribute('transform');
    const force = transform();
    expect(force).toMatch(/^translate\(/);

    await click(need('graph-layout-toggle'));
    expect(need('graph-layout-toggle').textContent).toBe('Layout: circle');
    expect(transform()).not.toBe(force);
    // first node (HUMAN) sits at the top of the ellipse in circle mode
    expect(need('graph-node-HUMAN').getAttribute('transform')).toBe('translate(380,70)');

    await click(need('graph-layout-toggle'));
    expect(need('graph-layout-toggle').textContent).toBe('Layout: force');
    expect(transform()).toBe(force);
  });

  it('Unread only filters the counted conversations and highlights the button', async () => {
    await mount(<GraphView viewKey="graph" />);
    expect(container!.querySelectorAll('[data-testid="graph-edges"] line')).toHaveLength(13);

    await click(need('graph-unread-toggle'));
    expect(need('graph-unread-toggle').getAttribute('aria-pressed')).toBe('true');
    expect(need('graph-unread-toggle').classList.contains('on')).toBe(true);
    expect(container!.querySelectorAll('[data-testid="graph-edges"] line')).toHaveLength(10);
    // only unread conversations are counted → strongest edge drops from 5 to 3
    const bubbles = Array.from(container!.querySelectorAll('svg g[aria-hidden="true"] text')).map((t) => t.textContent);
    expect(bubbles).not.toContain('5');
    expect(bubbles).toContain('3');

    await click(need('graph-unread-toggle'));
    expect(need('graph-unread-toggle').getAttribute('aria-pressed')).toBe('false');
    expect(container!.querySelectorAll('[data-testid="graph-edges"] line')).toHaveLength(13);
  });

  it('shows a waiting state before the snapshot arrives', async () => {
    resetAppStore({ clearStorage: true });
    await mount(<GraphView viewKey="graph" />);
    expect(need('graph-empty').textContent).toContain('Waiting for the snapshot');
    expect(tid('graph-canvas')).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* TimelineView                                                        */
/* ------------------------------------------------------------------ */

describe('TimelineView', () => {
  it('renders lanes, version points, reply links, ticks and legend', async () => {
    await mount(<TimelineView viewKey="timeline" />);

    expect(container!.querySelector('.view-head h2')!.textContent).toBe('Timeline');
    const lanes = Array.from(container!.querySelectorAll('[data-testid^="timeline-lane-"]')).map((el) => el.getAttribute('data-testid'));
    expect(lanes).toEqual(['timeline-lane-main', 'timeline-lane-studio-dev', 'timeline-lane-studio-review', 'timeline-lane-workbuddy']);

    const points = container!.querySelectorAll('.tpoint');
    expect(points).toHaveLength(23);
    const c = convBySuffix('734e');
    const v3 = need('timeline-point-734e-3');
    expect(v3.getAttribute('data-conv')).toBe(c.conv);
    expect(v3.getAttribute('data-ver')).toBe('3');
    expect(v3.getAttribute('data-type')).toBe('revise');
    expect(v3.querySelector('title')!.textContent).toContain('v3 · revise · main ·');
    expect(need('timeline-point-734e-1').getAttribute('data-type')).toBe('create');
    expect(need('timeline-point-4069-1').querySelector('title')!.textContent).toContain('· v1 · create · studio-review ·');

    // precise geometry: primary lane line aligns with row-0 points
    const laneMain = need('timeline-lane-main');
    expect(laneMain.querySelector('.tl-lane-name')!.textContent).toBe('main');
    expect(laneMain.querySelector('.tl-lane-role')!.textContent).toBe('lead');

    // reply links (7 replyTo chains; 4069 → 734e is the dashed perm-request link)
    expect(container!.querySelectorAll('[data-testid^="timeline-link-"]')).toHaveLength(7);
    const permLink = need('timeline-link-4069-734e');
    expect(permLink.getAttribute('stroke-dasharray')).toBe('3 5');
    expect(need('timeline-link-25ab-c164').getAttribute('stroke-dasharray')).toBeNull();

    // 6 time ticks (HH:mm)
    const ticks = Array.from(container!.querySelectorAll('svg > g[aria-hidden="true"] text')).map((t) => t.textContent ?? '');
    expect(ticks).toHaveLength(6);
    for (const tk of ticks) expect(tk).toMatch(/^\d{2}:\d{2}$/);

    expect(need('timeline-legend').textContent).toContain('create');
    expect(need('timeline-legend').textContent).toContain('task');
  });

  it('clicking a point opens its conversation beside the timeline (and re-focuses existing tabs)', async () => {
    act(() => {
      actions.openView('timeline', { gid: 'g1' });
    });
    await mount(<TimelineView viewKey="timeline" />);
    const c = convBySuffix('734e');

    await click(need('timeline-point-734e-1'));
    let st = getAppState();
    expect(st.groups.map((g) => g.id)).toEqual(['g1', 'g2']);
    expect(st.groups[1].tabs).toEqual([mailKey(c.conv)]);
    expect(st.activeGid).toBe('g2');
    expect(st.groups[0].tabs).toEqual(['timeline']);
    expect(need('timeline-point-734e-1').classList.contains('sel')).toBe(true);

    // a later version point of the same conversation only focuses the existing tab
    await click(need('timeline-point-734e-3'));
    st = getAppState();
    expect(st.groups).toHaveLength(2);
    expect(st.groups[1].tabs).toEqual([mailKey(c.conv)]);
    expect(st.groups[1].active).toBe(mailKey(c.conv));
    expect(need('timeline-point-734e-3').classList.contains('sel')).toBe(true);
    expect(need('timeline-point-734e-1').classList.contains('sel')).toBe(false);
  });

  it('Latest zooms onto the newest event; Fit width resets the viewBox', async () => {
    await mount(<TimelineView viewKey="timeline" />);
    const svg = () => need('timeline-canvas').querySelector('svg')!;
    expect(svg().getAttribute('data-viewbox')).toBe('0 0 760 520');
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(true);

    await click(need('timeline-latest'));
    const zoomed = svg().getAttribute('data-viewbox')!;
    expect(zoomed).not.toBe('0 0 760 520');
    const [x, y, w, h] = zoomed.split(' ').map(Number);
    expect(w).toBeCloseTo(760 / 1.8, 0);
    expect(h).toBeCloseTo(520 / 1.8, 0);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + w).toBeLessThanOrEqual(760);
    expect(y + h).toBeLessThanOrEqual(520);
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(false);
    // the newest event (bf50 create at 08:47:30Z) is selected
    expect(need('timeline-point-bf50-1').classList.contains('sel')).toBe(true);

    await click(need('timeline-fit'));
    expect(svg().getAttribute('data-viewbox')).toBe('0 0 760 520');
    expect(need<HTMLButtonElement>('timeline-fit').disabled).toBe(true);
  });

  it('shows a waiting state before the snapshot arrives', async () => {
    resetAppStore({ clearStorage: true });
    await mount(<TimelineView viewKey="timeline" />);
    expect(need('timeline-empty').textContent).toContain('Waiting for the snapshot');
    expect(tid('timeline-canvas')).toBeNull();
  });
});
