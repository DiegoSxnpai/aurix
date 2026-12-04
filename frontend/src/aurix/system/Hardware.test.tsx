import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SystemReading } from './systemStream';
import { formatBytes, formatDiskRate, formatRate, formatUptime } from './format';
import { Hardware } from './Hardware';

const GB = 1024 ** 3;

function reading(overrides: Partial<SystemReading> = {}): SystemReading {
  return {
    timestamp: 1,
    interval_s: 2,
    platform: 'Windows',
    uptime_s: 3 * 3600 + 120,
    cpu: { percent: 23.4, per_core: [10, 40, 5, 38.6], count: 4, freq_mhz: 3600 },
    memory: { total: 32 * GB, used: 12.5 * GB, percent: 39 },
    disk: { path: 'C:\\', total: 1000 * GB, used: 400 * GB, percent: 40, read_bps: 1024 * 1024 * 3, write_bps: 2048 },
    network: { sent_bps: 125_000, recv_bps: 2_500_000 },
    gpus: [
      {
        index: 0,
        name: 'NVIDIA GeForce RTX 4060',
        util_percent: 61,
        mem_used: 3 * GB,
        mem_total: 8 * GB,
        temp_c: 58,
        power_w: 72.4,
      },
    ],
    battery: null,
    processes: 250,
    ...overrides,
  };
}

describe('formatters', () => {
  it('formats sizes, rates and uptime', () => {
    expect(formatBytes(12.5 * GB)).toBe('12.5 GB');
    expect(formatBytes(512 * GB)).toBe('512 GB');
    expect(formatBytes(300 * 1024 ** 2)).toBe('300 MB');
    expect(formatBytes(null)).toBe('–');
    expect(formatRate(2_500_000)).toBe('20.0 Mbit/s');
    expect(formatRate(125)).toBe('1 kbit/s');
    expect(formatRate(null)).toBe('–');
    expect(formatDiskRate(3 * 1024 ** 2)).toBe('3.0 MB/s');
    expect(formatDiskRate(2048)).toBe('2 KB/s');
    expect(formatUptime(3 * 3600 + 120)).toBe('3 h 2 min');
    expect(formatUptime(2 * 86400 + 5 * 3600)).toBe('2 d 5 h');
    expect(formatUptime(59)).toBe('0 min');
  });
});

describe('Hardware', () => {
  it('shows the measured values, including the GPU', () => {
    const html = renderToStaticMarkup(<Hardware r={reading()} cpuHistory={[10, 20, 30]} gpuHistory={[50, 61]} />);
    expect(html).toContain('23%');
    expect(html).toContain('3.60 GHz');
    expect(html).toContain('4 threads');
    expect(html).toContain('12.5 GB of 32.0 GB');
    expect(html).toContain('RTX 4060');
    expect(html).toContain('58 °C');
    expect(html).toContain('72 W');
    expect(html).toContain('Video memory 3.0 GB of 8.0 GB');
    expect(html).toContain('Down 20.0 Mbit/s');
    expect(html).toContain('Load per core: 10, 40, 5, 39 percent');
    expect(html).toContain('<polyline');
  });

  it('omits sections the machine does not have instead of showing placeholders', () => {
    const html = renderToStaticMarkup(<Hardware r={reading({ gpus: [] })} cpuHistory={[]} gpuHistory={[]} />);
    expect(html).not.toContain('Graphics');
    expect(html).not.toContain('Battery');
    expect(html).not.toContain('<polyline');
  });

  it('shows unknown values as a dash on the first reading', () => {
    const html = renderToStaticMarkup(
      <Hardware
        r={reading({
          cpu: { percent: null, per_core: null, count: 4, freq_mhz: null },
          network: { sent_bps: null, recv_bps: null },
        })}
        cpuHistory={[]}
        gpuHistory={[]}
      />,
    );
    expect(html).toContain('Down –');
    expect(html).not.toContain('Load per core');
  });

  it('marks high load', () => {
    const html = renderToStaticMarkup(
      <Hardware r={reading({ memory: { total: 16 * GB, used: 15 * GB, percent: 94 } })} cpuHistory={[]} gpuHistory={[]} />,
    );
    expect(html).toContain('ax-meter is-hot');
    expect(html).toMatch(/ax-num is-hot">94%/);
    expect(html).not.toMatch(/ax-num is-hot">23%/);
  });

  it('shows a low battery in amber only when unplugged', () => {
    const low = renderToStaticMarkup(
      <Hardware r={reading({ battery: { percent: 12, plugged: false } })} cpuHistory={[]} gpuHistory={[]} />,
    );
    expect(low).toContain('On battery');
    expect(low).toMatch(/ax-num is-hot">12%/);
    const charging = renderToStaticMarkup(
      <Hardware r={reading({ battery: { percent: 12, plugged: true } })} cpuHistory={[]} gpuHistory={[]} />,
    );
    expect(charging).toContain('Charging');
    expect(charging).not.toMatch(/ax-num is-hot">12%/);
  });
});
