import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../../lib/store';
import type { CoreView } from '../state/core';
import { CoreDriver, type CoreStats } from './driver';

declare global {
  interface Window {
    /** Live frame statistics of the mounted Core, for measurement scripts. */
    __aurixCore?: CoreStats;
  }
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

interface Props {
  view: CoreView;
  runningTools: number;
  className?: string;
}

/**
 * The AURIX Core: a WebGL2 scene (Canvas2D where WebGL2 is missing) whose
 * every movement comes from the derived state and its live signal.
 */
export function AurixCore({ view, runningTools, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const driverRef = useRef<CoreDriver | null>(null);
  const effects = useAppStore((s) => s.settings.effects);
  const motion = useAppStore((s) => s.settings.motion);
  const showFrameRate = useAppStore((s) => s.settings.showFrameRate);
  const systemReduced = usePrefersReducedMotion();
  const reduced = motion === 'reduced' || (motion === 'system' && systemReduced);
  const [stats, setStats] = useState<CoreStats | null>(null);

  // One driver per canvas and effects level.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const driver = new CoreDriver(canvas, effects);
    driverRef.current = driver;
    window.__aurixCore = driver.stats;

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) driver.resize(r.width, r.height);
    });
    ro.observe(canvas);

    let onScreen = true;
    const io = new IntersectionObserver((entries) => {
      onScreen = entries[0]?.isIntersecting ?? true;
      driver.setVisibility(!document.hidden, onScreen);
    });
    io.observe(canvas);

    const onVisibility = () => driver.setVisibility(!document.hidden, onScreen);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      io.disconnect();
      ro.disconnect();
      driver.dispose();
      driverRef.current = null;
      if (window.__aurixCore === driver.stats) delete window.__aurixCore;
    };
  }, [effects]);

  useEffect(() => {
    driverRef.current?.setInput({ state: view.state, signal: view.signal, runningTools });
  }, [view.state, view.signal, runningTools, effects]);

  useEffect(() => {
    driverRef.current?.setReducedMotion(reduced);
  }, [reduced, effects]);

  // The optional frame-rate readout polls the driver's own counters once a second.
  useEffect(() => {
    if (!showFrameRate) {
      setStats(null);
      return;
    }
    const id = setInterval(() => {
      const s = driverRef.current?.stats;
      if (s) setStats({ ...s });
    }, 1000);
    return () => clearInterval(id);
  }, [showFrameRate]);

  return (
    <div className={`ax-core ${className ?? ''}`} data-state={view.state}>
      <canvas ref={canvasRef} className="ax-core__canvas" aria-hidden="true" />
      {stats && (
        <dl className="ax-core__fps" aria-live="off">
          <div><dt>Renderer</dt><dd>{stats.renderer === 'webgl2' ? 'WebGL2' : stats.renderer === 'canvas2d' ? 'Canvas2D' : 'none'}</dd></div>
          <div><dt>Particles</dt><dd>{stats.particles.toLocaleString()}</dd></div>
          <div><dt>Frame rate</dt><dd>{stats.running ? `${stats.fps} of ${stats.cap} fps` : 'paused'}</dd></div>
          <div><dt>CPU per frame</dt><dd>{stats.frameMs.toFixed(2)} ms</dd></div>
        </dl>
      )}
    </div>
  );
}
