import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { ChevronDown, Copy, Mic, MicOff, Minus, Square, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../../lib/api';
import { useAppStore } from '../../lib/store';
import { useCoreView } from '../state/useCore';
import { useAurixStore } from '../state/core';
import { useApprovals } from '../state/approvals';
import { AurixMark } from './AurixMark';

export const SECTIONS = [
  { to: '/', label: 'Home', end: true },
  { to: '/conversations', label: 'Conversations' },
  { to: '/memory', label: 'Memory' },
  { to: '/agents', label: 'Agents' },
  { to: '/tools', label: 'Tools' },
  { to: '/system', label: 'System' },
  { to: '/activity', label: 'Activity' },
  { to: '/settings', label: 'Settings' },
] as const;

function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    const sync = () => void win.isMaximized().then(setMaximized).catch(() => {});
    sync();
    void win
      .onResized(sync)
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, []);
  const win = () => getCurrentWindow();
  return (
    <div className="ax-winctl">
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => void win().minimize()}>
        <Minus size={15} />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void win().toggleMaximize()}
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button type="button" className="is-close" aria-label="Close" title="Close" onClick={() => void win().close()}>
        <X size={16} />
      </button>
    </div>
  );
}

/** The Core's state as a small live presence, shown on every section except Home. */
function Presence() {
  const view = useCoreView();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="ax-presence"
      title={`${view.label}: ${view.detail}. Open Home`}
      onClick={() => navigate('/')}
    >
      <span className="ax-orb" data-state={view.state} aria-hidden="true" />
      <span>{view.label}</span>
    </button>
  );
}

function MicStatus() {
  const speech = useAurixStore((s) => s.speech);
  const enabled = useAppStore((s) => s.settings.speechEnabled);
  const navigate = useNavigate();
  const recording = speech === 'recording';
  const label = recording
    ? 'Microphone open'
    : speech === 'transcribing'
      ? 'Transcribing'
      : enabled
        ? 'Microphone ready (opens only when you start speaking)'
        : 'Voice input is off. Turn it on in Settings, Voice';
  return (
    <button
      type="button"
      className="ax-icon-btn"
      aria-label={label}
      title={label}
      aria-pressed={recording}
      onClick={() => navigate('/settings#voice')}
      style={recording ? { color: 'var(--ax-cyan)' } : enabled ? undefined : { opacity: 0.55 }}
    >
      {enabled ? <Mic size={16} /> : <MicOff size={16} />}
    </button>
  );
}

export function TitleBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const selectedModel = useAppStore((s) => s.selectedModel);
  const modelLoading = useAppStore((s) => s.modelLoading);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const approvals = useApprovals((s) => s.pending.length);
  const onHome = location.pathname === '/';
  const desktop = isTauri();

  return (
    <header className="ax-titlebar" data-tauri-drag-region>
      <button type="button" className="ax-brand" onClick={() => navigate('/')} aria-label="AURIX, Home">
        <AurixMark size={22} />
        <span className="ax-brand__word">AURIX</span>
      </button>
      <nav className="ax-nav" aria-label="Sections">
        {SECTIONS.map((s) => (
          <NavLink
            key={s.to}
            to={s.to}
            end={'end' in s ? s.end : false}
            className="ax-nav__item"
          >
            {s.label}
            {s.to === '/activity' && approvals > 0 && (
              <span className="ax-nav__badge" aria-label={`${approvals} waiting for approval`}>
                {approvals}
              </span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="ax-titlebar__drag" data-tauri-drag-region />
      <div className="ax-titlebar__tools">
        {!onHome && <Presence />}
        <button
          type="button"
          className="ax-btn ax-btn--ghost ax-btn--sm"
          onClick={() => setCommandPaletteOpen(true)}
          title="Choose the model (Ctrl+K)"
          style={{ maxWidth: 260 }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {modelLoading ? 'Loading model…' : selectedModel || 'Choose a model'}
          </span>
          <ChevronDown size={14} />
        </button>
        <MicStatus />
      </div>
      {desktop && <WindowControls />}
    </header>
  );
}
