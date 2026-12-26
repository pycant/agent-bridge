/**
 * useSvgPanZoom — drawing-app style mouse interactions for an SVG canvas:
 * - non-passive `wheel` zoom centred on the cursor position (Shift+wheel = X-only
 *   stretch when `horizontalWheel` is enabled);
 * - left-button drag on blank canvas pans (drags starting on interactive nodes
 *   with `.gnode` / `.tpoint` / `[data-no-pan]` are ignored);
 * - Escape resets to the base view.
 *
 * Coordinate conversion uses `getScreenCTM` when available and falls back to a
 * letterbox-aware `getBoundingClientRect()` mapping (jsdom / tests).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { clamp } from './helpers';
import { zoomViewBox } from './helpers';

export interface ViewBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PanZoomOptions {
  baseWidth: number;
  baseHeight: number;
  /** minimum zoom factor relative to the base viewBox (default 0.2 → 5× content visible) */
  minZoom?: number;
  /** maximum zoom factor relative to the base viewBox (default 30) */
  maxZoom?: number;
  /** allow Shift+wheel horizontal-only stretching (Timeline) */
  horizontalWheel?: boolean;
}

export function formatViewBox(vb: ViewBoxRect): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  return `${r(vb.x)} ${r(vb.y)} ${r(vb.w)} ${r(vb.h)}`;
}

export function parseViewBox(s: string): ViewBoxRect {
  const [x, y, w, h] = s.split(/\s+/).map(Number);
  return { x, y, w, h };
}

export function clientToSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number, vb: ViewBoxRect): { x: number; y: number } {
  try {
    if (typeof svg.createSVGPoint === 'function') {
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
      }
    }
  } catch { /* fall through to rect mapping */ }
  const rect = svg.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const scale = Math.min(rect.width / vb.w, rect.height / vb.h);
    const offX = (rect.width - vb.w * scale) / 2;
    const offY = (rect.height - vb.h * scale) / 2;
    return { x: vb.x + (clientX - rect.left - offX) / scale, y: vb.y + (clientY - rect.top - offY) / scale };
  }
  return { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 };
}

export function useSvgPanZoom(opts: PanZoomOptions) {
  const { baseWidth, baseHeight } = opts;
  const minZoom = opts.minZoom ?? 0.2;
  const maxZoom = opts.maxZoom ?? 30;
  const horizontalWheel = opts.horizontalWheel === true;

  const [vb, setVb] = useState<ViewBoxRect>({ x: 0, y: 0, w: baseWidth, h: baseHeight });
  const [panning, setPanning] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const vbRef = useRef<ViewBoxRect>(vb);
  vbRef.current = vb;
  const dragRef = useRef<{ startX: number; startY: number; vb0: ViewBoxRect } | null>(null);

  const isDefaultView =
    Math.abs(vb.x) < 0.06 && Math.abs(vb.y) < 0.06 &&
    Math.abs(vb.w - baseWidth) < 0.06 && Math.abs(vb.h - baseHeight) < 0.06;
  const zoom = Math.round((baseWidth / vb.w) * 100) / 100;

  // Native non-passive wheel listener so preventDefault() stops page scrolling.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof svg.addEventListener !== 'function') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = vbRef.current;
      const p = clientToSvgPoint(svg, e.clientX, e.clientY, cur);
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = clamp(Math.exp(-rawDelta * 0.0016), 0.25, 4);
      if (horizontalWheel && e.shiftKey) {
        const nw = clamp(cur.w / factor, baseWidth / maxZoom, baseWidth / minZoom);
        const ratio = nw / cur.w;
        setVb({ x: p.x - (p.x - cur.x) * ratio, y: cur.y, w: nw, h: cur.h });
        return;
      }
      const nw = clamp(cur.w / factor, baseWidth / maxZoom, baseWidth / minZoom);
      const ratio = nw / cur.w;
      const nh = cur.h * ratio;
      setVb({ x: p.x - (p.x - cur.x) * ratio, y: p.y - (p.y - cur.y) * ratio, w: nw, h: nh });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [baseWidth, minZoom, maxZoom, horizontalWheel]);

  // Window-level mousemove / mouseup while panning so drags outside the SVG keep working.
  useEffect(() => {
    if (!panning) return;
    const onMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      const svg = svgRef.current;
      if (!drag || !svg) return;
      const rect = svg.getBoundingClientRect();
      const scale = rect.width > 0 && rect.height > 0
        ? 1 / Math.min(rect.width / drag.vb0.w, rect.height / drag.vb0.h)
        : 1;
      const dx = (e.clientX - drag.startX) * scale;
      const dy = (e.clientY - drag.startY) * scale;
      setVb({ x: drag.vb0.x - dx, y: drag.vb0.y - dy, w: drag.vb0.w, h: drag.vb0.h });
    };
    const onUp = () => {
      dragRef.current = null;
      setPanning(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [panning]);

  const onMouseDown = useCallback((e: ReactMouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('.gnode, .tpoint, [data-no-pan]')) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startY: e.clientY, vb0: { ...vbRef.current } };
    setPanning(true);
  }, []);

  const resetView = useCallback(() => {
    setVb({ x: 0, y: 0, w: baseWidth, h: baseHeight });
  }, [baseWidth, baseHeight]);

  const setViewBox = useCallback((next: ViewBoxRect) => {
    setVb({ x: next.x, y: next.y, w: next.w, h: next.h });
  }, []);

  const focusOn = useCallback((cx: number, cy: number, zoomFactor: number) => {
    setVb(parseViewBox(zoomViewBox(zoomFactor, cx, cy, baseWidth, baseHeight)));
  }, [baseWidth, baseHeight]);

  const zoomBy = useCallback((factor: number) => {
    const cur = vbRef.current;
    const cx = cur.x + cur.w / 2;
    const cy = cur.y + cur.h / 2;
    const nw = clamp(cur.w / factor, baseWidth / maxZoom, baseWidth / minZoom);
    const ratio = nw / cur.w;
    const nh = cur.h * ratio;
    setVb({ x: cx - (cx - cur.x) * ratio, y: cy - (cy - cur.y) * ratio, w: nw, h: nh });
  }, [baseWidth, minZoom, maxZoom]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && svgRef.current && document.activeElement === svgRef.current) resetView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resetView]);

  const viewBox = useMemo(() => formatViewBox(vb), [vb]);

  return {
    svgRef,
    vb,
    viewBox,
    zoom,
    isDefaultView,
    panning,
    onMouseDown,
    resetView,
    setViewBox,
    focusOn,
    zoomBy,
  };
}
