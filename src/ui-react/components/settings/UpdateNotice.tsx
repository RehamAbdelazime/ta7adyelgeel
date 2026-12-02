import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { UpdateState } from '../../../desktop-electron/bridge-contract';
import { useGame } from '../../context/GameContext';
import { useTranslation } from '../../i18n/useTranslation';

type UpdateContextValue = {
  state: UpdateState;
  supported: boolean;
  visible: boolean;
  open: () => void;
  dismiss: () => void;
  download: () => void;
  install: () => void;
  retry: () => void;
};
const UpdateContext = createContext<UpdateContextValue | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const api = window.elGeel?.updates;
  const { snapshot } = useGame();
  const sessionActive = snapshot.tour.isTourActive;
  useEffect(() => { api?.setSessionActive(sessionActive); }, [api, sessionActive]);
  const [state, setState] = useState<UpdateState>({ currentVersion: '', phase: 'idle' });
  const [manual, setManual] = useState(false);
  const [dismissed, setDismissed] = useState<string | undefined>();
  const [interacted, setInteracted] = useState(false);
  const checked = useRef(false);

  useEffect(() => {
    if (!api) return;
    let active = true;
    const unsubscribe = api.onState(next => { if (active) setState(next); });
    void api.getState().then(next => {
      if (!active) return;
      setState(next);
      if (!checked.current) {
        checked.current = true;
        void api.check().catch(() => { if (active) setState(s => ({ ...s, phase: 'error' })); });
      }
    }).catch(() => { if (active) setState(s => ({ ...s, phase: 'error' })); });
    return () => { active = false; unsubscribe(); };
  }, [api]);

  const invoke = (action: 'check' | 'download' | 'install') => {
    if (!api) return;
    void api[action]().catch(() => setState(s => ({ ...s, phase: 'error' })));
  };
  const open = () => {
    setManual(true);
    setDismissed(undefined);
    if (!['available', 'downloading', 'ready', 'installing', 'checking'].includes(state.phase)) invoke('check');
  };
  const dismiss = () => {
    setManual(false);
    setInteracted(false);
    setDismissed(state.version);
  };
  const autoVisible = Boolean(state.version && state.version !== dismissed &&
    ['available', 'downloading', 'ready', 'installing'].includes(state.phase));
  const value: UpdateContextValue = {
    state, supported: Boolean(api) && state.phase !== 'unsupported', visible: manual || autoVisible || (interacted && state.phase === 'error'),
    open, dismiss,
    download: () => { setInteracted(true); setManual(true); invoke('download'); },
    install: () => { if (sessionActive) return; setInteracted(true); setManual(true); invoke('install'); },
    retry: () => { setManual(true); invoke('check'); },
  };
  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>;
}

export function useUpdates(): UpdateContextValue {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('UpdateProvider is missing');
  return value;
}

/** A non-blocking, scoped game card; never overlays or restarts an active tour. */
export function UpdateNotice() {
  const { snapshot } = useGame();
  const t = useTranslation();
  const { state, visible, dismiss, download, install, retry } = useUpdates();
  if (!visible || snapshot.tour.isTourActive) return null;
  const phase = state.phase;
  const hasUpdate = Boolean(state.version);
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const statusKey = phase === 'idle' ? 'updates.checking' : 'updates.' + phase as
    'updates.checking' | 'updates.current' | 'updates.available' | 'updates.downloading' |
    'updates.ready' | 'updates.installing' | 'updates.error' | 'updates.unsupported';
  return (
    <aside className="game-update-notice" dir={snapshot.direction} lang={snapshot.locale}
      aria-labelledby="game-update-title" role="region">
      <header className="game-update-header">
        <div className="game-update-emblem" aria-hidden="true">
          <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M24 32V9m-9 9 9-9 9 9M9 29v9a3 3 0 0 0 3 3h24a3 3 0 0 0 3-3v-9" />
          </svg>
        </div>
        <div className="game-update-heading">
          <div className="game-update-accent" aria-hidden="true"><i/><i/></div>
          <h2 id="game-update-title">{t(hasUpdate ? 'updates.title' : 'updates.panelTitle')}</h2>
          <p role="status" aria-live="polite">{t(phase === 'installing' && state.distribution === 'portable' ? 'updates.portableApplying' : statusKey)}</p>
        </div>
        <button type="button" className="game-update-close" disabled={phase === 'installing'} onClick={dismiss}
          aria-label={t('updates.close')}>×</button>
      </header>
      <div className="game-update-body">
        <div className="game-update-versions">
          <div><small>{t('updates.currentVersion')}</small><strong dir="ltr">v{state.currentVersion || '—'}</strong></div>
          {hasUpdate && <><span className="game-update-arrow" aria-hidden="true">→</span>
            <div className="game-update-new"><small>{t('updates.latestVersion')}</small><strong dir="ltr">v{state.version}</strong></div></>}
        </div>
        {hasUpdate && <div className="game-update-notes">
          <h3>{t('updates.notes')}</h3>
          <p dir="auto">{state.notes?.trim() || t('updates.noNotes')}</p>
        </div>}
        {(phase === 'downloading' || phase === 'ready') && <div className="game-update-progress">
          <progress max={100} value={state.percent ?? 0} aria-label={t('updates.progress')}/>
          <b dir="ltr">{state.percent ?? 0}%</b>
        </div>}
        {phase === 'ready' && <p className="game-update-hint">{t(state.distribution === 'portable' ? 'updates.portableHint' : 'updates.installHint')}</p>}
        <footer className="game-update-actions">
          <button type="button" className="game-update-secondary" disabled={phase === 'installing'} onClick={dismiss}>
            {t(hasUpdate ? 'updates.later' : 'updates.close')}
          </button>
          {phase === 'available' && <button type="button" className="game-update-primary" onClick={download}>{t('updates.download')}</button>}
          {phase === 'ready' && <button type="button" className="game-update-primary" onClick={install}>{t(state.distribution === 'portable' ? 'updates.portableRestart' : 'updates.install')}</button>}
          {phase === 'error' && <button type="button" className="game-update-primary" onClick={retry}>{t('updates.retry')}</button>}
          {busy && <span className="game-update-busy" aria-hidden="true"/>}
        </footer>
      </div>
    </aside>
  );
}
