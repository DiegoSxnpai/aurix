import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { Shell } from './aurix/shell/Shell';
import { Home } from './aurix/screens/Home';
import { Conversations } from './aurix/screens/Conversations';
import { Memory } from './aurix/screens/Memory';
import { Agents } from './aurix/screens/Agents';
import { Tools } from './aurix/screens/Tools';
import { System } from './aurix/screens/System';
import { Activity } from './aurix/screens/Activity';
import { Settings } from './aurix/screens/Settings';
import { HostedSection } from './aurix/screens/Hosted';
import { CommandPalette } from './components/CommandPalette';
import { SetupScreen } from './components/SetupScreen';
import { Toaster } from './components/ui/sonner';
import { UpdateChecker } from './components/Desktop/UpdateChecker';
import { useAppStore } from './lib/store';

// The two sections still hosted in their original layout load on demand.
const AgentsPage = lazy(() => import('./pages/AgentsPage').then((m) => ({ default: m.AgentsPage })));
const DataSourcesPage = lazy(() => import('./pages/DataSourcesPage').then((m) => ({ default: m.DataSourcesPage })));
const hostedFallback = <div className="ax-skeleton" style={{ height: 240, margin: 40 }} />;
import { fetchModels, fetchServerInfo, isTauri } from './lib/api';

export default function App() {
  const [setupDone, setSetupDone] = useState(!isTauri());
  const handleSetupReady = useCallback(() => setSetupDone(true), []);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const setServerInfo = useAppStore((s) => s.setServerInfo);
  const commandPaletteOpen = useAppStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);

  // Conversations started in the desktop overlay join the main list when the
  // window comes back into focus (no polling).
  const importOverlay = useAppStore((s) => s.importOverlayConversation);
  useEffect(() => {
    if (!isTauri()) return;
    void importOverlay();
    const onFocus = () => void importOverlay();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [importOverlay]);

  // Wait for desktop setup so a startup request cannot clear the models
  // SetupScreen loaded before handing over.
  useEffect(() => {
    if (!setupDone) return;
    let cancelled = false;
    setModelsLoading(true);
    fetchModels()
      .then((m) => {
        if (!cancelled) setModels(m);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [setupDone, setModels, setModelsLoading]);

  useEffect(() => {
    if (!setupDone) return;
    fetchServerInfo().then(setServerInfo).catch(() => {});
  }, [setupDone, setServerInfo]);

  // Ctrl+K: the command palette (models, sections, actions).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setCommandPaletteOpen]);

  if (!setupDone) return <SetupScreen onReady={handleSetupReady} />;

  return (
    <>
      <UpdateChecker />
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="conversations" element={<Conversations />} />
          <Route path="conversations/:id" element={<Conversations />} />
          <Route path="memory" element={<Memory />} />
          <Route path="agents" element={<Agents />} />
          <Route
            path="agents/advanced"
            element={
              <HostedSection
                title="Agent workshop"
                back={{ to: '/agents', label: 'Agents' }}
                lede="Templates, messaging channels, learning and agent credentials. These tools keep their original layout until Milestone 4 rebuilds them."
              >
                <Suspense fallback={hostedFallback}>
                  <AgentsPage />
                </Suspense>
              </HostedSection>
            }
          />
          <Route path="tools" element={<Tools />} />
          <Route
            path="tools/sources"
            element={
              <HostedSection
                title="Connect a source"
                back={{ to: '/tools', label: 'Tools' }}
                lede="Step-by-step connection for mail, calendars, documents and chat. This flow keeps its original layout until Milestone 4 rebuilds it."
              >
                <Suspense fallback={hostedFallback}>
                  <DataSourcesPage />
                </Suspense>
              </HostedSection>
            }
          />
          <Route path="system" element={<System />} />
          <Route path="activity" element={<Activity />} />
          <Route path="settings" element={<Settings />} />
          {/* Addresses of the previous interface. */}
          <Route path="dashboard" element={<Navigate to="/system" replace />} />
          <Route path="logs" element={<Navigate to="/activity" replace />} />
          <Route path="data-sources" element={<Navigate to="/tools/sources" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" />
      {commandPaletteOpen && <CommandPalette />}
    </>
  );
}
