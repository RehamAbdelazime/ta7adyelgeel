export const JOIN_WAVE_MS = 3000;
export type HostAction = 'idle' | 'wave' | 'present' | 'think' | 'watch' | 'urgent'
  | 'shock' | 'cheer' | 'cup' | 'applause';

// Full drawings in buddy-host.webp, eight per row. Each pair gives
// the end time (seconds) and the frame to hold until then.
type Sequence = readonly (readonly [number, number])[];
const welcome: Sequence = [
  [.14,0],[.24,1],[.34,2],[.44,3],[.55,4],[.7,5],[.84,6],[1.02,7],
  [1.16,6],[1.34,5],[1.49,6],[1.68,7],[1.82,6],[2,5],[2.14,6],
  [2.3,5],[2.46,4],[2.57,3],[2.68,2],[2.8,1],[3,0],
];
const ponder: Sequence = [[.6,8],[1.6,9],[3.1,10],[3.9,9],[4.8,8]];
const watch: Sequence = [[.46,12],[.78,13],[1.14,14],[1.69,15],[1.9,14],[2.2,12]];
const defeat: Sequence = [[.48,16],[1,17],[1.65,18],[2.8,19],[3.4,18],[4,16]];
const trophy: Sequence = [[.4,20],[.68,21],[.92,22],[2.65,23],[3,22],[3.4,21],[4.2,20]];
const show: Sequence = [[.24,0],[.4,1],[.55,2],[.7,3],[.96,4],[2.6,11],[3.4,8]];
const rest: Sequence = [[2.6,0],[4.2,8],[5,0],[5.8,33],[7.3,32],[8,33],[10,0],
  [11,34],[12.6,35],[13.3,34],[15,0],[16,9],[17,10],[18,8],[22,0]];

function pick(sequence: Sequence, t: number) {
  for (const [until, frame] of sequence) if (t < until) return frame;
  return sequence[sequence.length - 1][1];
}

export function hostFrame(action: HostAction, seconds: number, still = false) {
  const t = still ? 0 : seconds;
  let frame = 0, x = 0, rise = 0, mirror = false;
  switch (action) {
    case 'idle': {
      const time = t % 21;
      if (time >= 18 && time < 20.4) {
        // Two short trips. Turn at the far end, finish back at the anchor.
        const trip = time - 18;
        mirror = trip < 1.2;
        x = -90 * (mirror ? trip : 2.4 - trip);
        frame = 24 + Math.floor((trip % 1.2) * 8 / 1.2) % 8;
      } else frame = pick(rest, time);
      break;
    }
    case 'wave': frame = still ? 38 : pick(welcome, t % (JOIN_WAVE_MS / 1000)); break;
    case 'present': frame = still ? 11 : pick(show, t); break;
    case 'think': frame = still ? 9 : pick(ponder, t % 4.8); break;
    case 'watch': case 'urgent':
      frame = still ? 14 : pick(watch, (t * (action === 'urgent' ? 1.6 : 1)) % 2.2);
      break;
    case 'shock': frame = still ? 18 : pick(defeat, t); break;
    case 'cup':
      frame = still ? 23 : t < 1 ? 8 : pick(trophy, t - 1);
      if (frame === 23) rise = 12 * Math.sin((t - 1.92) * Math.PI / 1.73) ** 2;
      break;
    case 'applause': case 'cheer': {
      const elapsed = t - (action === 'applause' ? 1 : 0);
      const lift = elapsed < 0 || elapsed > 2 ? 0 : (1 - Math.cos(elapsed * 5 * Math.PI)) / 2;
      frame = still ? 37 : elapsed < 0 ? 8 : lift >= .5 ? 37 : 36;
      rise = 16 * lift;
      break;
    }
  }
  const height = frame === 23 ? 294 : (frame === 34 || frame === 35) ? 308 : frame >= 24 && frame < 32 ? 320 : 320 + 4 * Math.sin(t * 2.5);
  return { frame, x, rise, mirror, height };
}

export function drawHost(ctx: CanvasRenderingContext2D, sheet: CanvasImageSource,
  action: HostAction, seconds: number, still: boolean, anchor = 0) {
  const { frame, x, rise, mirror, height } = hostFrame(action, seconds, still);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.save();
  ctx.translate(ctx.canvas.width / 2 + (x + anchor) * 2, 590 - rise * 2);
  ctx.scale(mirror ? -2 : 2, 2);
  ctx.drawImage(sheet, frame % 8 * 320, Math.floor(frame / 8) * 320, 320, 320, -160, -height, 320, height);
  ctx.restore();
}
