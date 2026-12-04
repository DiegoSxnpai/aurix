import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { Minus, PanelLeft, Square, Copy, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../lib/api';
import { useAppStore } from '../lib/store';
import { ApprovalBell } from '../components/ApprovalBell';
import { useCoreView } from './useCore';

function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win.isMaximized().then(setMaximized).catch(() => {});
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, []);

  const win = () => getCurrentWindow();
  return (
    <div className="jv-winctl">
      <button type="button" aria-label="Minimize" title="Minimize" onClick={() => void win().minimize()}>
        <Minus size={14} />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => void win().toggleMaximize()}
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button
        type="button"
        className="jv-winctl__close"
        aria-label="Close"
        title="Close"
        onClick={() => void win().close()}
      >
        <X size={15} />
      </button>
    </div>
  );
}

export function TitleBar() {
  const view = useCoreView();
  const location = useLocation();
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const selectedModel = useAppStore((s) => s.selectedModel);
  const modelLoading = useAppStore((s) => s.modelLoading);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const onHud = location.pathname === '/';
  const desktop = isTauri();
  const mod = typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';

  return (
    <header className="jv-titlebar" data-tauri-drag-region>
      <button
        type="button"
        className="jv-iconbtn"
        onClick={toggleSidebar}
        aria-label={sidebarOpen ? 'Hide conversations' : 'Show conversations'}
        aria-expanded={sidebarOpen}
        title={sidebarOpen ? 'Hide conversations' : 'Show conversations'}
      >
        <PanelLeft size={16} />
      </button>
      <span className="jv-wordmark" data-tauri-drag-region>
        J.A.R.V.I.S.
      </span>
      {!onHud && (
        <span className="jv-statechip" data-state={view.state} title={view.detail} data-tauri-drag-region>
          <i aria-hidden="true" />
          {view.label}
        </span>
      )}
      <div className="jv-titlebar__drag" data-tauri-drag-region />
      <button
        type="button"
        className="jv-modelchip"
        onClick={() => setCommandPaletteOpen(true)}
        title={`Choose model (${mod}+K)`}
      >
        <span className="jv-modelchip__name">
          {modelLoading ? 'Loading model' : selectedModel || 'Choose a model'}
        </span>
        <kbd>{mod} K</kbd>
      </button>
      <ApprovalBell inline />
      {desktop && <WindowControls />}
    </header>
  );
}
