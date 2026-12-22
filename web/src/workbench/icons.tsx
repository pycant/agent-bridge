/**
 * Inline line icons for the workbench shell (docs/gui/mockup.html `ICONS` map).
 * All icons inherit `currentColor` so CSS controls size/colour per container
 * (`.vtab .ti svg`, `.abtn svg`, `.icon-btn svg`, …). No emoji, no external assets.
 */

import type { IconName } from '../api/types';

export const ICON_NAMES: IconName[] = ['mail', 'graph', 'timeline', 'edit', 'details', 'folder', 'funnel', 'people', 'plug', 'custom'];

export function isIconName(value: unknown): value is IconName {
  return typeof value === 'string' && (ICON_NAMES as string[]).includes(value);
}

const P = { stroke: 'currentColor', fill: 'none' } as const;

/** 16×16 view icons keyed by registry `IconName`. */
export function ViewIcon({ name }: { name: IconName | string }) {
  const icon = isIconName(name) ? name : 'custom';
  switch (icon) {
    case 'mail':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <rect x="2" y="3.5" width="12" height="9" rx="1.5" stroke="currentColor" />
          <path d="M2.5 4.5L8 8.7l5.5-4.2" stroke="currentColor" strokeLinecap="round" />
        </svg>
      );
    case 'graph':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <circle cx="4" cy="5" r="1.8" stroke="currentColor" />
          <circle cx="12" cy="4" r="1.8" stroke="currentColor" />
          <circle cx="8" cy="12" r="1.8" stroke="currentColor" />
          <path d="M5.6 5.7l4.8-.9M4.8 6.6l2.4 3.8M11 5.7l-2.2 4.8" stroke="currentColor" strokeLinecap="round" />
        </svg>
      );
    case 'timeline':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path d="M3 3v10M3 6h6a2 2 0 0 1 2 2v3" stroke="currentColor" strokeLinecap="round" />
          <circle cx="3" cy="6" r="1.6" fill="currentColor" />
          <circle cx="11" cy="11" r="1.6" fill="currentColor" />
        </svg>
      );
    case 'edit':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path d="M10.8 2.6l2.6 2.6L6 12.6 3 13.4l.8-3z" stroke="currentColor" strokeLinejoin="round" />
        </svg>
      );
    case 'details':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" />
          <path d="M8 7.2v3.4M8 5.2v.2" stroke="currentColor" strokeLinecap="round" />
        </svg>
      );
    case 'folder':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path
            d="M2 5.2A1.3 1.3 0 0 1 3.3 4h2.6l1.2 1.4h5.6A1.3 1.3 0 0 1 14 6.7v5.1a1.3 1.3 0 0 1-1.3 1.2H3.3A1.3 1.3 0 0 1 2 11.8z"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'funnel':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path d="M2.4 3.4h11.2l-4.2 5.2v4.1l-2.8 1.3V8.6z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
      );
    case 'people':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <circle cx="6" cy="6" r="2" stroke="currentColor" strokeWidth="1.2" />
          <path d="M2.4 12.8c.3-2 1.8-3.1 3.6-3.1s3.3 1.1 3.6 3.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="11.4" cy="5.6" r="1.6" stroke="currentColor" strokeWidth="1.2" />
          <path d="M11 10c1.5.1 2.7 1.2 3.1 2.9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );
    case 'plug':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path
            d="M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-3.2 3.9V13h-1.6v-3.1A4 4 0 0 1 4 7.5z"
            stroke="currentColor"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <path d="M8 2.2l1.7 3.8 4.1.5-3 2.8.8 4.1L8 11.4l-3.6 2 .8-4.1-3-2.8 4.1-.5z" stroke="currentColor" strokeLinejoin="round" />
        </svg>
      );
  }
}

export type UiIconName =
  | 'search'
  | 'gear'
  | 'theme'
  | 'plus'
  | 'chevron'
  | 'split'
  | 'inbox'
  | 'projects'
  | 'candidates'
  | 'agents'
  | 'plugins'
  | 'views';

/** Shell chrome icons (topbar / activity bar / tab strip), copied from the mockup markup. */
export function UiIcon({ name }: { name: UiIconName }) {
  switch (name) {
    case 'search':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <circle cx="7" cy="7" r="4.2" stroke="currentColor" />
          <path d="M10.2 10.2L13.5 13.5" stroke="currentColor" strokeLinecap="round" />
        </svg>
      );
    case 'gear':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    case 'theme':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" stroke="currentColor" />
          <path d="M8 2.4a5.6 5.6 0 0 1 0 11.2z" fill="currentColor" />
        </svg>
      );
    case 'plus':
      return (
        <svg viewBox="0 0 12 12" {...P} aria-hidden="true">
          <path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'chevron':
      return (
        <svg viewBox="0 0 10 10" {...P} aria-hidden="true">
          <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeLinecap="round" />
        </svg>
      );
    case 'split':
      return (
        <svg viewBox="0 0 16 16" {...P} aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" />
          <path d="M8 3v10" stroke="currentColor" />
        </svg>
      );
    case 'inbox':
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <path d="M3 11.2l2.1-5.7h9.8L17 11.2v3.8H3z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M3 11.2h4l1 2.1h4l1-2.1h4" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'projects':
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <path
            d="M2.8 6.2A1.7 1.7 0 0 1 4.5 4.5h3.2l1.6 1.8h6.2a1.7 1.7 0 0 1 1.7 1.7v6.3a1.7 1.7 0 0 1-1.7 1.7H4.5a1.7 1.7 0 0 1-1.7-1.7z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'candidates':
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <path d="M3.4 4h13.2l-5 6.3v5.2l-3.2 1.5v-6.7z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'agents':
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <circle cx="7.4" cy="7.6" r="2.4" stroke="currentColor" strokeWidth="1.4" />
          <path d="M2.8 16c.4-2.5 2.2-3.9 4.6-3.9s4.2 1.4 4.6 3.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="14" cy="7" r="1.9" stroke="currentColor" strokeWidth="1.4" />
          <path d="M13.4 12.3c1.9.2 3.4 1.5 3.9 3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    case 'plugins':
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <path d="M8 3v3.6M12 3v3.6M5.2 6.6h9.6v2.2a4.6 4.6 0 0 1-3.7 4.5V16h-2.2v-2.7A4.6 4.6 0 0 1 5.2 8.8z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'views':
    default:
      return (
        <svg viewBox="0 0 20 20" {...P} aria-hidden="true">
          <rect x="3.2" y="3.2" width="5.6" height="5.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="11.2" y="3.2" width="5.6" height="5.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="3.2" y="11.2" width="5.6" height="5.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="11.2" y="11.2" width="5.6" height="5.6" rx="1.3" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      );
  }
}

/** Brand mark (topbar) — same paths as the mockup. */
export function BrandMark() {
  return (
    <svg width="13" height="13" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path d="M2 4.5h10M2 9.5h10" stroke="var(--accent-ink)" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="3" cy="4.5" r="1.6" fill="var(--accent-ink)" />
      <circle cx="11" cy="9.5" r="1.6" fill="var(--accent-ink)" />
    </svg>
  );
}
