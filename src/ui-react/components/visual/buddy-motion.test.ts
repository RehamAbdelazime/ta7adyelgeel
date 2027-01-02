import { describe, expect, it } from 'vitest';
import { hostFrame, JOIN_WAVE_MS, type HostAction } from './buddy-motion';

const actions: HostAction[] = ['idle','wave','present','think','watch','urgent','shock','cheer','cup','applause'];

describe('Buddy host', () => {
  it('uses valid frames and stays still for reduced motion', () => {
    const seen = new Set<number>();
    for (const action of actions) {
      expect(hostFrame(action, 1, true)).toEqual(hostFrame(action, 20, true));
      seen.add(hostFrame(action, 0, true).frame);
      for (let tick = 0; tick < 21 * 60; tick++) seen.add(hostFrame(action, tick / 60).frame);
    }
    expect([...seen].sort((a,b) => a-b)).toEqual(Array.from({length:39}, (_,i) => i));
  });
  it('returns to the starting pose and position', () => {
    expect(hostFrame('wave', JOIN_WAVE_MS / 1000 - .01).frame).toBe(0);
    expect(hostFrame('idle', 19.2).x).toBeCloseTo(-108);
    expect(hostFrame('idle', 20.4).x).toBeCloseTo(0);
  });
  it('keeps both finale outcomes neutral until the reveal', () => {
    expect(hostFrame('cup', .9)).toEqual(hostFrame('applause', .9));
    expect(hostFrame('cup', 2.5).frame).toBe(23);
  });
});
