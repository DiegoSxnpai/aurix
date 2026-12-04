import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Download, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '../../lib/store';
import {
  checkHealth,
  deleteToolCredential,
  fetchSpeechHealth,
  fetchToolCredentialStatus,
  fetchTtsHealth,
  getCloudKeyStatus,
  getInferenceSource,
  getMemoryConfig,
  getMemoryStats,
  isTauri,
  saveCloudKey,
  saveToolCredentials,
  setInferenceSource,
  type InferenceSource,
  type MemoryConfig,
  type MemoryStats,
} from '../../lib/api';
import { deviceTimeZone, listTimeZones, resolveTimeZone, utcOffsetLabel } from '../../lib/timezone';
import { ConfirmButton, Notice, Segmented, Switch } from '../ui';

const KEY_STATUS_CHANGED = 'aurix-key-status-changed';

const SECTIONS = [
  { id: 'models', label: 'Models and keys' },
  { id: 'voice', label: 'Voice' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'connection', label: 'Connection' },
  { id: 'memory', label: 'Memory' },
  { id: 'data', label: 'Your data' },
  { id: 'about', label: 'About' },
] as const;

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="ax-set__row">
      <div className="ax-set__label">
        <div>{label}</div>
        {hint && <div className="ax-field__hint">{hint}</div>}
      </div>
      <div className="ax-set__control">{children}</div>
    </div>
  );
}

function Section({ id, title, lede, children }: { id: string; title: string; lede?: string; children: ReactNode }) {
  return (
    <section id={id} className="ax-set__section">
      <h2 className="ax-h2">{title}</h2>
      {lede && <p className="ax-faint" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.55 }}>{lede}</p>}
      <div className="ax-panel ax-set__panel">{children}</div>
    </section>
  );
}

function Status({ ok, label }: { ok: boolean | null; label: string }) {
  return (
    <span className={ok === true ? 'ax-tag ax-tag--ok' : 'ax-tag'}>
      <span className="ax-dot" style={{ color: ok === true ? 'var(--ax-ok)' : 'var(--ax-text-3)' }} />
      {label}
    </span>
  );
}

/**
 * A provider or tool key. On the desktop app keys go to the operating
 * system's secure storage; in a browser, tool keys are stored by the AURIX
 * backend and provider keys must be set on the backend itself.
 */
export function KeyInput({ keyName, placeholder, toolName }: { keyName: string; placeholder: string; toolName?: string }) {
  const [value, setValue] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [error, setError] = useState('');
  const desktop = isTauri();
  const serverTool = !desktop && !!toolName;
  const canManage = desktop || serverTool;

  const refresh = useCallback(async () => {
    if (!canManage) return setHasKey(false);
    try {
      const status = desktop ? await getCloudKeyStatus() : await fetchToolCredentialStatus(toolName!);
      setHasKey(!!status[keyName]);
    } catch {
      setHasKey(false);
    }
  }, [canManage, desktop, keyName, toolName]);

  useEffect(() => {
    void refresh();
    window.addEventListener(KEY_STATUS_CHANGED, refresh);
    return () => window.removeEventListener(KEY_STATUS_CHANGED, refresh);
  }, [refresh]);

  const save = async () => {
    const next = value.trim();
    if (!next) return;
    setError('');
    try {
      if (desktop) await saveCloudKey(keyName, next);
      else if (toolName) await saveToolCredentials(toolName, { [keyName]: next });
      setValue('');
      setHasKey(true);
      toast.success('Key saved.');
      window.dispatchEvent(new Event(KEY_STATUS_CHANGED));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the key');
    }
  };
  const remove = async () => {
    setError('');
    try {
      if (desktop) await saveCloudKey(keyName, '');
      else if (toolName) await deleteToolCredential(toolName, keyName);
      setHasKey(false);
      toast.success('Key removed.');
      window.dispatchEvent(new Event(KEY_STATUS_CHANGED));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove the key');
    }
  };

  return (
    <div style={{ display: 'grid', gap: 6, width: '100%' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          className="ax-input"
          type="password"
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
          }}
          placeholder={hasKey ? (desktop ? 'Saved in secure storage' : 'Saved by the backend') : placeholder}
          disabled={!canManage}
          aria-label={`${keyName}`}
        />
        {hasKey && (
          <ConfirmButton onConfirm={() => void remove()} confirmLabel="Remove?">
            Remove
          </ConfirmButton>
        )}
      </div>
      {error && <span style={{ color: 'var(--ax-fault)', fontSize: 12 }}>{error}</span>}
    </div>
  );
}

