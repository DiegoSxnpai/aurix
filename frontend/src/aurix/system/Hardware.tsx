import type { ReactNode } from 'react';
import type { SystemReading } from './systemStream';
import { formatBytes, formatDiskRate, formatRate, isHot, pct } from './format';
import { HISTORY_LENGTH } from './systemStream';

function Meter({ value, hot }: { value: number | null | undefined; hot?: boolean }) {
  const v = value === null || value === undefined ? 0 : Math.max(0, Math.min(100, value));
  return (
    <span className={`ax-meter${hot ? ' is-hot' : ''}`} aria-hidden="true">
      <span style={{ transform: `scaleX(${v / 100})` }} />
    </span>
  );
}

/** Load over the last two minutes (one reading every 2 s). */
function Trace({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const w = 240;
  const h = 56;
  const step = w / (HISTORY_LENGTH - 1);
  const x0 = w - (values.length - 1) * step;
  const pts = values.map((v, i) => `${(x0 + i * step).toFixed(1)},${(h - (Math.max(0, Math.min(100, v)) / 100) * (h - 2) - 1).toFixed(1)}`);
  return (
    <svg className="ax-trace" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <polygon points={`${x0.toFixed(1)},${h} ${pts.join(' ')} ${w},${h}`} />
      <polyline points={pts.join(' ')} />
    </svg>
  );
}

function CoreBars({ cores }: { cores: number[] }) {
  return (
    <span className="ax-cores" aria-label={`Load per core: ${cores.map((c) => Math.round(c)).join(', ')} percent`}>
      {cores.map((c, i) => (
        <span key={i}>
          <span style={{ transform: `scaleY(${Math.max(0.04, c / 100)})` }} />
        </span>
      ))}
    </span>
  );
}

function Tile({ title, sub, value, hot, unit, children, wide }: {
  title: string;
  sub?: string;
  value?: string;
  hot?: boolean;
  unit?: ReactNode;
  children?: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={`ax-panel ax-tile${wide ? ' ax-tile--wide' : ''}`}>
      <header className="ax-tile__head">
        <h3 className="ax-tile__title" title={sub}>
          {title}
          {sub && <span className="ax-faint"> {sub}</span>}
        </h3>
      </header>
      {value !== undefined && (
        <div className="ax-tile__value">
          <span className={`ax-num${hot ? ' is-hot' : ''}`}>{value}</span>
          {unit && <span className="ax-tile__unit">{unit}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Live readings of the host, one tile per part it actually has. */
export function Hardware({ r, cpuHistory, gpuHistory }: { r: SystemReading; cpuHistory: number[]; gpuHistory: number[] }) {
  const gpu = r.gpus[0];
  return (
    <div className="ax-tiles">
      <Tile
        wide
        title="Processor"
        sub={r.cpu.count ? `${r.cpu.count} threads` : undefined}
        value={pct(r.cpu.percent)}
        hot={isHot(r.cpu.percent, 90)}
        unit={r.cpu.freq_mhz ? `${(r.cpu.freq_mhz / 1000).toFixed(2)} GHz` : undefined}
      >
        <Trace values={cpuHistory} label="Processor load, last two minutes" />
        {r.cpu.per_core ? <CoreBars cores={r.cpu.per_core} /> : <Meter value={r.cpu.percent} />}
      </Tile>

      {gpu && (
        <Tile
          wide
          title="Graphics"
          sub={gpu.name.replace(/^NVIDIA (GeForce )?/, '')}
          value={pct(gpu.util_percent)}
          unit={
            <>
              {gpu.temp_c !== null && <span className={isHot(gpu.temp_c, 83) ? 'is-hot' : undefined}>{Math.round(gpu.temp_c)} °C</span>}
              {gpu.power_w !== null && <span>{Math.round(gpu.power_w)} W</span>}
            </>
          }
        >
          <Trace values={gpuHistory} label="Graphics load, last two minutes" />
          {gpu.mem_total ? (
            <div className="ax-tile__row">
              <span>
                Video memory {formatBytes(gpu.mem_used)} of {formatBytes(gpu.mem_total)}
              </span>
              <Meter value={gpu.mem_used && gpu.mem_total ? (gpu.mem_used / gpu.mem_total) * 100 : null} />
            </div>
          ) : null}
        </Tile>
      )}

      <Tile title="Memory" value={pct(r.memory.percent)} hot={isHot(r.memory.percent, 90)} unit={`${formatBytes(r.memory.used)} of ${formatBytes(r.memory.total)}`}>
        <Meter value={r.memory.percent} hot={isHot(r.memory.percent, 90)} />
      </Tile>

      <Tile title="Disk" sub={r.disk.path} value={pct(r.disk.percent)} hot={isHot(r.disk.percent, 92)} unit={`${formatBytes(r.disk.used)} of ${formatBytes(r.disk.total)}`}>
        <Meter value={r.disk.percent} hot={isHot(r.disk.percent, 92)} />
        <div className="ax-tile__pair">
          <span>Read {formatDiskRate(r.disk.read_bps)}</span>
          <span>Write {formatDiskRate(r.disk.write_bps)}</span>
        </div>
      </Tile>

      <Tile title="Network">
        <div className="ax-tile__pair ax-tile__pair--lead">
          <span>Down {formatRate(r.network.recv_bps)}</span>
          <span>Up {formatRate(r.network.sent_bps)}</span>
        </div>
      </Tile>

      {r.battery && (
        <Tile
          title="Battery"
          value={pct(r.battery.percent)}
          hot={!r.battery.plugged && r.battery.percent <= 15}
          unit={r.battery.plugged ? 'Charging' : 'On battery'}
        >
          <Meter value={r.battery.percent} hot={!r.battery.plugged && r.battery.percent <= 15} />
        </Tile>
      )}
    </div>
  );
}
