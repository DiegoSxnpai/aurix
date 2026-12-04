import { useSystemStream, type SystemReading } from './systemStream';

const GB = 1024 ** 3;

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '–';
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 100 * GB ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function formatRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '–';
  const bits = bps * 8;
  if (bits >= 1e9) return `${(bits / 1e9).toFixed(1)} Gbit/s`;
  if (bits >= 1e6) return `${(bits / 1e6).toFixed(1)} Mbit/s`;
  if (bits >= 1e3) return `${(bits / 1e3).toFixed(0)} kbit/s`;
  return `${Math.round(bits)} bit/s`;
}

export function formatDiskRate(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '–';
  if (bps >= 1024 ** 2) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

function pct(v: number | null | undefined): string {
  return v === null || v === undefined ? '–' : `${Math.round(v)}%`;
}

function Meter({ value, tone = 'accent' }: { value: number | null | undefined; tone?: 'accent' | 'amber' }) {
  const v = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, value));
  return (
    <span className={`jv-meter jv-meter--${tone}`} aria-hidden="true">
      <span className="jv-meter__fill" style={{ transform: `scaleX(${v / 100})` }} />
    </span>
  );
}

function Trace({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 26;
  const step = w / (60 - 1);
  const offset = w - (values.length - 1) * step;
  const points = values
    .map((v, i) => `${(offset + i * step).toFixed(1)},${(h - (Math.max(0, Math.min(100, v)) / 100) * h).toFixed(1)}`)
    .join(' ');
  return (
    <svg className="jv-trace" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <polyline points={points} />
    </svg>
  );
}

function CoreBars({ cores }: { cores: number[] }) {
  return (
    <span className="jv-cores" aria-label={`Load per core: ${cores.map((c) => Math.round(c)).join(', ')} percent`}>
      {cores.map((c, i) => (
        <span key={i} className="jv-cores__bar">
          <span style={{ transform: `scaleY(${Math.max(0.04, c / 100)})` }} />
        </span>
      ))}
    </span>
  );
}

function hot(v: number | null | undefined, limit: number): boolean {
  return v !== null && v !== undefined && v >= limit;
}

export function Readings({ r, cpuHistory, gpuHistory }: { r: SystemReading; cpuHistory: number[]; gpuHistory: number[] }) {
  const gpu = r.gpus[0];
  const memTone = hot(r.memory.percent, 90) ? 'amber' : 'accent';
  return (
    <dl className="jv-readings">
      <div className="jv-reading">
        <dt>Processor</dt>
        <dd className="jv-reading__value">
          <span className={hot(r.cpu.percent, 90) ? 'jv-num jv-num--amber' : 'jv-num'}>{pct(r.cpu.percent)}</span>
          {r.cpu.freq_mhz ? <span className="jv-unit">{(r.cpu.freq_mhz / 1000).toFixed(2)} GHz</span> : null}
        </dd>
        <dd className="jv-reading__wide">
          {r.cpu.per_core ? <CoreBars cores={r.cpu.per_core} /> : <Meter value={r.cpu.percent} />}
          <Trace values={cpuHistory} label="Processor load, last two minutes" />
        </dd>
      </div>

      <div className="jv-reading">
        <dt>Memory</dt>
        <dd className="jv-reading__value">
          <span className={memTone === 'amber' ? 'jv-num jv-num--amber' : 'jv-num'}>{pct(r.memory.percent)}</span>
          <span className="jv-unit">
            {formatBytes(r.memory.used)} of {formatBytes(r.memory.total)}
          </span>
        </dd>
        <dd className="jv-reading__wide">
          <Meter value={r.memory.percent} tone={memTone} />
        </dd>
      </div>

      {gpu && (
        <div className="jv-reading">
          <dt title={gpu.name}>
            Graphics <span className="jv-dt-sub">{gpu.name.replace(/^NVIDIA (GeForce )?/, '')}</span>
          </dt>
          <dd className="jv-reading__value">
            <span className="jv-num">{pct(gpu.util_percent)}</span>
            <span className="jv-unit">
              {gpu.temp_c !== null && (
                <span className={hot(gpu.temp_c, 83) ? 'jv-amber' : undefined}>{Math.round(gpu.temp_c)} °C</span>
              )}
              {gpu.power_w !== null && <span>{Math.round(gpu.power_w)} W</span>}
            </span>
          </dd>
          <dd className="jv-reading__wide">
            <Meter value={gpu.util_percent} />
            <Trace values={gpuHistory} label="Graphics load, last two minutes" />
          </dd>
          {gpu.mem_total ? (
            <dd className="jv-reading__sub">
              Video memory {formatBytes(gpu.mem_used)} of {formatBytes(gpu.mem_total)}
            </dd>
          ) : null}
        </div>
      )}

      <div className="jv-reading">
        <dt>Disk {r.disk.path}</dt>
        <dd className="jv-reading__value">
          <span className={hot(r.disk.percent, 92) ? 'jv-num jv-num--amber' : 'jv-num'}>{pct(r.disk.percent)}</span>
          <span className="jv-unit">
            {formatBytes(r.disk.used)} of {formatBytes(r.disk.total)}
          </span>
        </dd>
        <dd className="jv-reading__sub jv-pair">
          <span>Read {formatDiskRate(r.disk.read_bps)}</span>
          <span>Write {formatDiskRate(r.disk.write_bps)}</span>
        </dd>
      </div>

      <div className="jv-reading">
        <dt>Network</dt>
        <dd className="jv-reading__sub jv-reading__sub--lead jv-pair">
          <span>Down {formatRate(r.network.recv_bps)}</span>
          <span>Up {formatRate(r.network.sent_bps)}</span>
        </dd>
      </div>

      {r.battery && (
        <div className="jv-reading">
          <dt>Battery</dt>
          <dd className="jv-reading__value">
            <span className={!r.battery.plugged && r.battery.percent <= 15 ? 'jv-num jv-num--amber' : 'jv-num'}>
              {pct(r.battery.percent)}
            </span>
            <span className="jv-unit">{r.battery.plugged ? 'Charging' : 'On battery'}</span>
          </dd>
        </div>
      )}
    </dl>
  );
}

export function TelemetryPanel() {
  const { status, reading, cpuHistory, gpuHistory, problem } = useSystemStream(2);

  return (
    <section className="jv-panel" aria-labelledby="jv-telemetry-title">
      <header className="jv-panel__head">
        <h2 id="jv-telemetry-title">System</h2>
        <span className={`jv-live jv-live--${status}`}>
          {status === 'live' && reading ? `Up ${formatUptime(reading.uptime_s)}` : status === 'connecting' ? 'Connecting' : 'No readings'}
        </span>
      </header>
      {reading ? (
        <Readings r={reading} cpuHistory={cpuHistory} gpuHistory={gpuHistory} />
      ) : (
        <p className="jv-panel__note">
          {status === 'connecting' ? 'Waiting for the first reading.' : problem}
        </p>
      )}
      {reading && status === 'unavailable' && problem && (
        <p className="jv-panel__note jv-panel__note--warn">Last reading shown. {problem}. Retrying.</p>
      )}
    </section>
  );
}
