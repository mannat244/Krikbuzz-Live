import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';
import { serializeBall } from './ballSerializer.js';
import { computeScoreboard, isLegalDelivery } from './cricketEngine.js';

const committedListeners = new Set();

/**
 * Register a listener invoked asynchronously after every ball transaction commits.
 * Milestone 3 hooks (AI commentary, prediction scoring, innings summaries) attach here.
 * @param {(ctx: { matchId: string, ball: object, scoreboard: object }) => void | Promise<void>} listener
 * @returns {() => void} unsubscribe function
 */
export function onBallCommitted(listener) {
  committedListeners.add(listener);
  return () => {
    committedListeners.delete(listener);
  };
}

function notifyBallCommitted(context) {
  for (const listener of committedListeners) {
    Promise.resolve()
      .then(() => listener(context))
      .catch((err) => {
        console.warn(`[ballService] onBallCommitted listener error: ${err.message}`);
      });
  }
}

/**
 * Verify a match exists and return it, or throw 404.
 * @param {string} matchId
 */
export async function requireMatch(matchId) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }
  return match;
}

/**
 * Fetch all balls for a match strictly after sinceSeq in ascending seq order.
 * @param {string} matchId
 * @param {number} [sinceSeq=0]
 * @returns {Promise<Array<object>>}
 */
export async function getBallsSince(matchId, sinceSeq = 0) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!match) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });

  return balls.map(serializeBall);
}

/**
 * Advance the demo match to a fresh cycle while keeping lastSeq strictly monotonic.
 * Prunes demo history older than (newCycleNumber - 1).
 * @param {string} matchId
 */
export async function resetDemoMatch(matchId) {
  const result = await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
    }

    const newCycleNumber = match.cycleNumber + 1;

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        cycleNumber: newCycleNumber,
        currentInnings: 1,
        battingTeam: match.teamA,
        bowlingTeam: match.teamB,
        targetRuns: null,
        status: 'live',
      },
    });

    if (matchId === 'demo' && newCycleNumber >= 3) {
      const pruneBefore = newCycleNumber - 2;
      await tx.ball.deleteMany({
        where: {
          matchId: 'demo',
          cycleNumber: { lte: pruneBefore },
        },
      });
      await tx.inningsSummary.deleteMany({
        where: {
          matchId: 'demo',
          cycleNumber: { lte: pruneBefore },
        },
      });
    }

    return updated;
  });

  return result;
}

/**
 * Atomically allocate the next sequential ball number, persist the Ball row,
 * apply match innings/cycle transitions, and ONLY AFTER commit publish to eventBus
 * and trigger onBallCommitted hooks.
 * @param {string} matchId
 * @param {object} deliveryInput
 * @param {{ eventBus?: object }} [options]
 * @returns {Promise<{ ball: object, scoreboard: object, match: object }>}
 */
