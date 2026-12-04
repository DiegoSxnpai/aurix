import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmButton, formatBytes, relativeTime, Segmented, Switch } from './index';

describe('relativeTime', () => {
  const now = new Date(2026, 11, 4, 12, 0).getTime();
  it('reads naturally for recent moments', () => {
    expect(relativeTime(now - 10_000, now)).toBe('just now');
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(relativeTime(new Date(2026, 11, 3, 8, 0).getTime(), now)).toBe('yesterday');
  });
  it('never reports the future', () => {
    expect(relativeTime(now + 60_000, now)).toBe('just now');
  });
});

describe('formatBytes', () => {
  it('scales units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(8 * 1024 ** 3)).toBe('8.0 GB');
    expect(formatBytes(null)).toBe('–');
  });
});

describe('controls', () => {
  it('expose their state to assistive technology', () => {
    const sw = renderToStaticMarkup(<Switch checked label="Voice input" onChange={() => {}} />);
    expect(sw).toContain('role="switch"');
    expect(sw).toContain('aria-checked="true"');
    const seg = renderToStaticMarkup(
      <Segmented label="Effects" value="full" onChange={() => {}} options={[{ value: 'full', label: 'Full' }, { value: 'minimal', label: 'Minimal' }]} />,
    );
    expect(seg).toContain('aria-pressed="true">Full');
    expect(seg).toContain('aria-pressed="false">Minimal');
    expect(renderToStaticMarkup(<ConfirmButton onConfirm={() => {}}>Delete</ConfirmButton>)).toContain('Delete');
  });
});