const PROVIDERS = [
  { name: 'Anthropic', hint: 'Claude models', key: 'ANTHROPIC_API_KEY', placeholder: 'sk-ant-…', prefixes: ['claude-'] },
  { name: 'OpenAI', hint: 'GPT models', key: 'OPENAI_API_KEY', placeholder: 'sk-…', prefixes: ['gpt-', 'chatgpt-', 'o1', 'o3', 'o4'] },
  { name: 'Google', hint: 'Gemini models', key: 'GEMINI_API_KEY', placeholder: 'AI…', prefixes: ['gemini-'] },
  { name: 'OpenRouter', hint: 'Many providers through one key', key: 'OPENROUTER_API_KEY', placeholder: 'sk-or-…', prefixes: ['openrouter/'] },
  { name: 'Atlas Cloud', hint: 'Models routed through Atlas Cloud', key: 'ATLASCLOUD_API_KEY', placeholder: 'Atlas Cloud API key', prefixes: ['atlascloud/'] },
];

/** How many of the backend's models come from a provider, by model id prefix. */
export function providerModelCount(models: { id: string }[], prefixes: string[]): number {
  return models.filter((m) => prefixes.some((p) => m.id.startsWith(p))).length;
}

/** Browser mode: what the backend offers from this provider, read from its model list. */
function BackendProvider({ prefixes }: { prefixes: string[] }) {
  const models = useAppStore((s) => s.models);
  const loading = useAppStore((s) => s.modelsLoading);
  const count = providerModelCount(models, prefixes);
  if (loading && models.length === 0) return <Status ok={null} label="Checking…" />;
  return count > 0 ? (
    <Status ok label={`Set on the backend, ${count} model${count === 1 ? '' : 's'}`} />
  ) : (
    <Status ok={false} label="Not set on the backend" />
  );
}

function ModelsSection() {
  const settings = useAppStore((s) => s.settings);
  const update = useAppStore((s) => s.updateSettings);
  const desktop = isTauri();
  return (
    <Section
      id="models"
      title="Models and keys"
      lede={
        desktop
          ? 'Keys are kept in the secure storage of your operating system and sent only to the provider they belong to.'
          : 'In a browser, provider keys live on the AURIX backend (its environment or the desktop app), so this page shows which providers it offers. Tool keys can be saved here.'
      }
    >
      {PROVIDERS.map((p) => (
        <Row key={p.key} label={p.name} hint={p.hint}>
          {desktop ? <KeyInput keyName={p.key} placeholder={p.placeholder} /> : <BackendProvider prefixes={p.prefixes} />}
        </Row>
      ))}
      <Row label="Web search" hint="Tavily key for the web search tool">
        <KeyInput keyName="TAVILY_API_KEY" placeholder="tvly-…" toolName="web_search" />
      </Row>
      <Row label="Creativity" hint={`Temperature ${settings.temperature.toFixed(1)}. Lower is more focused, higher more varied.`}>
        <input
          type="range"
          className="ax-range"
          min={0}
          max={2}
          step={0.1}
          value={settings.temperature}
          onChange={(e) => update({ temperature: parseFloat(e.target.value) })}
          aria-label="Temperature"
        />
      </Row>
      <Row label="Longest answer" hint={`${settings.maxTokens.toLocaleString()} tokens`}>
        <input
          type="range"
          className="ax-range"
          min={256}
          max={32768}
          step={256}
          value={settings.maxTokens}
          onChange={(e) => update({ maxTokens: parseInt(e.target.value, 10) })}
          aria-label="Maximum tokens"
        />
      </Row>
    </Section>
  );
}

