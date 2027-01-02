import { scopeScoreboardRows } from '../../../../game-core/awards/scoreboard-levels';
import type { TourScoreboardRow } from '../../../../game-core/awards/tour-awards';

// Final rows are already split by role. Raw tour rows still need filtering.
type StandingsRow = Omit<TourScoreboardRow, 'role'> & { role?: TourScoreboardRow['role'] };

// Compare two prefixes of the same standings, using the game's tie breaker.
export function standings(rows: readonly StandingsRow[], round: number) {
  const players = rows.filter(row => !row.role || row.role === 'official');
  const through = (lastRound: number) => scopeScoreboardRows(players,
    { kind: 'mini-game', firstRound: 1, lastRound });
  const now = through(round);
  const before = through(Math.max(0, round - 1));
  const [first, second] = now;
  const previous = before[0];
  const hasHistory = round > 1 && previous && previous.total > 0;
  const changed = Boolean(hasHistory && first && first.total > 0 && previous?.twitchUserId !== first.twitchUserId);
  const ranks = new Map(before.map((row, i) => [row.twitchUserId, i]));
  const movement = new Map<string, number>();
  if (hasHistory) now.forEach((row, i) => movement.set(row.twitchUserId, (ranks.get(row.twitchUserId) ?? i) - i));
  return { first, previous, changed, movement, gap: first && second ? first.total - second.total : null };
}

export function resultLine(ar: boolean, table: ReturnType<typeof standings>, solo: string | undefined) {
  const { first, previous, gap, changed } = table;
  if (changed && first && previous) {
    return ar ? `${first.displayName} خطف الصدارة من ${previous.displayName}!`
      : `${first.displayName} overtakes ${previous.displayName}!`;
  }
  if (solo) return ar ? `${solo} لوحده صح بين اللاعبين!` : `Only ${solo} got it right among players!`;
  if (!first || first.total <= 0 || gap === null) return '';
  if (gap === 0) return ar ? 'تعادل في النقاط!' : 'Tied on points!';
  return ar ? `فارق الصدارة · ${gap} نقطة` : `Lead · ${gap} pts`;
}
