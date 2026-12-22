/**
 * Select — custom dropdown replacing the native <select>.
 *
 * Why: the OS-rendered <select> popup cannot be styled (square corners, opaque,
 * OS highlight colour, and the native arrow doubled up with our chevron icon).
 * This component renders the trigger in place (same class hooks as before) and
 * the option list in a portal on <body> with a rounded, frosted popup.
 *
 * Behaviour: click / Enter / Space toggles; ArrowUp/Down/Home/End move the
 * active option; Enter/Space picks it; Esc closes (keeps focus on the trigger);
 * clicking outside or scrolling the page closes the list.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import './select.css';

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** aria-label of the trigger (and the listbox). */
  ariaLabel?: string;
  title?: string;
  id?: string;
  /** data-testid for the trigger button. */
  testId?: string;
  /** Extra data-* attributes for the trigger button. */
  dataAttrs?: Record<string, string>;
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
  /** Shown when `value` matches no option (otherwise the raw value is shown). */
  placeholder?: ReactNode;
}

interface MenuPos {
  left: number;
  top?: number;
  bottom?: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
}

export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  title,
  id,
  testId,
  dataAttrs,
  className,
  menuClassName,
  disabled,
  placeholder,
}: SelectProps) {
  const autoId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<MenuPos | null>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const label: ReactNode = selected ? selected.label : placeholder !== undefined ? placeholder : value;

  const computePos = useCallback((): MenuPos => {
    const el = triggerRef.current;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    if (!el) return { left: 8, top: 8, minWidth: 132, maxWidth: 320, maxHeight: 240 };
    const r = el.getBoundingClientRect();
    const minW = Math.min(Math.max(Math.round(r.width), 132), vw - 16);
    const maxW = Math.min(Math.max(minW, 320), vw - 16);
    const left = Math.max(8, Math.min(r.left, vw - minW - 8));
    const below = vh - r.bottom - 8;
    const above = r.top - 8;
    const estFull = Math.min(300, options.length * 29 + 12);
    const openUp = below < Math.min(estFull, 150) && above > below;
    if (openUp) {
      return { left, bottom: vh - r.top + 4, minWidth: minW, maxWidth: maxW, maxHeight: Math.max(80, Math.min(300, above)) };
    }
    return { left, top: r.bottom + 4, minWidth: minW, maxWidth: maxW, maxHeight: Math.max(80, Math.min(300, below)) };
  }, [options.length]);

  const focusableIndex = useCallback(
    (from: number, dir: 1 | -1): number => {
      const n = options.length;
      if (n === 0) return -1;
      let i = from;
      for (let step = 0; step < n; step++) {
        i = (i + dir + n) % n;
        if (!options[i]?.disabled) return i;
      }
      return from;
    },
    [options],
  );

  const openMenu = useCallback(
    (focus: 'selected' | 'first' | 'last') => {
      if (disabled || options.length === 0) return;
      let start = selectedIndex >= 0 ? selectedIndex : -1;
      if (focus === 'last') start = focusableIndex(0, -1);
      else if (focus === 'first' || start < 0 || options[start]?.disabled) start = focusableIndex(start < 0 ? options.length - 1 : start, 1);
      setActive(start);
      setPos(computePos());
      setOpen(true);
    },
    [computePos, disabled, focusableIndex, options, selectedIndex],
  );

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const pick = useCallback(
    (idx: number) => {
      const opt = options[idx];
      if (!opt || opt.disabled) return;
      if (opt.value !== value) onChange(opt.value);
      close(true);
    },
    [close, onChange, options, value],
  );

  // keep the popup anchored while open
  useLayoutEffect(() => {
    if (open) setPos(computePos());
    else setPos(null);
  }, [open, computePos]);

  // global listeners while open
  useEffect(() => {
    if (!open) return undefined;
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && triggerRef.current?.contains(t)) return;
      if (t && menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
        return;
      }
      if (e.key === 'Tab') {
        setOpen(false);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((i) => focusableIndex(i, 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((i) => focusableIndex(i, -1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActive(focusableIndex(options.length - 1, 1));
      } else if (e.key === 'End') {
        e.preventDefault();
        setActive(focusableIndex(0, -1));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setActive((i) => {
          pick(i);
          return i;
        });
      }
    };
    const onScroll = (e: Event) => {
      const t = e.target as Node | null;
      if (t && menuRef.current && (t === menuRef.current || menuRef.current.contains(t))) return;
      setPos(computePos());
    };
    const onResize = () => setPos(computePos());
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [close, computePos, focusableIndex, open, options.length, pick]);

  // keep the active option visible
  useEffect(() => {
    if (!open || !menuRef.current) return;
    const el = menuRef.current.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const listId = `${autoId}-list`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        data-testid={testId}
        {...dataAttrs}
        className={`sel${className ? ` ${className}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => (open ? close(true) : openMenu('selected'))}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            openMenu(e.key === 'ArrowUp' || e.key === 'End' ? 'last' : 'first');
          }
        }}
      >
        <span className="sel-label">{label}</span>
        <svg className="sel-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      {open && pos && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              role="listbox"
              aria-label={ariaLabel}
              className={`sel-menu${menuClassName ? ` ${menuClassName}` : ''}`}
              style={{
                left: pos.left,
                ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }),
                minWidth: pos.minWidth,
                maxWidth: pos.maxWidth,
                maxHeight: pos.maxHeight,
              }}
            >
              {options.map((o, i) => {
                const isSel = o.value === value;
                return (
                  <button
                    key={o.value || `__${i}`}
                    type="button"
                    role="option"
                    aria-selected={isSel}
                    data-value={o.value}
                    data-idx={i}
                    disabled={o.disabled}
                    className={`sel-item${i === active ? ' active' : ''}${isSel ? ' selected' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => { if (!o.disabled) setActive(i); }}
                    onClick={() => pick(i)}
                  >
                    <span className="sel-opt-label">{o.label}</span>
                    {isSel ? (
                      <svg className="sel-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3.5 8.5l3 3 6-7" />
                      </svg>
                    ) : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
