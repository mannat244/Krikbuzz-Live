/**
 * Pure client-side scoreboard & current-over calculator mirroring /server/src/services/cricketEngine.js.
 */

export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isLegalDelivery(extraType) {
  return extraType !== 'wide' && extraType !== 'no_ball';
}

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function computeRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return round2((runs / legalBalls) * 6);
}

export function computeRequiredRunRate(targetRuns, runs, legalBallsRemaining) {
  if (targetRuns == null || legalBallsRemaining == null) return null;
  const needed = targetRuns - runs;
  if (needed <= 0) return 0;
  if (legalBallsRemaining <= 0) return null;
  return round2((needed / legalBallsRemaining) * 6);
}

/**
 * Format a single delivery into a compact pill label (e.g. "•", "1", "4", "6", "W", "WD", "NB").
 */
export function getBallBadge(ball) {
  if (ball.isWicket) return { label: 'W', variant: 'wicket' };
  if (ball.extraType === 'wide') {
    return { label: ball.extraRuns > 1 ? `WD+${ball.extraRuns}` : 'WD', variant: 'extra' };
  }
  if (ball.extraType === 'no_ball') {
    return { label: ball.batRuns > 0 ? `NB+${ball.batRuns}` : 'NB', variant: 'extra' };
  }
  if (ball.extraType === 'bye') return { label: `${ball.extraRuns}B`, variant: 'extra' };
  if (ball.extraType === 'leg_bye') return { label: `${ball.extraRuns}LB`, variant: 'extra' };
  if (ball.batRuns === 6) return { label: '6', variant: 'six' };
  if (ball.batRuns === 4) return { label: '4', variant: 'four' };
  if (ball.totalRuns === 0) return { label: '•', variant: 'dot' };
  return { label: String(ball.totalRuns), variant: 'run' };
}

/**
 * Abbreviate a player name cleanly for compact mobile scoreboard (e.g., "Virat Kohli" -> "V. Kohli").
 */
export function shortPlayerName(name) {
  if (!name) return '—';
  const parts = String(name).trim().split(/\s+/);
  if (parts.length < 2) return parts[0];
  return `${parts[0][0]}. ${parts[parts.length - 1]}`;
}

function summarizeInnings(inningsBalls, { innings, oversPerInnings, targetRuns, status }) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let lastSeq = 0;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };

  const batterMap = new Map();
  const bowlerMap = new Map();

  for (const ball of inningsBalls) {
    const extraType = ball.extraType ?? 'none';
    const batRuns = ball.batRuns ?? 0;
    const extraRuns = ball.extraRuns ?? 0;
    const totalRuns = ball.totalRuns ?? ball.runs ?? batRuns + extraRuns;
    const legal = isLegalDelivery(extraType);

    runs += totalRuns;
    if (ball.isWicket) wickets = Math.min(10, wickets + 1);
    if (legal) legalBalls += 1;
    if ((ball.seq ?? 0) > lastSeq) lastSeq = ball.seq;

    if (extraType === 'wide') extras.wides += extraRuns;
    else if (extraType === 'no_ball') extras.noBalls += extraRuns;
    else if (extraType === 'bye') extras.byes += extraRuns;
    else if (extraType === 'leg_bye') extras.legByes += extraRuns;
    extras.total += extraRuns;

    if (ball.batter) {
      let batter = batterMap.get(ball.batter);
      if (!batter) {
        batter = { name: ball.batter, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, isOut: false };
        batterMap.set(ball.batter, batter);
      }
      batter.runs += batRuns;
      if (extraType !== 'wide') batter.ballsFaced += 1;
      if (batRuns === 4) batter.fours += 1;
      if (batRuns === 6) batter.sixes += 1;
      if (ball.isWicket && (!ball.dismissedPlayer || ball.dismissedPlayer === ball.batter)) {
        batter.isOut = true;
      }
      batter.strikeRate = batter.ballsFaced === 0 ? 0 : round2((batter.runs / batter.ballsFaced) * 100);
    }

    if (ball.bowler) {
      let bowler = bowlerMap.get(ball.bowler);
      if (!bowler) {
        bowler = { name: ball.bowler, legalBalls: 0, overs: '0.0', runsConceded: 0, wickets: 0, economy: 0 };
        bowlerMap.set(ball.bowler, bowler);
      }
      if (legal) bowler.legalBalls += 1;
      if (extraType !== 'bye' && extraType !== 'leg_bye') bowler.runsConceded += totalRuns;
      if (ball.isWicket && ball.wicketType !== 'run_out') bowler.wickets += 1;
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

  const lastBall = inningsBalls[inningsBalls.length - 1] || null;
  const activeStrikerName = lastBall?.batter || null;
  const activeBowlerName = lastBall?.bowler || null;
  const activeOverNumber = lastBall ? lastBall.over : 1;

  // Pills for the current over (or the just-completed over if no ball in next over yet)
  const currentOverBalls = inningsBalls.filter((b) => b.over === activeOverNumber);

  const topBatters = [...batterMap.values()].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced);
  const topBowlers = [...bowlerMap.values()].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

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
    currentStriker: activeStrikerName ? batterMap.get(activeStrikerName) || null : null,
    currentBowler: activeBowlerName ? bowlerMap.get(activeBowlerName) || null : null,
    currentOverBalls: currentOverBalls.slice(-8),
    recentBalls: inningsBalls.slice(-12),
  };
}