function VoiceSection() {
  const settings = useAppStore((s) => s.settings);
  const update = useAppStore((s) => s.updateSettings);
  const [stt, setStt] = useState<boolean | null>(null);
  const [tts, setTts] = useState<{ available: boolean; backend?: string; voice_id?: string } | null>(null);
  useEffect(() => {
    fetchSpeechHealth()
      .then((h) => setStt(h.available))
      .catch(() => setStt(false));
    fetchTtsHealth()
      .then(setTts)
      .catch(() => setTts({ available: false }));
  }, []);
  return (
    <Section id="voice" title="Voice" lede="Speak to AURIX with the microphone button and let it answer aloud. Speech is recognised and spoken by the AURIX backend.">
      <Row label="Voice input" hint="Show the microphone button. The microphone opens only while you speak.">
        <Switch checked={settings.speechEnabled} onChange={(v) => update({ speechEnabled: v })} label="Voice input" />
      </Row>
      <Row label="Speech recognition" hint="Turns what you say into text on the backend.">
        <Status ok={stt} label={stt === null ? 'Checking…' : stt ? 'Available' : 'Not installed on the backend'} />
      </Row>
      <Row label="Spoken replies" hint="Lets AURIX read replies aloud.">
        <Switch checked={settings.voiceOutputEnabled} onChange={(v) => update({ voiceOutputEnabled: v })} label="Spoken replies" />
      </Row>
      <Row label="Speak every reply" hint="Read each reply aloud as soon as it is finished.">
        <Switch
          checked={settings.voiceAutoplay && settings.voiceOutputEnabled}
          disabled={!settings.voiceOutputEnabled}
          onChange={(v) => update({ voiceAutoplay: v })}
          label="Speak every reply"
        />
      </Row>
      <Row label="Voice" hint="The speech engine and voice the backend uses.">
        <Status
          ok={tts?.available ?? null}
          label={tts === null ? 'Checking…' : tts.available ? `${tts.backend}${tts.voice_id ? `, ${tts.voice_id}` : ''}` : 'Not installed on the backend'}
        />
      </Row>
    </Section>
  );
}

function AppearanceSection() {
  const settings = useAppStore((s) => s.settings);
  const update = useAppStore((s) => s.updateSettings);
  const zones = useMemo(listTimeZones, []);
  const zone = resolveTimeZone(settings.timeZone);
  return (
    <Section id="appearance" title="Appearance">
      <Row label="AURIX Core effects" hint="Full draws 6,000 particles at up to 60 frames a second. Balanced draws fewer. Minimal draws the fewest, at most 30 frames a second and at lower resolution, for weak graphics.">
        <Segmented
          label="Effects"
          value={settings.effects}
          onChange={(v) => update({ effects: v })}
          options={[
            { value: 'full', label: 'Full' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'minimal', label: 'Minimal' },
          ]}
        />
      </Row>
      <Row label="Motion" hint="Reduced holds the Core still and shows its state by light and words only.">
        <Segmented
          label="Motion"
          value={settings.motion}
          onChange={(v) => update({ motion: v })}
          options={[
            { value: 'system', label: 'Like the system' },
            { value: 'reduced', label: 'Reduced' },
            { value: 'full', label: 'Full' },
          ]}
        />
      </Row>
      <Row label="Show frame rate" hint="Measured frames per second and drawing time, shown on Home.">
        <Switch checked={settings.showFrameRate} onChange={(v) => update({ showFrameRate: v })} label="Show frame rate" />
      </Row>
      <Row label="Time zone" hint={`Dates and times in answers use this zone. Now ${zone} (${utcOffsetLabel(zone)}).`}>
        <select className="ax-select" aria-label="Time zone" value={settings.timeZone} onChange={(e) => update({ timeZone: e.target.value })}>
          <option value="">Automatic ({deviceTimeZone()})</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </Row>
    </Section>
  );
}

