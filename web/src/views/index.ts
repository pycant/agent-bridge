/**
 * View registration aggregator — called once from main.tsx before the first render.
 * Each feature module owns its idempotent register function:
 *   - features/sidebar-views: projects / candidates / agents (expanded sidebar views)
 *   - features/center:        mail:<conv> pattern, graph, timeline
 *   - features/detail:        edit:<conv> / edit:new, details:<conv>
 *   - plugins:                plugin:<id>:<key> pattern (iframe host) + custom:<id> (saved views)
 */
import { registerSidebarViews } from '../features/sidebar-views';
import { registerCenterViews } from '../features/center';
import { registerDetailViews } from '../features/detail';
import { registerPluginViews } from '../plugins';
import { registerTriggerViews } from '../features/trigger';

export function registerAllViews(): void {
  registerSidebarViews();
  registerCenterViews();
  registerDetailViews();
  registerPluginViews();
  registerTriggerViews();
}
