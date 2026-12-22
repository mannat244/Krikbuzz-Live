import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';
import { requireMatch } from './ballService.js';
import {
  classifyOverRunsBucket,
  fromPrismaBucket,
  isOverComplete,
  isOverLocked,
  scorePrediction,
  toPrismaBucket,
} from './cricketEngine.js';

function serializePrediction(pred) {
  return {
    id: pred.id,
    matchId: pred.matchId,
    cycleNumber: pred.cycleNumber,
    userId: pred.userId,
    innings: pred.innings,
    over: pred.over,
    bucket: fromPrismaBucket(pred.bucket),
    actualRuns: pred.actualRuns ?? null,
    actualBucket: pred.actualBucket ? fromPrismaBucket(pred.actualBucket) : null,
    pointsAwarded: pred.pointsAwarded ?? null,
    scoredAt: pred.scoredAt ? pred.scoredAt.toISOString() : null,
    createdAt: pred.createdAt.toISOString(),
  };
}

/**
 * Submit a prediction for an unstarted over in a match.
 * Enforces locking (409 OVER_LOCKED) and uniqueness (409 DUPLICATE_PREDICTION).
 */
export async function submitPrediction(matchId, userId, { innings, over, bucket }) {
  const match = await requireMatch(matchId);

  if (over < 1 || over > match.oversPerInnings) {
    throw new AppError(
      `Over must be between 1 and ${match.oversPerInnings}`,
      400,
      'INVALID_OVER'
    );
  }

  if (match.status === 'completed' || innings < match.currentInnings) {
    throw new AppError(
      `Over ${over} in innings ${innings} is already locked for predictions`,
      409,
      'OVER_LOCKED'
    );
  }

  if (innings === match.currentInnings) {
    const balls = await prisma.ball.findMany({
      where: {
        matchId,
        cycleNumber: match.cycleNumber,
        innings,
      },
      select: { over: true },
    });

    if (isOverLocked(balls, over)) {
      throw new AppError(
        `Over ${over} in innings ${innings} has already started and is locked`,
        409,
        'OVER_LOCKED'
      );
    }
  }

  try {
    const created = await prisma.prediction.create({
      data: {
        matchId,
        cycleNumber: match.cycleNumber,
        userId,
        innings,
        over,
        bucket: toPrismaBucket(bucket),
      },
    });
    return serializePrediction(created);
  } catch (err) {
    if (err?.code === 'P2002') {
      throw new AppError(
        `You already submitted a prediction for innings ${innings}, over ${over}`,
        409,
        'DUPLICATE_PREDICTION'
      );
    }
    throw err;
  }
}

/**
 * Return the authenticated user's predictions for the match's current cycle.
 */
export async function getUserPredictions(matchId, userId) {
  const match = await requireMatch(matchId);
  const rows = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleNumber: match.cycleNumber,
      userId,
    },
    orderBy: [{ innings: 'asc' }, { over: 'asc' }],
  });
  return rows.map(serializePrediction);
}

/**
 * Aggregate all scored predictions for a match into a ranked leaderboard.
 */
export async function getLeaderboard(matchId) {
  await requireMatch(matchId);

  const scored = await prisma.prediction.findMany({
    where: {
      matchId,
      scoredAt: { not: null },
    },
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  const byUser = new Map();
  for (const row of scored) {
    let entry = byUser.get(row.userId);
    if (!entry) {
      entry = {
        userId: row.userId,
        name: row.user?.name || 'Fan',
        points: 0,
        exactHits: 0,
        nearHits: 0,
        scoredPredictions: 0,
      };
      byUser.set(row.userId, entry);
    }
    const pts = row.pointsAwarded ?? 0;
    entry.points += pts;
    if (pts === 10) entry.exactHits += 1;
    else if (pts === 3) entry.nearHits += 1;
    entry.scoredPredictions += 1;
  }

  const ranked = [...byUser.values()]
    .sort((a, b) => b.points - a.points || b.exactHits - a.exactHits || a.name.localeCompare(b.name))
    .map((entry, idx) => ({
      rank: idx + 1,
      ...entry,
    }));

  return ranked;
}

/**
 * Idempotently score all unscored predictions for a completed over
 * and broadcast a live leaderboard update over eventBus.
 */
export async function scoreCompletedOver(matchId, cycleNumber, innings, over, { eventBus } = {}) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) return null;

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      cycleNumber,
      innings,
    },
    orderBy: { seq: 'asc' },
  });

  const targetRuns = innings === 2 ? match.targetRuns : null;
  if (!isOverComplete(balls, over, match.oversPerInnings, targetRuns)) {
    return null;
  }

  const overBalls = balls.filter((b) => b.over === over);
  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualBucket = classifyOverRunsBucket(actualRuns);
  const prismaActualBucket = toPrismaBucket(actualBucket);

  const unscored = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleNumber,
      innings,
      over,
      scoredAt: null,
    },
  });

  if (unscored.length === 0) {
    return null;
  }

  const now = new Date();
  let updatedCount = 0;

  await prisma.$transaction(async (tx) => {
    for (const pred of unscored) {
      const apiBucket = fromPrismaBucket(pred.bucket);
      const { pointsAwarded } = scorePrediction(apiBucket, actualRuns);

      const res = await tx.prediction.updateMany({
        where: {
          id: pred.id,
          scoredAt: null,
        },
        data: {
          actualRuns,
          actualBucket: prismaActualBucket,
          pointsAwarded,
          scoredAt: now,
        },
      });
      updatedCount += res.count;
    }
  });

  if (updatedCount === 0) {
    return null;
  }

  const leaderboard = await getLeaderboard(matchId);
  const payload = {
    type: 'leaderboard',
    matchId,
    innings,
    over,
    actualRuns,
    actualBucket,
    leaderboard,
  };

  if (eventBus) {
    await eventBus.publish(`match:${matchId}`, JSON.stringify(payload));
  }

  return payload;
}
