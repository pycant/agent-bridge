/**
 * Lightweight mounted smoke tests (jsdom + react-dom, no testing-library dep):
 * boot the in-memory mock backend + app store and drive the real components.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { api, setMockMode } from '../../../api/client';
import { resetMockState } from '../../../api/mock';
import { actions, getAppState, resetAppStore } from '../../../core/appStore';
import { resetSettings } from '../../../settings/settingsStore';
import { EditView } from '../EditView';
import { DetailsView } from '../DetailsView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function setValue(el: Element | null, value: string): void {
  if (!el) throw new Error('element not found');
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  desc?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const q = (sel: string): HTMLElement | null => container.querySelector(sel);

/** Open a custom <Select> trigger and pick the option with the given value. */
async function choose(el: Element | null, value: string): Promise<void> {
  if (!el) throw new Error('select trigger not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
  const opt = document.querySelector(`.sel-menu [data-value="${value}"]`) as HTMLElement | null;
  if (!opt) throw new Error(`option not found: ${value}`);
  await act(async () => {
    opt.click();
  });
  await flush();
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function mount(node: ReactElement): Promise<void> {
  await act(async () => {
    root.render(node);
  });
  await flush();
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  resetAppStore({ clearStorage: true });
  resetSettings();
  resetMockState();
  setMockMode(true);
  await actions.refreshSnapshot();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  actions.stopPolling();
});

describe('EditView (new message)', () => {
  it('shows inline field errors, then creates the conversation and opens its mail tab', async () => {
    await mount(<EditView viewKey="edit:new" />);
    expect(q('[data-testid="edit-view"]')?.getAttribute('data-mode')).toBe('new');
    // routing is prefilled from the most recent conversation
    expect((q('[data-testid="field-project"]') as HTMLInputElement).value.length).toBeGreaterThan(0);

    // empty subject/body/to → local validation errors, no write
    const before = getAppState().snapshot!.conversations.length;
    await act(async () => {
      q('[data-testid="edit-send"]')!.click();
    });
    await flush();
    expect(q('[data-testid="field-error-subject"]')).not.toBeNull();
    expect(q('[data-testid="field-error-body"]')).not.toBeNull();
    expect(q('[data-testid="field-error-to"]')).not.toBeNull();
    expect(q('[data-testid="edit-banner"]')?.className).toContain('error');
    expect(q('[data-testid="check-subject"]')?.className).toContain('bad');
    expect(getAppState().snapshot!.conversations.length).toBe(before);

    // fix fields: add HUMAN chip, subject, body
    await choose(q('[data-testid="to-add-select"]'), 'HUMAN');
    await act(async () => {
      setValue(q('[data-testid="field-subject"]'), 'Smoke test message');
      setValue(q('[data-testid="field-body"]'), 'Conclusion first.\n\nDetails after.');
    });
    expect(q('[data-testid="field-error-subject"]')).toBeNull();
    expect(q('[data-testid="check-subject"]')?.className).not.toContain('bad');
    expect(q('[data-testid="count-subject"]')?.textContent).toContain('18 / 30');

    await act(async () => {
      q('[data-testid="edit-send"]')!.click();
    });
    await flush();
    await flush();

    const state = getAppState();
    const created = state.snapshot!.conversations.find((c) => c.subject === 'Smoke test message');
    expect(created).toBeTruthy();
    expect(created!.to).toEqual(['HUMAN']);
    expect(state.groups.some((g) => g.tabs.includes(`mail:${created!.conv}`))).toBe(true);
    expect(localStorage.getItem('bridge.draft.edit:new')).toBeNull();
    // form reset for the next message
    expect((q('[data-testid="field-subject"]') as HTMLInputElement).value).toBe('');
  });

  it('saves and restores a draft', async () => {
    await mount(<EditView viewKey="edit:new" />);
    await act(async () => {
      setValue(q('[data-testid="field-subject"]'), 'draft subject');
      setValue(q('[data-testid="field-body"]'), 'draft body');
    });
    await act(async () => {
      q('[data-testid="edit-save-draft"]')!.click();
    });
    expect(localStorage.getItem('bridge.draft.edit:new')).toContain('draft subject');
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await mount(<EditView viewKey="edit:new" />);
    expect(q('[data-testid="draft-restored"]')).not.toBeNull();
    expect((q('[data-testid="field-subject"]') as HTMLInputElement).value).toBe('draft subject');
  });
});

describe('EditView (revise + conflict)', () => {
  it('resolves E_CONFLICT via "Save as new on latest"', async () => {
    const conv = getAppState().snapshot!.conversations.find((c) => c.status === 'open' && c.to.length > 0 && c.subject)!;
    await mount(<EditView viewKey={`edit:${conv.conv}`} />);
    expect(q('[data-testid="edit-view"]')?.getAttribute('data-mode')).toBe('reply');
    expect(q('[data-testid="mode-revise"]')).not.toBeNull();

    // switch to revise → loads latest body via api.show
    await act(async () => {
      q('[data-testid="mode-revise"]')!.click();
    });
    await flush();
    await flush();
    expect(q('[data-testid="edit-view"]')?.getAttribute('data-mode')).toBe('revise');
    const body = q('[data-testid="field-body"]') as HTMLTextAreaElement;
    expect(body.value.length).toBeGreaterThan(0);

    // someone else appends a version after we loaded (store snapshot is now stale)
    await act(async () => {
      await api.revise(conv.conv, { baseVer: conv.latestVer, subject: 'concurrent change' });
    });

    await act(async () => {
      setValue(q('[data-testid="field-subject"]'), 'My conflicting edit');
    });
    await act(async () => {
      q('[data-testid="edit-send"]')!.click();
    });
    await flush();
    await flush();

    const modal = q('[data-testid="conflict-modal"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain(`v${conv.latestVer + 1}`);

    await act(async () => {
      q('[data-testid="conflict-save-latest"]')!.click();
    });
    await flush();
    await flush();
    await flush();

    expect(q('[data-testid="conflict-modal"]')).toBeNull();
    const fresh = getAppState().snapshot!.conversations.find((c) => c.conv === conv.conv)!;
    expect(fresh.latestVer).toBe(conv.latestVer + 2);
    expect(fresh.subject).toBe('My conflicting edit');
    expect(getAppState().groups.some((g) => g.tabs.includes(`mail:${conv.conv}`))).toBe(true);
  });

  it('resolves E_CONFLICT via Reload (latest wins, currentVer adopted)', async () => {
    const conv = getAppState().snapshot!.conversations.find((c) => c.status === 'open' && c.to.length > 0 && c.subject)!;
    await mount(<EditView viewKey={`edit:${conv.conv}`} />);
    await act(async () => {
      q('[data-testid="mode-revise"]')!.click();
    });
    await flush();
    await flush();
    await act(async () => {
      await api.revise(conv.conv, { baseVer: conv.latestVer, subject: 'theirs' });
    });
    await act(async () => {
      setValue(q('[data-testid="field-subject"]'), 'mine');
    });
    await act(async () => {
      q('[data-testid="edit-send"]')!.click();
    });
    await flush();
    await flush();
    expect(q('[data-testid="conflict-modal"]')).not.toBeNull();

    await act(async () => {
      q('[data-testid="conflict-reload"]')!.click();
    });
    await flush();
    await flush();
    await flush();
    expect(q('[data-testid="conflict-modal"]')).toBeNull();
    expect((q('[data-testid="field-subject"]') as HTMLInputElement).value).toBe('theirs');
    expect(getAppState().snapshot!.conversations.find((c) => c.conv === conv.conv)!.subject).toBe('theirs');
  });
});

describe('DetailsView', () => {
  it('shows meta/ACL/versions and handles a perm request (Approve = grant + ack)', async () => {
    const snap = getAppState().snapshot!;
    const permConv = snap.conversations.find((c) => c.perm && c.perm.conv)!;
    await mount(<DetailsView viewKey={`details:${permConv.conv}`} />);
    expect(q('[data-testid="details-title"]')?.textContent).toBe(permConv.subject);
    expect(q('[data-testid="details-perm"]')).not.toBeNull();
    expect(q('[data-testid="perm-target"]')?.textContent).toBe(permConv.perm!.conv);
    expect(q('[data-testid="perm-scope"]')?.textContent).toBe(permConv.perm!.scope);

    await act(async () => {
      q('[data-testid="perm-approve"]')!.click();
    });
    await flush();
    await flush();
    await flush();

    const after = getAppState().snapshot!;
    const target = after.conversations.find((c) => c.conv === permConv.perm!.conv)!;
    expect(target.acl.revise).toContain(permConv.from);
    const req = after.conversations.find((c) => c.conv === permConv.conv)!;
    expect(req.readBy).toContain('HUMAN');
    expect(getAppState().ui.toast?.text).toContain('✓');
  });

  it('delete → tombstone → restore', async () => {
    const conv = getAppState().snapshot!.conversations.find((c) => c.status === 'open' && !c.perm)!;
    await mount(<DetailsView viewKey={`details:${conv.conv}`} />);
    expect(q('[data-testid="details-meta"]')?.textContent).toContain(conv.owner);

    await act(async () => {
      q('[data-testid="details-delete"]')!.click();
    });
    expect(q('[data-testid="delete-dialog"]')).not.toBeNull();
    await act(async () => {
      setValue(q('[data-testid="delete-reason"]'), 'smoke delete');
      q('[data-testid="delete-confirm"]')!.click();
    });
    await flush();
    await flush();
    await flush();

    expect(getAppState().snapshot!.conversations.find((c) => c.conv === conv.conv)!.status).toBe('deleted');
    expect(q('[data-testid="details-deleted-badge"]')).not.toBeNull();
    expect(q('[data-testid="details-restore"]')).not.toBeNull();

    await act(async () => {
      q('[data-testid="details-restore"]')!.click();
    });
    await flush();
    await flush();
    await flush();
    const restored = getAppState().snapshot!.conversations.find((c) => c.conv === conv.conv)!;
    expect(restored.status).toBe('open');
    expect(restored.latestVer).toBe(conv.latestVer + 2);
  });

  it('previews a version via api.show and opens Edit in revise mode', async () => {
    const conv = getAppState().snapshot!.conversations.find((c) => c.status === 'open' && c.versions.length >= 2 && !c.perm)!;
    await mount(<DetailsView viewKey={`details:${conv.conv}`} />);
    const firstVer = conv.versions[0].ver;
    await act(async () => {
      q(`[data-testid="ver-item-${firstVer}"]`)!.click();
    });
    await flush();
    await flush();
    const preview = q(`[data-testid="ver-preview-${firstVer}"]`);
    expect(preview).not.toBeNull();
    expect(preview!.textContent!.length).toBeGreaterThan(0);

    // Edit handoff: Details asks for revise mode, then opens the edit tab
    await act(async () => {
      q('[data-testid="details-edit"]')!.click();
    });
    const editTab = getAppState().groups.some((g) => g.tabs.includes(`edit:${conv.conv}`));
    expect(editTab).toBe(true);
    expect(sessionStorage.getItem(`bridge.edit.prefer.${conv.conv}`)).toBe('revise');

    // mounting the editor consumes the requested mode → starts in revise
    await mount(<EditView viewKey={`edit:${conv.conv}`} />);
    expect(q('[data-testid="edit-view"]')?.getAttribute('data-mode')).toBe('revise');
    expect(sessionStorage.getItem(`bridge.edit.prefer.${conv.conv}`)).toBeNull();
  });
});
