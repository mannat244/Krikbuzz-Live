import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { recordBall, requireMatch, resetDemoMatch } from './ballService.js';

const SQUADS = {
  IND: {
    batters: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
    ],
  },
  AUS: {
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Josh Inglis',
      'Marcus Stoinis',
      'Tim David',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Josh Hazlewood',
      'Pat Cummins',
      'Adam Zampa',
      'Glenn Maxwell',
      'Marcus Stoinis',
    ],
  },
};

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught', 'stumped', 'run_out'];

function getSquad(teamCode) {
  return SQUADS[teamCode] || SQUADS.IND;
}

/**
 * Hydrate striker, non-striker, dismissed batters, and current/previous bowler
 * from the stored balls of the active innings.
 */
function hydrateInningsLineup(match, inningsBalls) {
  const battingSquad = getSquad(match.battingTeam).batters;
  const bowlingSquad = getSquad(match.bowlingTeam).bowlers;

  let striker = battingSquad[0];
  let nonStriker = battingSquad[1];
  let nextBatterIdx = 2;
  const dismissedSet = new Set();

  let currentBowler = bowlingSquad[0];
  let previousOverBowler = null;

  for (const ball of inningsBalls) {
    if (ball.bowler) {
      currentBowler = ball.bowler;
    }

    if (ball.isWicket) {
      const outPlayer = ball.dismissedPlayer || ball.batter;
      dismissedSet.add(outPlayer);
      if (nextBatterIdx < battingSquad.length) {
        const incoming = battingSquad[nextBatterIdx++];
        if (outPlayer === striker) striker = incoming;
        else if (outPlayer === nonStriker) nonStriker = incoming;
      }
    } else if (ball.batRuns % 2 === 1 || ((ball.extraType === 'bye' || ball.extraType === 'leg_bye') && ball.extraRuns % 2 === 1)) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    if (ball.isLegal && ball.ballInOver === 6) {
      [striker, nonStriker] = [nonStriker, striker];
      previousOverBowler = currentBowler;
      const candidates = bowlingSquad.filter((b) => b !== previousOverBowler);
      currentBowler = candidates[ball.over % candidates.length];
    }
  }

  return { striker, nonStriker, bowler: currentBowler, previousOverBowler, dismissedSet };
}

/**
 * Generate a realistic weighted cricket delivery outcome.
 */
function generateWeightedOutcome(lineup) {
  const r = Math.random();
  if (r < 0.32) {
    return { extraType: 'none', batRuns: 0, extraRuns: 0, isWicket: false };
  }
  if (r < 0.62) {
    return { extraType: 'none', batRuns: 1, extraRuns: 0, isWicket: false };
  }
  if (r < 0.72) {
    return { extraType: 'none', batRuns: 2, extraRuns: 0, isWicket: false };
  }
  if (r < 0.74) {
    return { extraType: 'none', batRuns: 3, extraRuns: 0, isWicket: false };
  }
  if (r < 0.86) {
    return { extraType: 'none', batRuns: 4, extraRuns: 0, isWicket: false };
  }
  if (r < 0.92) {
    return { extraType: 'none', batRuns: 6, extraRuns: 0, isWicket: false };
  }
  if (r < 0.96) {
    const wicketType = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
    return {
      extraType: 'none',
      batRuns: 0,
      extraRuns: 0,
      isWicket: true,
      wicketType,
      dismissedPlayer: wicketType === 'run_out' && Math.random() < 0.4 ? lineup.nonStriker : lineup.striker,
    };
  }
  if (r < 0.985) {
    return { extraType: 'wide', batRuns: 0, extraRuns: 1, isWicket: false };
  }
  if (r < 0.995) {
    return { extraType: 'no_ball', batRuns: Math.random() < 0.5 ? 1 : 0, extraRuns: 1, isWicket: false };
  }
  return {
    extraType: Math.random() < 0.5 ? 'bye' : 'leg_bye',
    batRuns: 0,
    extraRuns: 1,
    isWicket: false,
  };
}

/**
 * Create a simulator service bound to an EventBus instance.
 * @param {{ eventBus: object, intervalMs?: number }} options
 */
