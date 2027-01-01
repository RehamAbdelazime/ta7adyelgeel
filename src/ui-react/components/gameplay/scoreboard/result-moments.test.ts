import { describe, expect, it } from 'vitest';
import { standings, resultLine } from './result-moments';

function player(id: string, points: number[], order = 1) {
  return { twitchUserId: id, displayName: id, total: 0, roundPoints: points, answerOrders: [order] };
}

describe('host and scoreboard standings', () => {
  it('uses accepted answer order and ignores spectators and future points', () => {
    const t = standings([player('A', [10, 0, 20], 2), player('B', [0, 10]),
      { ...player('C', [100]), role: 'spectator' }], 2);
    expect(t.first?.displayName).toBe('B');
    expect(t.gap).toBe(0);
    expect(t.changed).toBe(true);
    expect(t.movement.get('A')).toBe(-1);
    expect(t.movement.get('B')).toBe(1);
  });
  it('does not announce a lead change from an empty table', () => {
    const t = standings([player('A', [0, 0]), player('B', [0, 10])], 2);
    expect(t.changed).toBe(false);
    expect(t.movement.size).toBe(0);
    expect(resultLine(false, t, 'B')).toContain('Only B');
    expect(resultLine(true, t, undefined)).toContain('10');
  });
  it('avoids fabricated margins', () => {
    expect(resultLine(false, standings([], 0), undefined)).toBe('');
    expect(resultLine(true, standings([player('A', [10])], 1), undefined)).toBe('');
    expect(resultLine(false, standings([player('A', [1]), player('B', [1])], 1), undefined)).toContain('Tied');
  });
});
