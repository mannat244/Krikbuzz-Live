/**
 * Pure, side-effect-free Cricket Rules & Prediction Scoring engine.
 * Zero database, HTTP, or clock dependencies.
 */

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

const API_TO_PRISMA_BUCKET = {
  '0-5': 'BUCKET_0_5',
  '6-10': 'BUCKET_6_10',
  '11+': 'BUCKET_11_PLUS',
};

const PRISMA_TO_API_BUCKET = {
  BUCKET_0_5: '0-5',
  BUCKET_6_10: '6-10',
  BUCKET_11_PLUS: '11+',
};

/**
 * Round a number to 2 decimal places.
 * @param {number} value
 * @returns {number}
 */
export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Map an API prediction bucket string ("0-5" | "6-10" | "11+") to its Prisma enum key.
 * @param {string} apiBucket
 * @returns {string}
 */
export function toPrismaBucket(apiBucket) {
  const mapped = API_TO_PRISMA_BUCKET[apiBucket];
  if (!mapped) {
    throw new Error(`Invalid prediction bucket: ${String(apiBucket)}`);
  }
  return mapped;
}

/**
 * Map a Prisma prediction bucket enum key to its contract API string.
 * @param {string} prismaBucket
 * @returns {string}
 */
export function fromPrismaBucket(prismaBucket) {
  const mapped = PRISMA_TO_API_BUCKET[prismaBucket];
  if (!mapped) {
    throw new Error(`Invalid Prisma prediction bucket: ${String(prismaBucket)}`);
  }
  return mapped;
}

/**
 * Determine whether a delivery counts as a legal ball toward the over count.
 * @param {string} extraType
 * @returns {boolean}
 */
export function isLegalDelivery(extraType) {
  return extraType !== 'wide' && extraType !== 'no_ball';
}

/**
 * Format legal balls into standard cricket over notation (e.g., 14 -> "2.2").
 * @param {number} legalBalls
 * @returns {string}
 */
export function formatOvers(legalBalls) {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

/**
 * Compute current run rate (runs per 6 legal balls).
 * @param {number} runs
 * @param {number} legalBalls
 * @returns {number}
 */
export function computeRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) {
    return 0;
  }
  return round2((runs / legalBalls) * 6);
}

/**
 * Compute required run rate for an innings chase.
 * Returns null in innings 1, when completed, or when no legal balls remain.
 * @param {number | null | undefined} targetRuns
 * @param {number} runs
 * @param {number | null | undefined} legalBallsRemaining
 * @returns {number | null}
 */
export function computeRequiredRunRate(targetRuns, runs, legalBallsRemaining) {
  if (targetRuns == null || legalBallsRemaining == null) {
    return null;
  }
  const needed = targetRuns - runs;
  if (needed <= 0) {
    return 0;
  }
  if (legalBallsRemaining <= 0) {
    return null;
  }
  return round2((needed / legalBallsRemaining) * 6);
}

/**
 * Classify runs scored in an over into a prediction bucket.
 * @param {number} runs
 * @returns {'0-5' | '6-10' | '11+'}
 */
export function classifyOverRunsBucket(runs) {
  if (typeof runs !== 'number' || Number.isNaN(runs) || runs < 0) {
    throw new Error(`Invalid over runs value: ${String(runs)}`);
  }
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Score a prediction bucket against actual runs scored in the over.
 * Exact bucket = 10 pts, adjacent bucket = 3 pts, far bucket = 0 pts.
 * @param {string} predictedBucket
 * @param {number} actualRuns
 * @returns {{ actualBucket: string, pointsAwarded: number }}
 */
export function scorePrediction(predictedBucket, actualRuns) {
  const predictedIndex = PREDICTION_BUCKETS.indexOf(predictedBucket);
  if (predictedIndex === -1) {
    throw new Error(`Invalid prediction bucket: ${String(predictedBucket)}`);
  }
  const actualBucket = classifyOverRunsBucket(actualRuns);
  const actualIndex = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predictedIndex - actualIndex);

  let pointsAwarded = 0;
  if (distance === 0) pointsAwarded = 10;
  else if (distance === 1) pointsAwarded = 3;

  return { actualBucket, pointsAwarded };
}

