/**
 * DataSection — Settings → Data: shows the active data folder (agents,
 * conversations, plugins, state) and lets desktop users switch to another
 * folder or move the existing data there. The heavy lifting (copy/verify/delete,
 * service restart, window reload) happens in Electron main via
 * window.bridgeDesktop.dataDir.get()/set(); in a plain browser the form is hidden.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DataDirInfo, HealthResponse } from '../../api/types';
import { useAppStore } from '../../core/appStore';
import { useLocale } from '../../i18n/i18n';

function fmtSize(n: number | undefined): string {
  const v = Number(n) || 0;
  if (v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}

function normPath(p: string): string {
  return p.trim().replace(/[\\/]+$/, '').toLowerCase();
}

export interface DataSectionProps {
  /** /api/health result (fallback for the current folder when not in Electron) */
  health?: HealthResponse | null;
}

export function DataSection({ health }: DataSectionProps) {
  const { t } = useLocale();
  const { snapshot } = useAppStore();
  const desktop = typeof window !== 'undefined' ? window.bridgeDesktop : undefined;
  const api = desktop && desktop.dataDir ? desktop.dataDir : null;

  const [info, setInfo] = useState<DataDirInfo | null>(null);
  const [target, setTarget] = useState('');
  const [move, setMove] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      const r = await api.get();
      if (r) setInfo(r);
    } catch (e) {
      setError(String((e as { message?: string } | null)?.message || e));
    }
  }, [api]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { setConfirming(false); }, [target, move]);

  const current = info?.current || health?.dataDir || '';
  const source = info?.source || 'default';
  const stats = useMemo(() => {
    if (!snapshot) return '';
    return t('data.stats', {
      agents: (snapshot.agents || []).length,
      convs: (snapshot.conversations || []).length,
      size: fmtSize(info?.sizeBytes),
      files: info?.files || 0,
    });
  }, [snapshot, info, t]);

  const validate = (): string => {
    const v = target.trim();
    if (!v) return t('data.errorEmpty');
    if (current && normPath(v) === normPath(current)) return t('data.errorSame');
    return '';
  };

  const pick = async () => {
    if (!desktop || !desktop.pickFolder) return;
    try {
      const p = await desktop.pickFolder({ title: t('data.target'), defaultPath: target.trim() || current });
      if (p) setTarget(p);
    } catch { /* cancelled */ }
  };

  const runApply = async () => {
    if (!api) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.set({ dir: target.trim(), move });
      if (res && res.ok) {
        setConfirming(false);
        setNotice(t('data.reloaded'));
      } else {
        setError((res && res.error) || 'Failed');
      }
    } catch (e) {
      setError(String((e as { message?: string } | null)?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const onApply = () => {
    const bad = validate();
    if (bad) { setError(bad); return; }
    setError('');
    if (move && !confirming) { setConfirming(true); return; }
    void runApply();
  };

  return (
    <section data-panel-inner="data">
      <h3 className="set-h">{t('data.title')}</h3>
      <p className="set-sub">{t('data.sub')}</p>

      <div className="data-card" data-testid="data-current">
        <div className="data-meta">
          <span className="lbl">{t('data.current')}</span>
          <span className="pf-badge">{t(`data.source.${source}`)}</span>
        </div>
        <code className="data-path" data-testid="data-current-path">{current || '—'}</code>
        <div className="data-meta" data-testid="data-stats">
          <span>{stats}</span>
        </div>
        {info ? (
          <div className="data-meta" style={{ marginTop: 4 }}>
            <span>{t('data.defaultDir')}: <code className="data-inline">{info.defaultDir}</code></span>
            <button
              type="button"
              className="link tiny"
              data-testid="data-use-default"
              onClick={() => setTarget(info.defaultDir)}
              disabled={busy}
            >
              {t('data.useDefault')}
            </button>
          </div>
        ) : null}
      </div>

      {!api ? (
        <div className="note" data-testid="data-desktop-only">{t('data.desktopOnly')}</div>
      ) : (
        <>
          <div className="field">
            <label className="lbl" htmlFor="data-dir-input"><span>{t('data.target')}</span></label>
            <div className="data-row">
              <input
                id="data-dir-input"
                className="input"
                data-testid="data-dir-input"
                type="text"
                spellCheck={false}
                autoComplete="off"
                placeholder={t('data.targetPlaceholder')}
                value={target}
                disabled={busy}
                onChange={(e) => setTarget(e.target.value)}
              />
              <button
                type="button"
                className="ghost"
                data-testid="data-dir-pick"
                disabled={busy || !desktop || !desktop.pickFolder}
                onClick={() => void pick()}
              >
                {t('data.pick')}
              </button>
              <button
                type="button"
                className="ghost"
                data-testid="data-refresh"
                disabled={busy}
                onClick={() => void refresh()}
              >
                {t('data.refresh')}
              </button>
            </div>
          </div>

          <label className="data-check">
            <input
              type="checkbox"
              data-testid="data-move-check"
              checked={move}
              disabled={busy}
              onChange={(e) => setMove(e.target.checked)}
            />
            <span>{t('data.moveLabel')}</span>
          </label>
          <div className="data-hint" data-testid="data-hint">{move ? t('data.moveHint') : t('data.switchHint')}</div>

          {error ? <div className="plugin-error" role="alert" data-testid="data-error">{error}</div> : null}
          {notice ? <div className="note" data-testid="data-notice">{notice}</div> : null}

          <div className="set-actions">
            <button
              type="button"
              className={`ghost${confirming ? ' danger' : ''}`}
              data-testid="data-apply"
              disabled={busy}
              onClick={onApply}
            >
              {busy
                ? t('data.applying')
                : confirming
                  ? t('data.confirmMove')
                  : move
                    ? t('data.applyMove')
                    : t('data.applySwitch')}
            </button>
            {confirming ? (
              <button
                type="button"
                className="ghost"
                data-testid="data-cancel"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                {t('data.cancel')}
              </button>
            ) : null}
          </div>
        </>
      )}

      <div className="note" data-testid="data-config-note">
        {t('data.configNote', { path: info?.configPath || '' })}
      </div>
    </section>
  );
}
