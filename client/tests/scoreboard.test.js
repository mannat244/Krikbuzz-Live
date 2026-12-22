import { describe, expect, it } from 'vitest';
import { computeClientScoreboard, getBallBadge } from '../src/utils/scoreboard.js';

function makeBall(overrides = {}) {
  return {
    seq: 1,
    cycleNumber: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    isLegal: true,
    extraType: 'none',
    batRuns: 0,
    extraRuns: 0,
    totalRuns: 0,
    isWicket: false,
    wicketType: null,
    batter: 'Virat Kohli',
    bowler: 'Mitchell Starc',
    battingTeam: 'IND',
    ...overrides,
  };
}

describe('client scoreboard utility', () => {
  it('returns zeroed state when balls array is empty', () => {
    const sb = computeClientScoreboard([], { teamA: 'IND', teamB: 'AUS', oversPerInnings: 20 });
    expect(sb.runs).toBe(0);
    expect(sb.wickets).toBe(0);
    expect(sb.overs).toBe('0.0');
    expect(sb.runRate).toBe(0);
    expect(sb.nextPredictableOver).toBe(1);
    expect(sb.currentOverBalls).toEqual([]);
  });

  it('handles wides, no-balls, byes, wickets, and advances overs from 0.5 to 1.0', () => {
    const balls = [
      makeBall({ seq: 1, ballInOver: 1, batRuns: 4, totalRuns: 4 }),
      makeBall({ seq: 2, ballInOver: 2, isLegal: false, extraType: 'wide', extraRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 3, ballInOver: 2, batRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 4, ballInOver: 3, isLegal: false, extraType: 'no_ball', batRuns: 2, extraRuns: 1, totalRuns: 3 }),
      makeBall({ seq: 5, ballInOver: 3, extraType: 'bye', extraRuns: 2, totalRuns: 2 }),
      makeBall({ seq: 6, ballInOver: 4, isWicket: true, wicketType: 'bowled' }),
      makeBall({ seq: 7, ballInOver: 5, batRuns: 6, totalRuns: 6 }),
    ];

    const sb5 = computeClientScoreboard(balls, { teamA: 'IND', teamB: 'AUS', oversPerInnings: 20 });
    expect(sb5.runs).toBe(17);
    expect(sb5.wickets).toBe(1);
    expect(sb5.overs).toBe('0.5');
    expect(sb5.nextPredictableOver).toBe(2);
    expect(sb5.topBatters[0].runs).toBe(13); // 4 + 1 + 2 + 6
    expect(sb5.topBowlers[0].runsConceded).toBe(15); // excludes 2 byes

    const sb6 = computeClientScoreboard(
      [...balls, makeBall({ seq: 8, ballInOver: 6, batRuns: 0, totalRuns: 0 })],
      { teamA: 'IND', teamB: 'AUS', oversPerInnings: 20 }
    );
    expect(sb6.overs).toBe('1.0');
    expect(sb6.currentOverNumber).toBe(2);
    expect(sb6.nextPredictableOver).toBe(2);
  });

  it('caps nextPredictableOver at null when all out or in final over', () => {
    const allOut = Array.from({ length: 10 }, (_, i) =>
      makeBall({ seq: i + 1, over: Math.floor(i / 6) + 1, ballInOver: (i % 6) + 1, isWicket: true })
    );
    const sbAllOut = computeClientScoreboard(allOut, { oversPerInnings: 20 });
    expect(sbAllOut.wickets).toBe(10);
    expect(sbAllOut.nextPredictableOver).toBeNull();

    const finalOver = Array.from({ length: 6 }, (_, i) =>
      makeBall({ seq: i + 1, over: 1, ballInOver: i + 1 })
    );
    const sbFinal = computeClientScoreboard(finalOver, { oversPerInnings: 1 });
    expect(sbFinal.nextPredictableOver).toBeNull();
  });

  it('formats ball outcome badges cleanly', () => {
    expect(getBallBadge(makeBall({ isWicket: true }))).toEqual({ label: 'W', variant: 'wicket' });
    expect(getBallBadge(makeBall({ batRuns: 4, totalRuns: 4 }))).toEqual({ label: '4', variant: 'four' });
    expect(getBallBadge(makeBall({ batRuns: 6, totalRuns: 6 }))).toEqual({ label: '6', variant: 'six' });
    expect(getBallBadge(makeBall({ extraType: 'wide', extraRuns: 1 }))).toEqual({ label: 'WD', variant: 'extra' });
    expect(getBallBadge(makeBall({ batRuns: 0, totalRuns: 0 }))).toEqual({ label: '•', variant: 'dot' });
  });
});