/**
 * Return true if predictions for targetOver are locked (any ball already bowled in or after targetOver).
 * @param {Array<{ over: number }>} ballsInInnings
 * @param {number} targetOver
 * @returns {boolean}
 */
export function isOverLocked(ballsInInnings, targetOver) {
  return ballsInInnings.some((ball) => ball.over >= targetOver);
}

/**
 * Return true if targetOver is complete (6 legal balls bowled in targetOver,
 * or innings ended with at least 1 ball bowled in targetOver).
 * @param {Array<{ over: number, extraType: string, isWicket?: boolean, totalRuns?: number }>} ballsInInnings
 * @param {number} targetOver
 * @param {number} _oversPerInnings
 * @param {number | null} [targetRuns=null]
 * @returns {boolean}
 */
export function isOverComplete(ballsInInnings, targetOver, _oversPerInnings = 20, targetRuns = null) {
  let legalInOver = 0;
  let ballsInOver = 0;
  let totalWickets = 0;
  let totalRuns = 0;

  for (const ball of ballsInInnings) {
    if (ball.isWicket) totalWickets += 1;
    totalRuns += ball.totalRuns ?? 0;
    if (ball.over === targetOver) {
      ballsInOver += 1;
      if (isLegalDelivery(ball.extraType)) {
        legalInOver += 1;
      }
    }
  }

  if (legalInOver >= 6) {
    return true;
  }

  const inningsEnded = totalWickets >= 10 || (targetRuns != null && totalRuns >= targetRuns);
  return inningsEnded && ballsInOver >= 1;
}

/**
 * Compute aggregate stats for a single innings from its ordered ball list.
 * @param {Array<object>} inningsBalls
 * @param {object} options
 * @param {number} options.innings
 * @param {number} options.oversPerInnings
 * @param {number | null} [options.targetRuns=null]
 * @param {string} [options.status='live']
 * @returns {object}
 */
function computeInningsSummary(inningsBalls, { innings, oversPerInnings, targetRuns = null, status = 'live' }) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let lastSeq = 0;

  const extras = {
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    total: 0,
  };

  const batterMap = new Map();
  const bowlerMap = new Map();

  for (const ball of inningsBalls) {
    const extraType = ball.extraType ?? 'none';
    const batRuns = ball.batRuns ?? 0;
    const extraRuns = ball.extraRuns ?? 0;
    const totalRuns = ball.totalRuns ?? batRuns + extraRuns;
    const legal = isLegalDelivery(extraType);

    runs += totalRuns;
    if (ball.isWicket) {
      wickets = Math.min(10, wickets + 1);
    }
    if (legal) {
      legalBalls += 1;
    }
    if ((ball.seq ?? 0) > lastSeq) {
      lastSeq = ball.seq;
    }

    if (extraType === 'wide') extras.wides += extraRuns;
    else if (extraType === 'no_ball') extras.noBalls += extraRuns;
    else if (extraType === 'bye') extras.byes += extraRuns;
    else if (extraType === 'leg_bye') extras.legByes += extraRuns;
    extras.total += extraRuns;

    // Batter accounting
    if (ball.batter) {
      let batter = batterMap.get(ball.batter);
      if (!batter) {
        batter = { name: ball.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false };
        batterMap.set(ball.batter, batter);
      }
      batter.runs += batRuns;
      if (extraType !== 'wide') {
        batter.ballsFaced += 1;
      }
      if (batRuns === 4) batter.fours += 1;
      if (batRuns === 6) batter.sixes += 1;
      if (ball.isWicket && (!ball.dismissedPlayer || ball.dismissedPlayer === ball.batter)) {
        batter.isOut = true;
      }
      batter.strikeRate = batter.ballsFaced === 0 ? 0 : round2((batter.runs / batter.ballsFaced) * 100);
    }

    // Mark non-striker run out if specified
    if (ball.isWicket && ball.dismissedPlayer && ball.dismissedPlayer !== ball.batter) {
      const dismissed = batterMap.get(ball.dismissedPlayer);
      if (dismissed) dismissed.isOut = true;
    }

    // Bowler accounting
    if (ball.bowler) {
      let bowler = bowlerMap.get(ball.bowler);
      if (!bowler) {
        bowler = { name: ball.bowler, legalBalls: 0, overs: '0.0', runsConceded: 0, wickets: 0, economy: 0 };
        bowlerMap.set(ball.bowler, bowler);
      }
      if (legal) {
        bowler.legalBalls += 1;
      }
      if (extraType !== 'bye' && extraType !== 'leg_bye') {
        bowler.runsConceded += totalRuns;
      }
      if (ball.isWicket && ball.wicketType !== 'run_out') {
        bowler.wickets += 1;
      }
      bowler.overs = formatOvers(bowler.legalBalls);
      bowler.economy = bowler.legalBalls === 0 ? 0 : round2((bowler.runsConceded / bowler.legalBalls) * 6);
    }
  }

  const maxLegalBalls = oversPerInnings * 6;
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  const currentOverNumber = Math.min(completedOvers + 1, oversPerInnings);

  const inningsTarget = innings === 2 ? targetRuns : null;
  const inningsEnded =
    wickets >= 10 ||
    legalBalls >= maxLegalBalls ||
    (inningsTarget != null && runs >= inningsTarget) ||
    status === 'completed';

  let nextPredictableOver = null;
  if (!inningsEnded && currentOverNumber < oversPerInnings) {
    const overHasStarted = inningsBalls.some((b) => b.over === currentOverNumber);
    nextPredictableOver = overHasStarted ? currentOverNumber + 1 : currentOverNumber;
  }

  const legalBallsRemaining = innings === 2 ? Math.max(0, maxLegalBalls - legalBalls) : null;
  const requiredRunRate =
    innings === 2 && !inningsEnded
      ? computeRequiredRunRate(inningsTarget, runs, legalBallsRemaining)
      : null;

  const topBatters = [...batterMap.values()].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced);
  const topBowlers = [...bowlerMap.values()].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
  const recentBalls = inningsBalls.slice(-12);

  return {
    innings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    completedOvers,
    ballsInCurrentOver,
    runRate: computeRunRate(runs, legalBalls),
    currentOverNumber,
    nextPredictableOver,
    lastSeq,
    targetRuns: inningsTarget,
    requiredRunRate,
    extras,
    topBatters,
    topBowlers,
    recentBalls,
  };
}

