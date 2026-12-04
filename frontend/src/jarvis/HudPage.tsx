import { useState } from 'react';
import { Gauge, X } from 'lucide-react';
import { ChatArea } from '../components/Chat/ChatArea';
import { SystemPanel } from '../components/Chat/SystemPanel';
import { useAppStore } from '../lib/store';
import { ActivityPanel } from './ActivityPanel';
import { Core } from './Core';
import { TelemetryPanel } from './TelemetryPanel';

export function HudPage() {
  const hasMessages = useAppStore((s) => s.messages.length > 0);
  const systemPanelOpen = useAppStore((s) => s.systemPanelOpen);
  const [railOpen, setRailOpen] = useState(false);

  return (
    <div className="jv-hud" data-docked={hasMessages ? 'true' : 'false'}>
      <section className="jv-hud__center" aria-label="Conversation">
        <button
          type="button"
          className="jv-iconbtn jv-hud__railtoggle"
          onClick={() => setRailOpen((o) => !o)}
          aria-expanded={railOpen}
          aria-controls="jv-rail"
          aria-label={railOpen ? 'Hide system panels' : 'Show system panels'}
          title={railOpen ? 'Hide system panels' : 'Show system panels'}
        >
          {railOpen ? <X size={16} /> : <Gauge size={16} />}
        </button>
        <div className="jv-hud__core">
          <Core docked={hasMessages} />
          {!hasMessages && <p className="jv-hud__hint">Type a message below to begin.</p>}
        </div>
        <ChatArea variant="hud" />
      </section>
      <aside id="jv-rail" className="jv-hud__rail" data-open={railOpen ? 'true' : 'false'} aria-label="System">
        <TelemetryPanel />
        {systemPanelOpen ? (
          <div className="jv-panel jv-panel--grow jv-panel--flush">
            <SystemPanel variant="hud" />
          </div>
        ) : (
          <ActivityPanel />
        )}
      </aside>
    </div>
  );
}
