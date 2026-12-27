import { useEffect, useRef } from 'react';
import { loadTriggerSnapshot } from './triggerStore';
import { getLiveViewSettings, openTriggerLiveView } from './liveViewSettings';

/**
 * Mounted once inside StatusBar (always present in the workbench).
 * When `autoOpen` is enabled and a NEW trigger item (pending/running/drafted/sent) appears in ledger
 * after mount, open & focus the single fixed "运行实况" priority tab in the configured placement.
 */
export function TriggerAutoOpenWatcher() {
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      try { if (document.visibilityState === 'hidden') return; } catch { /* ignore */ }
      const snap = await loadTriggerSnapshot(true);
      if (!alive || !snap) return;
      const active = new Set(
        (snap.items || [])
          .filter((it) => ['pending', 'running', 'drafted', 'sent'].includes(it.status))
          .map((it) => it.key),
      );
      if (seenRef.current === null) {
        seenRef.current = active;
        return; // first snapshot after page load: baseline only, do not steal focus on refresh
      }
      const fresh: string[] = [];
      for (const k of active) {
        if (!seenRef.current.has(k)) fresh.push(k);
      }
      for (const k of active) seenRef.current.add(k);
      if (seenRef.current.size > 400) {
        const arr = Array.from(seenRef.current).slice(-200);
        seenRef.current = new Set(arr);
      }
      if (fresh.length > 0 && getLiveViewSettings().autoOpen) {
        openTriggerLiveView();
      }
    };
    void tick();
    const t = setInterval(() => { void tick(); }, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  return null;
}