export function createSimulatorService({ eventBus, intervalMs = 2500 }) {
  const instanceId = crypto.randomUUID();
  const timers = new Map();
  const running = new Set();

  /**
   * Generate, persist, and broadcast the next delivery for a match.
   * Accepts optional overrides for deterministic testing.
   * @param {string} matchId
   * @param {object} [overrides={}]
   */
  async function simulateNextBall(matchId, overrides = {}) {
    const match = await requireMatch(matchId);

    const activeCycle = match.status === 'completed' && matchId === 'demo' ? match.cycleNumber + 1 : match.cycleNumber;
    const activeInnings = match.status === 'completed' && matchId === 'demo' ? 1 : match.currentInnings;

    const inningsBalls = await prisma.ball.findMany({
      where: {
        matchId,
        cycleNumber: activeCycle,
        innings: activeInnings,
      },
      orderBy: { seq: 'asc' },
    });

    const lineup = hydrateInningsLineup(
      {
        ...match,
        battingTeam: match.status === 'completed' && matchId === 'demo' ? match.teamA : match.battingTeam,
        bowlingTeam: match.status === 'completed' && matchId === 'demo' ? match.teamB : match.bowlingTeam,
      },
      inningsBalls
    );

    const baseOutcome = generateWeightedOutcome(lineup);
    const extraType = overrides.extraType ?? baseOutcome.extraType;
    const batRuns = overrides.batRuns ?? baseOutcome.batRuns;
    const defaultExtraRuns =
      extraType === 'wide' || extraType === 'no_ball'
        ? 1
        : extraType === 'bye' || extraType === 'leg_bye'
          ? 1
          : 0;
    const extraRuns =
      overrides.extraRuns !== undefined
        ? overrides.extraRuns
        : overrides.extraType !== undefined
          ? defaultExtraRuns
          : baseOutcome.extraRuns;
    const isWicket = overrides.isWicket !== undefined ? Boolean(overrides.isWicket) : baseOutcome.isWicket;
    const wicketType = isWicket ? overrides.wicketType ?? baseOutcome.wicketType ?? 'caught' : null;
    const batter = overrides.batter ?? lineup.striker;
    const nonStriker = overrides.nonStriker ?? lineup.nonStriker;
    const bowler = overrides.bowler ?? lineup.bowler;
    const dismissedPlayer = isWicket
      ? overrides.dismissedPlayer ?? (overrides.isWicket !== undefined ? batter : baseOutcome.dismissedPlayer ?? batter)
      : null;

    return recordBall(
      matchId,
      {
        extraType,
        batRuns,
        extraRuns,
        isWicket,
        wicketType,
        batter,
        nonStriker,
        bowler,
        dismissedPlayer,
      },
      { eventBus }
    );
  }

  /**
   * Start the chained setTimeout background simulator loop for a match (typically "demo").
   * Uses a Redis leader lease when EventBus is in redis mode.
   */
  function startLoop(matchId = 'demo') {
    if (running.has(matchId)) return false;
    running.add(matchId);

    const leaseKey = `krikbuzz:sim:leader:${matchId}`;
    const leaseTtlMs = Math.max(intervalMs * 3, 5000);

    const scheduleNext = () => {
      if (!running.has(matchId)) return;
      const timer = setTimeout(async () => {
        if (!running.has(matchId)) return;
        try {
          const isLeader = await eventBus.acquireOrRenewLease(leaseKey, instanceId, leaseTtlMs);
          if (isLeader) {
            await simulateNextBall(matchId);
          }
        } catch (err) {
          console.warn(`[simulator:${matchId}] Tick failed: ${err.message}`);
        } finally {
          scheduleNext();
        }
      }, intervalMs);

      if (typeof timer.unref === 'function') {
        timer.unref();
      }
      timers.set(matchId, timer);
    };

    scheduleNext();
    return true;
  }

  async function stopLoop(matchId = 'demo') {
    const wasRunning = running.delete(matchId);
    const timer = timers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      timers.delete(matchId);
    }
    if (wasRunning) {
      await eventBus.releaseLease(`krikbuzz:sim:leader:${matchId}`, instanceId);
    }
    return wasRunning;
  }

  async function stopAll() {
    const ids = [...running];
    await Promise.all(ids.map((id) => stopLoop(id)));
  }

  async function resetMatch(matchId) {
    return resetDemoMatch(matchId);
  }

  return {
    simulateNextBall,
    startLoop,
    stopLoop,
    stopAll,
    resetMatch,
    isRunning: (matchId = 'demo') => running.has(matchId),
  };
}
