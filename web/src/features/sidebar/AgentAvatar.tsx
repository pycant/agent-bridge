/**
 * Agent avatar block (initials + status dot) shared by the Agents panel and
 * the expanded Agents view. Markup mirrors mockup `.ag-av` / `.detail-avatar`.
 */

import { agentAvatarClass, type AgentRow } from './agentsModel';

export function AgentAvatar({ row, big = false }: { row: AgentRow; big?: boolean }) {
  const cls = row.human ? '' : agentAvatarClass(row.status);
  const cn = `${big ? 'detail-avatar' : 'ag-av'}${cls ? ` ${cls}` : ''}`;
  const dot = big || !row.human;
  return (
    <div className={cn} aria-hidden="true">
      {row.initials}
      {dot ? <i /> : null}
    </div>
  );
}