export async function recordBall(matchId, deliveryInput, { eventBus } = {}) {
  const txResult = await prisma.$transaction(
    async (tx) => {
      // First ensure the match exists and atomically increment lastSeq.
      const existing = await tx.match.findUnique({ where: { id: matchId } });
      if (!existing) {
        throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
      }

      let cycleNumber = existing.cycleNumber;
      let currentInnings = existing.currentInnings;
      let battingTeam = existing.battingTeam;
      let bowlingTeam = existing.bowlingTeam;
      let targetRuns = existing.targetRuns;
      let status = existing.status;

      // For demo match, seamlessly roll into a new cycle if previous cycle completed.
      if (matchId === 'demo' && status === 'completed') {
        cycleNumber += 1;
        currentInnings = 1;
        battingTeam = existing.teamA;
        bowlingTeam = existing.teamB;
        targetRuns = null;
        status = 'live';

        if (cycleNumber >= 3) {
          const pruneBefore = cycleNumber - 2;
          await tx.ball.deleteMany({
            where: {
              matchId: 'demo',
              cycleNumber: { lte: pruneBefore },
            },
          });
          await tx.inningsSummary.deleteMany({
            where: {
              matchId: 'demo',
              cycleNumber: { lte: pruneBefore },
            },
          });
        }
      }

      const seqMatch = await tx.match.update({
        where: { id: matchId },
        data: {
          lastSeq: { increment: 1 },
          cycleNumber,
          currentInnings,
          battingTeam,
          bowlingTeam,
          targetRuns,
          status,
        },
      });

      const seq = seqMatch.lastSeq;

      const cycleBalls = await tx.ball.findMany({
        where: {
          matchId,
          cycleNumber,
        },
        orderBy: { seq: 'asc' },
      });

      const inningsBalls = cycleBalls.filter((b) => b.innings === currentInnings);
      const legalBallsBefore = inningsBalls.filter((b) => b.isLegal).length;
      const runsBefore = inningsBalls.reduce((sum, b) => sum + b.totalRuns, 0);
      const wicketsBefore = inningsBalls.filter((b) => b.isWicket).length;

      const extraType = deliveryInput.extraType ?? 'none';
      const isLegal = isLegalDelivery(extraType);
      const batRuns = deliveryInput.batRuns ?? 0;
      const extraRuns = deliveryInput.extraRuns ?? 0;
      const totalRuns = batRuns + extraRuns;
      const isWicket = Boolean(deliveryInput.isWicket);
      const wicketType = isWicket ? deliveryInput.wicketType ?? 'caught' : null;
      const dismissedPlayer = isWicket
        ? deliveryInput.dismissedPlayer ?? deliveryInput.batter
        : null;

      const over = Math.min(Math.floor(legalBallsBefore / 6) + 1, seqMatch.oversPerInnings);
      const ballInOver = (legalBallsBefore % 6) + 1;

      const createdBall = await tx.ball.create({
        data: {
          matchId,
          cycleNumber,
          seq,
          innings: currentInnings,
          over,
          ballInOver,
          isLegal,
          extraType,
          batRuns,
          extraRuns,
          totalRuns,
          isWicket,
          wicketType,
          batter: deliveryInput.batter,
          nonStriker: deliveryInput.nonStriker ?? null,
          bowler: deliveryInput.bowler,
          dismissedPlayer,
          battingTeam,
          commentary: null,
          commentaryStatus: 'pending',
        },
      });

      const legalBallsAfter = legalBallsBefore + (isLegal ? 1 : 0);
      const runsAfter = runsBefore + totalRuns;
      const wicketsAfter = Math.min(10, wicketsBefore + (isWicket ? 1 : 0));
      const maxLegalBalls = seqMatch.oversPerInnings * 6;

      let nextInnings = currentInnings;
      let nextBattingTeam = battingTeam;
      let nextBowlingTeam = bowlingTeam;
      let nextTargetRuns = targetRuns;
      let nextStatus = status;

      if (currentInnings === 1 && (legalBallsAfter >= maxLegalBalls || wicketsAfter >= 10)) {
        nextInnings = 2;
        nextTargetRuns = runsAfter + 1;
        nextBattingTeam = bowlingTeam;
        nextBowlingTeam = battingTeam;
        nextStatus = 'live';
      } else if (
        currentInnings === 2 &&
        ((targetRuns != null && runsAfter >= targetRuns) ||
          legalBallsAfter >= maxLegalBalls ||
          wicketsAfter >= 10)
      ) {
        nextStatus = 'completed';
      }

      const finalMatch =
        nextInnings !== currentInnings ||
        nextBattingTeam !== battingTeam ||
        nextTargetRuns !== targetRuns ||
        nextStatus !== status
          ? await tx.match.update({
              where: { id: matchId },
              data: {
                currentInnings: nextInnings,
                battingTeam: nextBattingTeam,
                bowlingTeam: nextBowlingTeam,
                targetRuns: nextTargetRuns,
                status: nextStatus,
              },
            })
          : seqMatch;

      const allCycleBalls = [...cycleBalls, createdBall];
      const scoreboard = computeScoreboard(allCycleBalls, {
        oversPerInnings: finalMatch.oversPerInnings,
        currentInnings: finalMatch.currentInnings,
        targetRuns: finalMatch.targetRuns,
        status: finalMatch.status,
      });

      return {
        ball: createdBall,
        scoreboard,
        match: finalMatch,
      };
    },
    {
      timeout: 15000,
    }
  );

  // Publish strictly AFTER database commit succeeds.
  const serializedBall = serializeBall(txResult.ball);
  if (eventBus) {
    const raw = JSON.stringify(serializedBall);
    await eventBus.publish(`match:${matchId}`, raw);
  }

  notifyBallCommitted({
    matchId,
    ball: serializedBall,
    scoreboard: txResult.scoreboard,
    match: txResult.match,
    inningsEnded:
      txResult.match.currentInnings !== txResult.ball.innings ||
      txResult.match.status === 'completed',
  });

  return {
    ball: serializedBall,
    scoreboard: txResult.scoreboard,
    match: txResult.match,
  };
}
