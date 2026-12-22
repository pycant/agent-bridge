/**
 * GraphView — agent relationship graph (`graph` tab).
 *
 * Nodes = HUMAN + registered agents (retired agents only when they took part in a
 * conversation); node radius scales with involvement (sent + received conversations).
 * Edges = `from → recipient` aggregated per ordered pair (weight = conversation count).
 *
 * Pure data + layout live in `helpers.ts` (`buildGraphData`, `layoutGraph`); this file
 * only renders SVG + handles selection / toolbar.
 * Clicking a node opens the agent's latest conversation in the group to the right via
 * `actions.openMailBeside('graph', conv)`.
 */

import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { actions, useAppStore } from '../../core/appStore';
import type { ViewProps } from '../../core/registry';
import { useLocale } from '../../i18n/i18n';
import { centerText } from './text';
import {
  GRAPH_HEIGHT,
  GRAPH_WIDTH,
  buildGraphData,
  layoutGraph,
  pickLatestConvForAgent,
  type GraphLayoutMode,
  type GraphNode,
} from './helpers';

function px(n: number): number {
  return Math.round(n * 10) / 10;
}

export function GraphView(_props: ViewProps) {
  const state = useAppStore();
  const snapshot = state.snapshot;
  const { locale } = useLocale();

  const [mode, setMode] = useState<GraphLayoutMode>('force');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const rawId = useId();
  const dotsId = `graph-dots-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const data = useMemo(() => buildGraphData(snapshot, { unreadOnly }), [snapshot, unreadOnly]);
  const layout = useMemo(
    () => layoutGraph(data, { mode, width: GRAPH_WIDTH, height: GRAPH_HEIGHT }),
    [data, mode],
  );

  // default selection: studio-dev → first builder → HUMAN → first node
  const selectedId = useMemo(() => {
    if (picked && layout.nodes.some((n) => n.id === picked)) return picked;
    const nodes = layout.nodes;
    const preferred =
      nodes.find((n) => !n.human && n.code === 'studio-dev') ??
      nodes.find((n) => !n.human && n.role === 'builder') ??
      nodes.find((n) => n.human) ??
      nodes[0];
    return preferred?.id ?? null;
  }, [picked, layout.nodes]);

  const onPick = (node: GraphNode) => {
    setPicked(node.id);
    const conv = pickLatestConvForAgent(snapshot, node.code);
    if (!conv) {
      actions.setToast(centerText(locale, 'graph.noConvToast', { code: node.code }), 'info');
      return;
    }
    actions.openMailBeside('graph', conv.conv);
  };

  const roleText = (n: GraphNode): string =>
    n.human ? centerText(locale, 'graph.you') : n.role || centerText(locale, 'graph.agent');

  const agents = snapshot?.agents ?? [];
  const showEmpty = !!snapshot && agents.length === 0;

  return (
    <div className="center-view canvas-view graph-view" data-testid="graph-view">
      <div className="view-head">
        <div className="view-head-text">
          <h2>{centerText(locale, 'graph.title')}</h2>
          <p>{centerText(locale, 'graph.subtitle')}</p>
        </div>
        <div className="spacer" />
        <div className="view-tools">
          <button
            type="button"
            className={`ghost${unreadOnly ? ' on' : ''}`}
            data-testid="graph-unread-toggle"
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly((v) => !v)}
          >
            {centerText(locale, 'graph.unreadOnly')}
          </button>
          <button
            type="button"
            className="ghost"
            data-testid="graph-layout-toggle"
            onClick={() => setMode((m) => (m === 'force' ? 'circle' : 'force'))}
          >
            {mode === 'force' ? centerText(locale, 'graph.layoutForce') : centerText(locale, 'graph.layoutCircle')}
          </button>
        </div>
      </div>

      {!snapshot ? (
        <div className="center-empty" data-testid="graph-empty">
          <p>{centerText(locale, 'graph.loading')}</p>
        </div>
      ) : showEmpty ? (
        <div className="center-empty" data-testid="graph-empty">
          <h3>{centerText(locale, 'graph.emptyTitle')}</h3>
          <p>{centerText(locale, 'graph.emptyBody')}</p>
        </div>
      ) : (
        <>
          {unreadOnly && layout.edges.length === 0 && layout.nodes.length > 0 && (
            <div className="center-note" data-testid="graph-unread-note">
              {centerText(locale, 'graph.emptyUnread')}
            </div>
          )}
          <div className="canvas" data-testid="graph-canvas">
            <svg
              viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label={centerText(locale, 'graph.aria')}
            >
              <defs>
                <pattern id={dotsId} width="22" height="22" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="1" fill="var(--border)" />
                </pattern>
              </defs>
              <rect x="0" y="0" width={GRAPH_WIDTH} height={GRAPH_HEIGHT} fill={`url(#${dotsId})`} />

              <g strokeLinecap="round" fill="none" data-testid="graph-edges">
                {layout.edges.map((e) => (
                  <line
                    key={e.id}
                    x1={e.x1}
                    y1={e.y1}
                    x2={e.x2}
                    y2={e.y2}
                    stroke={e.color}
                    strokeWidth={e.width}
                    opacity={e.opacity}
                  />
                ))}
              </g>

              <g
                fontFamily="var(--font-mono)"
                fontSize="10.5"
                fill="var(--muted)"
                textAnchor="middle"
                style={{ paintOrder: 'stroke' }}
                stroke="var(--bg)"
                strokeWidth="4"
                aria-hidden="true"
              >
                {layout.edges.map((e) =>
                  e.label ? (
                    <text key={e.id} x={e.label.x} y={e.label.y} fill={e.strong ? 'var(--accent)' : 'var(--muted)'}>
                      {e.label.text}
                    </text>
                  ) : null,
                )}
              </g>

              <g data-testid="graph-nodes">
                {layout.nodes.map((node) => {
                  const selected = node.id === selectedId;
                  const role = roleText(node);
                  const sub = selected ? `${role} · ${centerText(locale, 'graph.selected')}` : role;
                  const tooltip = centerText(locale, 'graph.tooltip', {
                    code: node.code,
                    role,
                    sent: node.sent,
                    received: node.received,
                  });
                  const onKeyDown = (e: KeyboardEvent<SVGGElement>) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPick(node);
                    }
                  };
                  return (
                    <g
                      key={node.id}
                      className={`gnode${selected ? ' selected' : ''}${node.retired ? ' retired' : ''}`}
                      data-testid={`graph-node-${node.id}`}
                      data-code={node.code}
                      transform={`translate(${node.x},${node.y})`}
                      role="button"
                      tabIndex={0}
                      aria-pressed={selected}
                      aria-label={tooltip}
                      onClick={() => onPick(node)}
                      onKeyDown={onKeyDown}
                    >
                      <circle
                        r={node.radius}
                        fill={node.human ? 'var(--accent-soft)' : 'var(--elev)'}
                        stroke={node.color}
                        strokeWidth={selected ? 2.2 : 1.8}
                      />
                      {selected && (
                        <circle
                          className="gnode-ring"
                          r={node.radius + 6}
                          fill="none"
                          stroke={node.color}
                          strokeWidth={1}
                          strokeDasharray="2 5"
                          opacity={0.7}
                        />
                      )}
                      <text className="svg-init" textAnchor="middle" y="4">
                        {node.initials}
                      </text>
                      <text className="svg-label" textAnchor="middle" y={px(node.radius + 17)}>
                        {node.code}
                      </text>
                      <text className="svg-sub" textAnchor="middle" y={px(node.radius + 32)}>
                        {sub}
                      </text>
                      <title>{tooltip}</title>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        </>
      )}

      <div className="legend" data-testid="graph-legend">
        <span>
          <i style={{ background: 'var(--accent)' }} />
          {centerText(locale, 'graph.legendBuilder')}
        </span>
        <span>
          <i style={{ background: 'var(--info)' }} />
          {centerText(locale, 'graph.legendLead')}
        </span>
        <span>
          <i style={{ background: 'var(--teal)' }} />
          {centerText(locale, 'graph.legendReviewer')}
        </span>
        <span>
          <i style={{ background: 'var(--accent-soft)', border: '1px solid var(--accent)' }} />
          {centerText(locale, 'graph.legendHuman')}
        </span>
        <span>
          <i style={{ background: 'var(--faint)' }} />
          {centerText(locale, 'graph.legendRetired')}
        </span>
        <span className="leg-note">{centerText(locale, 'graph.legendNote')}</span>
      </div>
    </div>
  );
}

export default GraphView;