/**
 * Compute full client-side scoreboard from the current cycle's ball array and match metadata.
 */
export function computeClientScoreboard(balls = [], match = {}) {
  const oversPerInnings = match?.oversPerInnings ?? 20;
  const status = match?.status ?? 'live';

  // Defensively filter balls to the active cycle when cycleNumber is present.
  const ballCycles = balls
    .map((b) => (typeof b?.cycleNumber === 'number' ? b.cycleNumber : null))
    .filter((c) => c !== null);
  const activeCycle = Math.max(
    typeof match?.cycleNumber === 'number' ? match.cycleNumber : 1,
    ballCycles.length > 0 ? Math.max(...ballCycles) : 1
  );
  const activeCycleBalls = balls.filter(
    (b) => typeof b?.cycleNumber !== 'number' || b.cycleNumber === activeCycle
  );

  const sorted = [...activeCycleBalls].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const inn1Balls = sorted.filter((b) => (b.innings ?? 1) === 1);
  const inn2Balls = sorted.filter((b) => b.innings === 2);

  const hasInn2 = inn2Balls.length > 0 || match?.currentInnings === 2;
  const activeInnings = hasInn2 ? 2 : 1;

  const inn1 = summarizeInnings(inn1Balls, {
    innings: 1,
    oversPerInnings,
    targetRuns: null,
    status,
  });

  // Only show targetRuns in Innings 2 of the active cycle; force null in Innings 1.
  const derivedTarget =
    activeInnings === 2 ? (match?.targetRuns ?? inn1.runs + 1) : null;
  const inn2 = hasInn2
    ? summarizeInnings(inn2Balls, {
        innings: 2,
        oversPerInnings,
        targetRuns: derivedTarget,
        status,
      })
    : null;

  const active = activeInnings === 2 && inn2 ? inn2 : inn1;
  const lastBall = sorted[sorted.length - 1] || null;
  const battingTeam = lastBall?.battingTeam || match?.battingTeam || match?.teamA || 'IND';
  const bowlingTeam = battingTeam === match?.teamA ? match?.teamB || 'AUS' : match?.teamA || 'IND';

  return {
    ...active,
    activeInnings,
    targetRuns: activeInnings === 2 ? active.targetRuns : null,
    battingTeam,
    bowlingTeam,
    lastSeq: lastBall?.seq ?? match?.lastSeq ?? 0,
    innings: {
      1: inn1,
      ...(inn2 ? { 2: inn2 } : {}),
    },
  };
}
