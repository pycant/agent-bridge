import type { DataDirInfo, DataDirSetResult } from './api/types';

export interface BridgeDesktop {
  isDesktop: true;
  platform: string;
  versions: { electron: string; chrome: string };
  /** Wizard only: close the setup window. */
  close?: () => void;
  /** Native folder picker; resolves to an absolute path or '' on cancel. */
  pickFolder?: (opts?: { title?: string; defaultPath?: string }) => Promise<string>;
  /** Desktop data-folder settings (Settings → Data). */
  dataDir?: {
    get: () => Promise<DataDirInfo>;
    set: (opts: { dir: string; move?: boolean }) => Promise<DataDirSetResult>;
  };
}

declare global {
  interface Window {
    bridgeDesktop?: BridgeDesktop;
  }
}
