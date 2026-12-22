import { describe, expect, it } from 'vitest';
import {
  classifyOverRunsBucket,
  computeRunRate,
  computeScoreboard,
  formatOvers,
  fromPrismaBucket,
  isOverComplete,
  isOverLocked,
  scorePrediction,
  toPrismaBucket,
} from '../src/services/cricketEngine.js';

function makeBall(overrides = {}) {
  return {
    seq: 1,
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
    batter: 'Virat',
    nonStriker: 'Rohit',
    bowler: 'Starc',
    dismissedPlayer: null,
    battingTeam: 'IND',
    ...overrides,
  };
}

describe('cricketEngine — scoreboard & delivery accounting', () => {
  it('returns zeroed scoreboard for an empty balls array', () => {
    const sb = computeScoreboard([], { oversPerInnings: 20, currentInnings: 1 });
    expect(sb.runs).toBe(0);
    expect(sb.wickets).toBe(0);
    expect(sb.legalBalls).toBe(0);
    expect(sb.overs).toBe('0.0');
    expect(sb.runRate).toBe(0);
    expect(sb.lastSeq).toBe(0);
    expect(sb.currentOverNumber).toBe(1);
    expect(sb.nextPredictableOver).toBe(1);
    expect(sb.requiredRunRate).toBeNull();
  });

  it('advances overs from 0.5 to 1.0 and currentOverNumber from 1 to 2 after 6 legal balls', () => {
    const fiveBalls = Array.from({ length: 5 }, (_, i) =>
      makeBall({ seq: i + 1, over: 1, ballInOver: i + 1, batRuns: 1, totalRuns: 1 })
    );
    const sb5 = computeScoreboard(fiveBalls, { oversPerInnings: 20 });
    expect(sb5.overs).toBe('0.5');
    expect(sb5.currentOverNumber).toBe(1);
    expect(sb5.nextPredictableOver).toBe(2);

    const sixBalls = [
      ...fiveBalls,
      makeBall({ seq: 6, over: 1, ballInOver: 6, batRuns: 2, totalRuns: 2 }),
    ];
    const sb6 = computeScoreboard(sixBalls, { oversPerInnings: 20 });
    expect(sb6.overs).toBe('1.0');
    expect(sb6.currentOverNumber).toBe(2);
    expect(sb6.nextPredictableOver).toBe(2);
    expect(sb6.runs).toBe(7);
  });

  it('counts wides and no-balls in team and bowler runs without advancing legal balls or overs', () => {
    const balls = [
      makeBall({ seq: 1, over: 1, ballInOver: 1, batRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 2, over: 1, ballInOver: 2, isLegal: false, extraType: 'wide', batRuns: 0, extraRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 3, over: 1, ballInOver: 2, batRuns: 0, totalRuns: 0 }),
      makeBall({ seq: 4, over: 1, ballInOver: 3, isLegal: false, extraType: 'wide', batRuns: 0, extraRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 5, over: 1, ballInOver: 3, batRuns: 2, totalRuns: 2 }),
      makeBall({ seq: 6, over: 1, ballInOver: 4, isLegal: false, extraType: 'no_ball', batRuns: 4, extraRuns: 1, totalRuns: 5 }),
      makeBall({ seq: 7, over: 1, ballInOver: 4, batRuns: 0, totalRuns: 0 }),
      makeBall({ seq: 8, over: 1, ballInOver: 5, batRuns: 1, totalRuns: 1 }),
    ];

    const sb = computeScoreboard(balls, { oversPerInnings: 20 });
    expect(sb.legalBalls).toBe(5);
    expect(sb.overs).toBe('0.5');
    expect(sb.runs).toBe(11);
    expect(sb.extras.wides).toBe(2);
    expect(sb.extras.noBalls).toBe(1);
    expect(sb.topBowlers[0].runsConceded).toBe(11);
    expect(sb.topBowlers[0].legalBalls).toBe(5);
  });

  it('credits batter off no-ball bat runs and ball faced, while wide does not count as ball faced', () => {
    const balls = [
      makeBall({ seq: 1, isLegal: false, extraType: 'wide', batRuns: 0, extraRuns: 1, totalRuns: 1 }),
      makeBall({ seq: 2, isLegal: false, extraType: 'no_ball', batRuns: 4, extraRuns: 1, totalRuns: 5 }),
    ];

    const sb = computeScoreboard(balls, { oversPerInnings: 20 });
    const virat = sb.topBatters.find((b) => b.name === 'Virat');
    expect(virat.runs).toBe(4);
    expect(virat.ballsFaced).toBe(1);
    expect(virat.fours).toBe(1);
    expect(virat.strikeRate).toBe(400);
  });

  it('adds bye and leg_bye to team score without crediting batter runs or bowler runs conceded', () => {
    const balls = [
      makeBall({ seq: 1, ballInOver: 1, extraType: 'bye', batRuns: 0, extraRuns: 2, totalRuns: 2 }),
      makeBall({ seq: 2, ballInOver: 2, extraType: 'leg_bye', batRuns: 0, extraRuns: 1, totalRuns: 1 }),
    ];

    const sb = computeScoreboard(balls, { oversPerInnings: 20 });
    expect(sb.runs).toBe(3);
    expect(sb.legalBalls).toBe(2);
    expect(sb.extras.byes).toBe(2);
    expect(sb.extras.legByes).toBe(1);
    expect(sb.topBatters[0].runs).toBe(0);
    expect(sb.topBatters[0].ballsFaced).toBe(2);
    expect(sb.topBowlers[0].runsConceded).toBe(0);
  });

  it('increments team wickets but does not credit bowler wickets for run_out', () => {
    const balls = [
      makeBall({ seq: 1, ballInOver: 1, isWicket: true, wicketType: 'bowled', dismissedPlayer: 'Virat' }),
      makeBall({ seq: 2, ballInOver: 2, batter: 'Gill', isWicket: true, wicketType: 'run_out', dismissedPlayer: 'Gill' }),
    ];

    const sb = computeScoreboard(balls, { oversPerInnings: 20 });
    expect(sb.wickets).toBe(2);
    expect(sb.topBowlers[0].wickets).toBe(1);
  });

  it('handles 0 legal balls in run rate without NaN or Infinity', () => {
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(5, 0)).toBe(0);
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(14)).toBe('2.2');
  });

  it('returns null for nextPredictableOver at over 20 and when all out', () => {
    // 19 overs complete -> currentOverNumber = 20 (final over)
    const balls19Overs = Array.from({ length: 114 }, (_, i) =>
      makeBall({ seq: i + 1, over: Math.floor(i / 6) + 1, ballInOver: (i % 6) + 1 })
    );
    const sbOver20 = computeScoreboard(balls19Overs, { oversPerInnings: 20 });
    expect(sbOver20.currentOverNumber).toBe(20);
    expect(sbOver20.nextPredictableOver).toBeNull();

    // 10 wickets fallen in over 2 -> all out
    const allOutBalls = Array.from({ length: 10 }, (_, i) =>
      makeBall({
        seq: i + 1,
        over: Math.floor(i / 6) + 1,
        ballInOver: (i % 6) + 1,
        isWicket: true,
        wicketType: 'caught',
      })
    );
    const sbAllOut = computeScoreboard(allOutBalls, { oversPerInnings: 20 });
    expect(sbAllOut.wickets).toBe(10);
    expect(sbAllOut.nextPredictableOver).toBeNull();
  });
});