function ConnectionSection() {
  const settings = useAppStore((s) => s.settings);
  const update = useAppStore((s) => s.updateSettings);
  const serverInfo = useAppStore((s) => s.serverInfo);
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const desktop = isTauri();
  const [src, setSrc] = useState<InferenceSource['kind']>('ollama');
  const [host, setHost] = useState('http://localhost:1234/v1');
  const [model, setModel] = useState('');
  const [engine, setEngine] = useState('lmstudio');
  const [key, setKey] = useState('');

  useEffect(() => {
    checkHealth().then(setHealthy);
  }, [settings.apiUrl, settings.apiKey]);
  useEffect(() => {
    if (!desktop) return;
    getInferenceSource()
      .then((s) => {
        setSrc(s.kind);
        if (s.host) setHost(s.host);
        if (s.model) setModel(s.model);
        if (s.engine) setEngine(s.engine);
      })
      .catch(() => {});
  }, [desktop]);

  return (
    <Section id="connection" title="Connection" lede="Where this window finds the AURIX backend.">
      <Row label="Backend" hint={serverInfo ? `${serverInfo.engine}, default model ${serverInfo.model}` : undefined}>
        <Status ok={healthy} label={healthy === null ? 'Checking…' : healthy ? 'Connected' : 'Not reachable'} />
      </Row>
      <Row label="Address" hint="Leave empty to use the address this window was opened from.">
        <input className="ax-input" value={settings.apiUrl} onChange={(e) => update({ apiUrl: e.target.value })} placeholder="http://localhost:8000" />
      </Row>
      <Row label="Access key" hint="Needed only if the backend was started with an API key.">
        <input
          className="ax-input"
          type="password"
          autoComplete="off"
          value={settings.apiKey}
          onChange={(e) => update({ apiKey: e.target.value })}
          placeholder="OPENJARVIS_API_KEY"
        />
      </Row>
      {desktop && (
        <>
          <Row label="Local models" hint="Where the desktop app runs models on this computer. Applies after a restart.">
            <select className="ax-select" value={src} onChange={(e) => setSrc(e.target.value as InferenceSource['kind'])}>
              <option value="ollama">Bundled Ollama</option>
              <option value="custom">My own OpenAI-compatible server</option>
            </select>
          </Row>
          {src === 'custom' && (
            <>
              <Row label="Server address">
                <input className="ax-input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="http://localhost:1234/v1" />
              </Row>
              <Row label="Model">
                <input className="ax-input" value={model} onChange={(e) => setModel(e.target.value)} placeholder="qwen2.5-7b-instruct" />
              </Row>
              <Row label="Server type">
                <select className="ax-select" value={engine} onChange={(e) => setEngine(e.target.value)}>
                  <option value="lmstudio">LM Studio</option>
                  <option value="vllm">vLLM</option>
                  <option value="sglang">SGLang</option>
                  <option value="llamacpp">llama.cpp</option>
                  <option value="mlx">MLX</option>
                </select>
              </Row>
              <Row label="Server key" hint="Only if your server needs one.">
                <input className="ax-input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Leave empty if none" />
              </Row>
            </>
          )}
          <Row label="">
            <button
              type="button"
              className="ax-btn"
              onClick={async () => {
                try {
                  await setInferenceSource(
                    src === 'custom' ? { kind: 'custom', host, model, engine, apiKey: key || undefined } : { kind: 'ollama' },
                  );
                  toast.success('Saved. Restart AURIX to use it.');
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Could not save');
                }
              }}
            >
              Save model source
            </button>
          </Row>
        </>
      )}
    </Section>
  );
}

type MemoryStatus = { kind: 'loading' } | { kind: 'ready'; stats: MemoryStats } | { kind: 'error'; message: string };

/** Memory status line: real failure detail and a retry, never a fake "connected". */
export function MemoryStatusLine({ status, onRetry }: { status: MemoryStatus; onRetry: () => void }) {
  if (status.kind === 'loading') return <Status ok={null} label="Checking…" />;
  if (status.kind === 'error')
    return (
      <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="ax-tag ax-tag--fault">Unavailable</span>
        <span style={{ fontSize: 12.5, color: 'var(--ax-text-2)' }}>{status.message}</span>
        <button type="button" className="ax-btn ax-btn--ghost ax-btn--sm" onClick={onRetry}>
          Retry
        </button>
      </span>
    );
  if (status.stats.backend === 'none') return <Status ok={false} label="Not configured" />;
  return <Status ok label={`${status.stats.backend}, ${status.stats.entries.toLocaleString()} memories`} />;
}

