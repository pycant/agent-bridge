/**
 * View picker popover opened from the tab strip `+` / split buttons (mockup
 * `.view-menu`). Lists built-in views, plugin views (`plugin:<id>:<key>`) and
 * saved views (`custom:<id>`) grouped into sections. Closes on outside click /
 * Escape; positioned within the viewport.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { IconName } from '../api/types';
import { useLocale } from '../i18n/i18n';
import { ViewIcon } from './icons';

export interface ViewMenuItem {
  key: string;
  title: string;
  icon: IconName;
  desc?: string;
  tag?: 'plugin' | 'saved';
}

export interface ViewMenuSection {
  label: string;
  items: ViewMenuItem[];
}

export interface ViewMenuProps {
  x: number;
  y: number;
  mode: 'open' | 'split';
  sections: ViewMenuSection[];
  onPick: (key: string) => void;
  onClose: () => void;
}

export function ViewMenu({ x, y, mode, sections, onPick, onClose }: ViewMenuProps) {
  const { t } = useLocale();
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x, y });
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /* keep the menu inside the viewport */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const maxX = Math.max(4, (window.innerWidth || 1280) - r.width - 8);
    const maxY = Math.max(4, (window.innerHeight || 800) - r.height - 8);
    const nx = Math.max(6, Math.min(x, maxX));
    const ny = Math.max(6, Math.min(y, maxY));
    setPos((prev) => (prev.x === nx && prev.y === ny ? prev : { x: nx, y: ny }));
  }, [x, y, sections]);

  /* outside click + Escape */
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (ref.current && target && typeof target.closest === 'function' && ref.current.contains(target)) return;
      if (target && typeof target.closest === 'function' && target.closest('[data-view-menu-anchor]')) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div ref={ref} className="view-menu" role="menu" style={{ left: pos.x, top: pos.y }}>
      <div className="vm-head">{mode === 'split' ? t('views.splitHint') : t('views.openHint')}</div>
      {sections.map((section, i) => (
        <div key={section.label} role="group" aria-label={section.label}>
          {i > 0 ? <div className="vm-group" /> : null}
          <div className="vm-head">{section.label}</div>
          {section.items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              data-key={item.key}
              title={item.desc || item.title}
              onClick={() => onPick(item.key)}
            >
              <ViewIcon name={item.icon} />
              <span className="vm-title">{item.title}</span>
              {item.tag ? <small>{item.tag === 'plugin' ? t('views.pluginTag') : t('views.savedTag')}</small> : null}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
