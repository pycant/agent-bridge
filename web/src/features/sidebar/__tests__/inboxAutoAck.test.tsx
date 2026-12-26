/**
 * Select-to-read behaviour in InboxPanel:
 * - clicking an unread HUMAN-addressed row opens it and acks it as HUMAN
 *   (dot clears, read cursor advances, editor tab opens);
 * - clicking an agent↔agent conversation never writes a HUMAN read cursor;
 * - under the Unread chip, the selected row stays in the list after auto-ack.
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMockMode } from '../../../api/client';
import { resetMockState } from '../../../api/mock';
import { actions, getAppState, resetAppStore } from '../../../core/appStore';
import { setLocale } from '../../../i18n/i18n';
import { InboxPanel, resetInboxSessionPrefs } from '../InboxPanel';
import { isUnreadForHuman, maxReadVer } from '../inboxModel';
import { resetFilterStore } from '../filterStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function settle(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 0)); });
  }
}

async function mount(node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(node); });
  await settle();
}

async function click(el: Element) {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await settle(4);
}

beforeEach(async () => {
  localStorage.clear();
  setLocale('en');
  resetMockState();
  resetFilterStore();
  resetInboxSessionPrefs();
  resetAppStore({ clearStorage: true });
  setMockMode(true);
  await act(async () => { await actions.refreshSnapshot(); });
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
});

describe('InboxPanel select-to-read (HUMAN auto-ack on selection)', () => {
  it('selecting an unread HUMAN row clears its orange dot, records HUMAN ack and opens the mail tab', async () => {
    await mount(<InboxPanel />);
    const snap = () => getAppState().snapshot!;
    const unreadTarget = snap().conversations.find((c) => isUnreadForHuman(c, snap().reads));
    expect(unreadTarget).toBeTruthy();
    const beforeMax = maxReadVer(snap().reads, unreadTarget!.conv, 'HUMAN');
    const rowSel = `[data-testid="inbox-row-${unreadTarget!.conv}"]`;
    const rowBefore = container!.querySelector(rowSel)!;
    expect(rowBefore.classList.contains('unread')).toBe(true);

    await click(rowBefore);
    expect(isUnreadForHuman(unreadTarget!, getAppState().snapshot!.reads)).toBe(false);
    expect(maxReadVer(getAppState().snapshot!.reads, unreadTarget!.conv, 'HUMAN')).toBe(unreadTarget!.latestVer);
    expect(maxReadVer(getAppState().snapshot!.reads, unreadTarget!.conv, 'HUMAN')).toBeGreaterThan(beforeMax);
    expect(container!.querySelector(rowSel)!.classList.contains('unread')).toBe(false);
    expect(getAppState().groups.some((g) => g.tabs.some((t) => t === `mail:${unreadTarget!.conv}`))).toBe(true);
  });

  it('under the Unread chip the just-opened row stays visible (marked read) until another row is chosen', async () => {
    await mount(<InboxPanel />);
    // switch to Unread chip
    const unreadChip = Array.from(container!.querySelectorAll('button')).find((b) => /Unread|未读/.test(b.textContent || '') && !/全部/.test(b.textContent || ''));
    expect(unreadChip).toBeTruthy();
    await click(unreadChip!);

    const snap = getAppState().snapshot!;
    const target = snap.conversations.find((c) => isUnreadForHuman(c, getAppState().snapshot!.reads));
    if (!target) return; // mock has no unread left — other test covers main path
    const rowSel = `[data-testid="inbox-row-${target.conv}"]`;
    expect(container!.querySelector(rowSel)).toBeTruthy();

    await click(container!.querySelector(rowSel)!);
    const rowAfter = container!.querySelector(rowSel);
    expect(rowAfter, 'selected row stays visible under Unread chip').not.toBeNull();
    expect(rowAfter!.classList.contains('unread')).toBe(false);
  });

  it('selecting an agent↔agent conversation never writes a HUMAN read cursor for it', async () => {
    await mount(<InboxPanel />);
    const snap = getAppState().snapshot!;
    const agentOnly = snap.conversations.find(
      (c) => c.status !== 'deleted' && c.from !== 'HUMAN' && !c.to.includes('HUMAN') && !c.to.includes('ALL') && maxReadVer(snap.reads, c.conv, 'HUMAN') === -1,
    );
    expect(agentOnly).toBeTruthy();
    await click(container!.querySelector(`[data-testid="inbox-row-${agentOnly!.conv}"]`)!);
    expect(maxReadVer(getAppState().snapshot!.reads, agentOnly!.conv, 'HUMAN')).toBe(-1);
  });
});
