import { useEffect, useRef } from 'react';
import partsUrl from './sobhi-lobby.webp';
import { drawPresenter } from './presenter-motion';

export function LobbyPresenter({ waving, playing }: { waving: boolean; playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const waveStart = useRef<number | null>(null);
  const playStart = useRef<number | null>(null);

  useEffect(() => { waveStart.current = waving ? performance.now() : null; }, [waving]);
  useEffect(() => { playStart.current = playing ? performance.now() : null; }, [playing]);

  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext('2d');
    if (!surface || !ctx) return;
    const parts = new Image();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const start = performance.now();
    const elapsed = (now: number, stamp: number | null) => stamp === null ? -1 : (now - stamp) / 1000;
    function paint(now: number) {
      if (!ctx) return;
      const still = reduced.matches;
      drawPresenter(ctx, parts, still ? 0 : elapsed(now, start),
        still ? -1 : elapsed(now, waveStart.current), still ? -1 : elapsed(now, playStart.current));
      if (!still) frame = requestAnimationFrame(paint);
    }
    const restart = () => {
      cancelAnimationFrame(frame);
      if (parts.naturalWidth) paint(performance.now());
    };
    parts.onload = () => {
      restart();
      surface.dataset.ready = 'true';
    };
    parts.src = partsUrl;
    reduced.addEventListener('change', restart);
    return () => {
      parts.onload = null;
      cancelAnimationFrame(frame);
      reduced.removeEventListener('change', restart);
    };
  }, []);

  return <canvas ref={canvas} className="sobhi-lobby" width={640} height={640} />;
}
