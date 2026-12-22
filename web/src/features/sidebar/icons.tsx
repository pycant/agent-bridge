/**
 * Inline SVG icons for the sidebar panels + expanded sidebar views.
 * Paths are ported from docs/gui/mockup.html (linear icons, no emoji).
 */

import type { ReactNode } from 'react';
import type { IconName } from '../../api/types';

interface SvgProps {
  className?: string;
  size?: number;
}

function Svg({ children, className, size, viewBox = '0 0 16 16' }: SvgProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg
      viewBox={viewBox}
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  );
}

/** View icon by registry `IconName` (tabs / Views panel rows). */
export function Icon({ name, className, size }: { name: IconName | string } & SvgProps) {
  switch (name) {
    case 'mail':
      return (
        <Svg className={className} size={size}>
          <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
          <path d="M2.5 4.5L8 8.7l5.5-4.2" strokeLinecap="round" />
        </Svg>
      );
    case 'edit':
      return (
        <Svg className={className} size={size}>
          <path d="M10.8 2.6l2.6 2.6L6 12.6 3 13.4l.8-3z" strokeLinejoin="round" />
        </Svg>
      );
    case 'graph':
      return (
        <Svg className={className} size={size}>
          <circle cx="4" cy="5" r="1.8" />
          <circle cx="12" cy="4" r="1.8" />
          <circle cx="8" cy="12" r="1.8" />
          <path d="M5.6 5.7l4.8-.9M4.8 6.6l2.4 3.8M11 5.7l-2.2 4.8" strokeLinecap="round" />
        </Svg>
      );
    case 'timeline':
      return (
        <Svg className={className} size={size}>
          <path d="M3 3v10M3 6h6a2 2 0 0 1 2 2v3" strokeLinecap="round" />
          <circle cx="3" cy="6" r="1.6" fill="currentColor" />
          <circle cx="11" cy="11" r="1.6" fill="currentColor" />
        </Svg>
      );
    case 'details':
      return (
        <Svg className={className} size={size}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 7.2v3.4M8 5.2v.2" strokeLinecap="round" />
        </Svg>
      );
    case 'folder':
      return (
        <Svg className={className} size={size}>
          <path
            d="M2 5.2A1.3 1.3 0 0 1 3.3 4h2.6l1.2 1.4h5.6A1.3 1.3 0 0 1 14 6.7v5.1a1.3 1.3 0 0 1-1.3 1.2H3.3A1.3 1.3 0 0 1 2 11.8z"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'funnel':
      return (
        <Svg className={className} size={size}>
          <path d="M2.4 3.4h11.2l-4.2 5.2v4.1l-2.8 1.3V8.6z" strokeWidth="1.2" strokeLinejoin="round" />
        </Svg>
      );
    case 'people':
      return (
        <Svg className={className} size={size}>
          <circle cx="6" cy="6" r="2" />
          <path d="M2.4 12.8c.3-2 1.8-3.1 3.6-3.1s3.3 1.1 3.6 3.1" strokeLinecap="round" />
          <circle cx="11.4" cy="5.6" r="1.6" />
          <path d="M11 10c1.5.1 2.7 1.2 3.1 2.9" strokeLinecap="round" />
        </Svg>
      );
    case 'plug':
      return (
        <Svg className={className} size={size}>
          <path d="M6 2.5v3M10 2.5v3M4 5.5h8v2a4 4 0 0 1-3.2 3.9V13h-1.6v-3.1A4 4 0 0 1 4 7.5z" strokeLinejoin="round" />
        </Svg>
      );
    case 'custom':
    default:
      return (
        <Svg className={className} size={size}>
          <path d="M8 2.2l1.7 3.6 3.9.5-2.9 2.7.7 3.9L8 11.1 4.6 12.9l.7-3.9L2.4 6.3l3.9-.5z" strokeWidth="1.2" strokeLinejoin="round" />
        </Svg>
      );
  }
}

/** ⤢ "open as a tab view" (expand button in panel headers). */
export function ExpandIcon({ className }: SvgProps) {
  return (
    <Svg className={className}>
      <path d="M9.5 2.5h4v4M13.5 2.5L8.8 7.2M6.5 13.5h-4v-4M2.5 13.5l4.7-4.7" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Gear (Candidate ranking settings shortcut). */
export function GearIcon({ className }: SvgProps) {
  return (
    <Svg className={className} viewBox="0 0 24 24">
      <g strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </g>
    </Svg>
  );
}

/** Checkmark drawn inside `.chk` boxes. */
export function CheckIcon() {
  return (
    <svg viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">
      <path d="M2 5.2l2 2 4-4.4" stroke="var(--accent-ink)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Small 10×10 chevron (project tree caret, select-like). */
export function ChevronIcon({ open = true, className }: { open?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false" className={className} style={open ? undefined : { transform: 'rotate(-90deg)' }}>
      <path d="M2 3.5l3 3 3-3" stroke="currentColor" strokeLinecap="round" />
    </svg>
  );
}

/** Decorative list icon for the Inbox panel header (not interactive). */
export function ListGlyph({ className }: SvgProps) {
  return (
    <Svg className={className}>
      <path d="M2.5 4.5h11M4.5 8h9M6.5 11.5h7" strokeLinecap="round" />
    </Svg>
  );
}