/**
 * Compute full match scoreboard from stored balls (for the current cycle) and match config.
 * @param {Array<object>} balls
 * @param {object} [matchConfig]
 * @param {number} [matchConfig.oversPerInnings=20]
 * @param {number} [matchConfig.currentInnings=1]
 * @param {number | null} [matchConfig.targetRuns=null]
 * @param {string} [matchConfig.status='live']
 * @returns {object}
 */
export function computeScoreboard(balls = [], matchConfig = {}) {
  const {
    oversPerInnings = 20,
    currentInnings = 1,
    targetRuns = null,
    status = 'live',
  } = matchConfig;

  const sortedBalls = [...balls].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const innings1Balls = sortedBalls.filter((b) => (b.innings ?? 1) === 1);
  const innings2Balls = sortedBalls.filter((b) => b.innings === 2);

  const innings1 = computeInningsSummary(innings1Balls, {
    innings: 1,
    oversPerInnings,
    targetRuns: null,
    status,
  });

  const derivedTarget = targetRuns ?? (innings2Balls.length > 0 || currentInnings === 2 ? innings1.runs + 1 : null);

  const innings2 =
    innings2Balls.length > 0 || currentInnings === 2
      ? computeInningsSummary(innings2Balls, {
          innings: 2,
          oversPerInnings,
          targetRuns: derivedTarget,
          status,
        })
      : null;

  const active = currentInnings === 2 && innings2 ? innings2 : innings1;
  const overallLastSeq = sortedBalls.length > 0 ? sortedBalls[sortedBalls.length - 1].seq ?? 0 : 0;

  return {
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    completedOvers: active.completedOvers,
    ballsInCurrentOver: active.ballsInCurrentOver,
    runRate: active.runRate,
    currentOverNumber: active.currentOverNumber,
    nextPredictableOver: active.nextPredictableOver,
    lastSeq: overallLastSeq,
    targetRuns: active.targetRuns,
    requiredRunRate: active.requiredRunRate,
    extras: active.extras,
    topBatters: active.topBatters,
    topBowlers: active.topBowlers,
    recentBalls: active.recentBalls,
    innings: {
      1: innings1,
      ...(innings2 ? { 2: innings2 } : {}),
    },
  };
}
