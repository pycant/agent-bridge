import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataDirInfo, DataDirSetResult } from '../../../api/types';
import { DataSection } from '../DataSection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const q = (sel: string): HTMLElement | null => container.querySelector(sel);

async function flush(): Promise<void> {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

async function mount(): Promise<void> {
  await act(async () => { root.render(<DataSection health={null} />); });
  await flush();
  await flush();
}

async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error('click target not found');
  await act(async () => { (el as HTMLElement).click(); });
  await flush();
}

function type(el: Element | null, value: string): void {
  if (!el) throw new Error('input not found');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function stubDesktop(infoOver: Partial<DataDirInfo> = {}, setResult: Partial<DataDirSetResult> = {}) {
  const info: DataDirInfo = {
    current: 'D:\\agent-bridge-data',
    defaultDir: 'C:\\Users\\u\\AppData\\Local\\agent-bridge\\data',
    configuredDir: 'D:\\agent-bridge-data',
    source: 'config',
    configPath: 'C:\\Users\\u\\AppData\\Local\\agent-bridge\\gui.config.json',
    exists: true,
    files: 12,
    sizeBytes: 4096,
    ...infoOver,
  };
  const get = vi.fn(async (): Promise<DataDirInfo> => info);
  const set = vi.fn(async (): Promise<DataDirSetResult> => ({ ok: true, dataDir: 'D:\\agent-data', moved: false, ...setResult }));
  const pickFolder = vi.fn(async () => 'D:\\picked-dir');
  (window as unknown as { bridgeDesktop?: unknown }).bridgeDesktop = {
    isDesktop: true,
    platform: 'win32',
    versions: { electron: '37.0.0', chrome: '138' },
    pickFolder,
    dataDir: { get, set },
  };
  return { info, get, set, pickFolder };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  delete (window as unknown as { bridgeDesktop?: unknown }).bridgeDesktop;
  vi.restoreAllMocks();
});

describe('DataSection (Settings → Data)', () => {
  it('shows the current folder, source badge and default folder from bridgeDesktop.dataDir.get', async () => {
    const { get } = stubDesktop();
    await mount();
    expect(get).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="data-current-path"]')?.textContent).toBe('D:\\agent-bridge-data');
    expect(q('[data-testid="data-config-note"]')?.textContent).toContain('gui.config.json');
    expect(q('[data-testid="data-dir-input"]')).not.toBeNull();
    expect(q('[data-testid="data-dir-pick"]')).not.toBeNull();
  });

  it('switches folder without moving when the move checkbox is unchecked', async () => {
    const { set } = stubDesktop();
    await mount();
    type(q('[data-testid="data-dir-input"]'), 'D:\\agent-data');
    await flush();
    await click(q('[data-testid="data-move-check"]')); // uncheck move
    await click(q('[data-testid="data-apply"]'));
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ dir: 'D:\\agent-data', move: false });
    expect(q('[data-testid="data-notice"]')).not.toBeNull();
  });

  it('requires a second click to confirm a move, then calls dataDir.set with move=true', async () => {
    const { set } = stubDesktop({}, { moved: true });
    await mount();
    type(q('[data-testid="data-dir-input"]'), 'D:\\agent-data');
    await flush();
    await click(q('[data-testid="data-apply"]'));
    expect(set).not.toHaveBeenCalled();
    expect(q('[data-testid="data-cancel"]')).not.toBeNull();
    await click(q('[data-testid="data-apply"]'));
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ dir: 'D:\\agent-data', move: true });
    expect(q('[data-testid="data-notice"]')).not.toBeNull();
  });

  it('validates empty / same folder locally and shows backend errors', async () => {
    const { set } = stubDesktop({}, { ok: false, error: '目标目录必须为空或尚不存在' });
    await mount();
    await click(q('[data-testid="data-apply"]'));
    expect(set).not.toHaveBeenCalled();
    expect(q('[data-testid="data-error"]')?.textContent).toContain('Enter a folder path first');
    type(q('[data-testid="data-dir-input"]'), 'D:\\Agent-Bridge-Data\\');
    await flush();
    await click(q('[data-testid="data-apply"]'));
    expect(q('[data-testid="data-error"]')?.textContent).toContain('already the current data folder');
    type(q('[data-testid="data-dir-input"]'), 'D:\\agent-data');
    await flush();
    await click(q('[data-testid="data-apply"]')); // arm confirm
    await click(q('[data-testid="data-apply"]')); // confirm
    expect(set).toHaveBeenCalledWith({ dir: 'D:\\agent-data', move: true });
    expect(q('[data-testid="data-error"]')?.textContent).toContain('目标目录必须为空或尚不存在');
  });

  it('shows read-only notice in a plain browser (no bridgeDesktop)', async () => {
    await mount();
    expect(q('[data-testid="data-desktop-only"]')).not.toBeNull();
    expect(q('[data-testid="data-dir-input"]')).toBeNull();
  });
});