function MemorySection() {
  const [status, setStatus] = useState<MemoryStatus>({ kind: 'loading' });
  const [config, setConfig] = useState<MemoryConfig | null>(null);
  const req = useRef(0);
  const navigate = useNavigate();
  const refresh = useCallback(async () => {
    const mine = ++req.current;
    setStatus({ kind: 'loading' });
    try {
      const stats = await getMemoryStats();
      if (mine === req.current) setStatus({ kind: 'ready', stats });
    } catch (e) {
      if (mine === req.current) setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);
  useEffect(() => {
    void refresh();
    getMemoryConfig().then(setConfig).catch(() => setConfig(null));
  }, [refresh]);
  return (
    <Section id="memory" title="Memory" lede="How AURIX uses what it remembers. These values come from the backend's configuration file.">
      <Row label="Status">
        <MemoryStatusLine status={status} onRetry={() => void refresh()} />
      </Row>
      {config && (
        <>
          <Row label="Use memories in answers">
            <span className="ax-muted">{config.context_from_memory ? 'Yes' : 'No'}</span>
          </Row>
          <Row label="Memories per answer">
            <span className="ax-muted ax-num">up to {config.context_top_k}, at least {config.context_min_score} relevant, at most {config.context_max_tokens.toLocaleString()} tokens</span>
          </Row>
        </>
      )}
      <Row label="">
        <button type="button" className="ax-btn" onClick={() => navigate('/memory')}>
          Open Memory
        </button>
      </Row>
    </Section>
  );
}

function DataSection() {
  const conversations = useAppStore((s) => s.conversations);
  const exportAll = () => {
    const data = localStorage.getItem('openjarvis-conversations') || '{}';
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `aurix-conversations-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importAll = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target?.result as string);
          if (data.version !== 1 || typeof data.conversations !== 'object') throw new Error('not an AURIX export');
          localStorage.setItem('openjarvis-conversations', JSON.stringify(data));
          useAppStore.getState().loadConversations();
          toast.success('Conversations imported.');
        } catch (err) {
          toast.error(`That file could not be imported: ${err instanceof Error ? err.message : err}`);
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };
  return (
    <Section id="data" title="Your data" lede="Conversations are stored in this window's storage on this device.">
      <Row label="Conversations" hint={`${conversations.length} stored`}>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="ax-btn ax-btn--sm" onClick={exportAll}>
            <Download size={13} /> Export
          </button>
          <button type="button" className="ax-btn ax-btn--sm" onClick={importAll}>
            <Upload size={13} /> Import
          </button>
        </div>
      </Row>
      <Row label="Delete all conversations" hint="This cannot be undone. Export first if you want a copy.">
        <ConfirmButton
          confirmLabel="Delete all for good?"
          onConfirm={() => {
            localStorage.removeItem('openjarvis-conversations');
            useAppStore.getState().loadConversations();
            toast.success('All conversations deleted.');
          }}
        >
          <Trash2 size={13} /> Delete all
        </ConfirmButton>
      </Row>
    </Section>
  );
}

function AboutSection() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then(setVersion)
      .catch(() => {});
  }, []);
  return (
    <Section id="about" title="About">
      <div className="ax-set__about">
        <p>
          <strong>AURIX</strong> is a voice-first personal assistant that runs on your own computer.
          {version && <span className="ax-faint ax-num"> Version {version}.</span>}
        </p>
        <p className="ax-faint">
          Its backend is derived from OpenJarvis (Stanford SAIL, Apache License 2.0); see the NOTICE file in the source.
        </p>
        <p>
          <a href="https://github.com/DiegoSxnpai/aurix" target="_blank" rel="noreferrer noopener">
            Source code on GitHub
          </a>
        </p>
      </div>
    </Section>
  );
}

export function Settings() {
  const location = useLocation();
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Follow #section links from elsewhere (title bar, notices).
  useEffect(() => {
    const id = location.hash.replace('#', '');
    if (!id) return;
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ block: 'start' });
      setActive(id);
    }
  }, [location.hash]);

  // Highlight the section in view.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { root, rootMargin: '0px 0px -70% 0px' },
    );
    for (const s of SECTIONS) {
      const el = document.getElementById(s.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, []);

  return (
    <div className="ax-screen" ref={scrollRef}>
      <div className="ax-set">
        <nav className="ax-set__nav" aria-label="Settings sections">
          <h1 className="ax-h1" style={{ fontSize: 24, marginBottom: 14 }}>
            Settings
          </h1>
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className="ax-set__link"
              aria-current={active === s.id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(s.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                setActive(s.id);
                history.replaceState(null, '', `#${s.id}`);
              }}
            >
              {s.label}
            </a>
          ))}
          <p className="ax-faint" style={{ fontSize: 12, marginTop: 18, lineHeight: 1.5 }}>
            Changes apply at once.
          </p>
        </nav>
        <div className="ax-set__body">
          <ModelsSection />
          <VoiceSection />
          <AppearanceSection />
          <ConnectionSection />
          <MemorySection />
          <DataSection />
          <AboutSection />
          <Notice>Personality, language, voice choice and the wake word arrive with the voice engine in the next milestones.</Notice>
        </div>
      </div>
    </div>
  );
}
