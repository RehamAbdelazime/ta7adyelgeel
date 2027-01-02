import { useEffect, useRef } from 'react';
import sheetUrl from './buddy-host.webp';
import { drawHost, hostFrame, type HostAction } from './buddy-motion';

const sheet = new Image();
sheet.src = sheetUrl;

export function BuddyHost({ action, line }: { action: HostAction; line?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const idle = useRef(0);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let start = -1;
    const resume = idle.current;
    // Pause a lobby walk at its current stage position for greetings.
    const anchor = action === 'wave' || action === 'present' ? hostFrame('idle', resume).x : 0;
    const paint = (now: number) => {
      if (start < 0) start = now;
      const elapsed = (now - start) / 1000;
      if (action === 'idle') idle.current = resume + elapsed;
      drawHost(ctx, sheet, action, action === 'idle' ? idle.current : elapsed,
        reduced.matches, reduced.matches ? 0 : anchor);
      if (!reduced.matches) frame = requestAnimationFrame(paint);
    };
    const refresh = () => {
      cancelAnimationFrame(frame);
      if (sheet.naturalWidth) paint(performance.now());
    };
    sheet.addEventListener('load', refresh);
    reduced.addEventListener('change', refresh);
    refresh();
    return () => {
      sheet.removeEventListener('load', refresh);
      reduced.removeEventListener('change', refresh);
      cancelAnimationFrame(frame);
    };
  }, [action]);

  return <>
    <canvas ref={canvas} className="buddy-host" width={800} height={640} />
    {line && <span className="sobhi-line">{line}</span>}
  </>;
}