describe('cricketEngine — predictions & buckets', () => {
  it('classifies over run buckets accurately at boundaries', () => {
    expect(classifyOverRunsBucket(0)).toBe('0-5');
    expect(classifyOverRunsBucket(5)).toBe('0-5');
    expect(classifyOverRunsBucket(6)).toBe('6-10');
    expect(classifyOverRunsBucket(10)).toBe('6-10');
    expect(classifyOverRunsBucket(11)).toBe('11+');
    expect(classifyOverRunsBucket(24)).toBe('11+');
    expect(() => classifyOverRunsBucket(-1)).toThrow();
  });

  it('scores predictions accurately for exact, adjacent, and far buckets', () => {
    expect(scorePrediction('0-5', 3)).toEqual({ actualBucket: '0-5', pointsAwarded: 10 });
    expect(scorePrediction('6-10', 8)).toEqual({ actualBucket: '6-10', pointsAwarded: 10 });
    expect(scorePrediction('11+', 15)).toEqual({ actualBucket: '11+', pointsAwarded: 10 });

    expect(scorePrediction('0-5', 7)).toEqual({ actualBucket: '6-10', pointsAwarded: 3 });
    expect(scorePrediction('6-10', 4)).toEqual({ actualBucket: '0-5', pointsAwarded: 3 });
    expect(scorePrediction('6-10', 12)).toEqual({ actualBucket: '11+', pointsAwarded: 3 });
    expect(scorePrediction('11+', 9)).toEqual({ actualBucket: '6-10', pointsAwarded: 3 });

    expect(scorePrediction('0-5', 14)).toEqual({ actualBucket: '11+', pointsAwarded: 0 });
    expect(scorePrediction('11+', 2)).toEqual({ actualBucket: '0-5', pointsAwarded: 0 });

    expect(() => scorePrediction('invalid', 5)).toThrow();
  });

  it('maps prediction buckets cleanly between API strings and Prisma enum keys', () => {
    expect(toPrismaBucket('0-5')).toBe('BUCKET_0_5');
    expect(toPrismaBucket('6-10')).toBe('BUCKET_6_10');
    expect(toPrismaBucket('11+')).toBe('BUCKET_11_PLUS');
    expect(fromPrismaBucket('BUCKET_0_5')).toBe('0-5');
    expect(fromPrismaBucket('BUCKET_6_10')).toBe('6-10');
    expect(fromPrismaBucket('BUCKET_11_PLUS')).toBe('11+');
  });

  it('locks over as soon as the first ball (including a wide) appears', () => {
    expect(isOverLocked([], 1)).toBe(false);
    expect(isOverLocked([makeBall({ over: 1, extraType: 'wide', isLegal: false })], 1)).toBe(true);
    expect(isOverLocked([makeBall({ over: 1 })], 2)).toBe(false);
  });

  it('marks over complete only after 6 legal balls', () => {
    const fiveLegalPlusWide = [
      makeBall({ seq: 1, over: 1, ballInOver: 1 }),
      makeBall({ seq: 2, over: 1, ballInOver: 2, extraType: 'wide', isLegal: false }),
      makeBall({ seq: 3, over: 1, ballInOver: 2 }),
      makeBall({ seq: 4, over: 1, ballInOver: 3 }),
      makeBall({ seq: 5, over: 1, ballInOver: 4 }),
      makeBall({ seq: 6, over: 1, ballInOver: 5 }),
    ];
    expect(isOverComplete(fiveLegalPlusWide, 1, 20)).toBe(false);

    const sixLegal = [
      ...fiveLegalPlusWide,
      makeBall({ seq: 7, over: 1, ballInOver: 6 }),
    ];
    expect(isOverComplete(sixLegal, 1, 20)).toBe(true);
  });
});
