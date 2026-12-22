import { prisma } from '../config/prisma.js';
import { computeScoreboard } from './cricketEngine.js';

/**
 * List all matches with derived scoreboard summaries computed strictly
 * from balls belonging to each match's current cycleNumber.
 * Sorted with the "demo" match first.
 * @returns {Promise<Array<object>>}
 */
export async function listMatches() {
  const matches = await prisma.match.findMany({
    include: {
      balls: {
        orderBy: { seq: 'asc' },
      },
      inningsSummaries: {
        orderBy: { innings: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const sorted = matches.sort((a, b) => {
    if (a.id === 'demo') return -1;
    if (b.id === 'demo') return 1;
    return 0;
  });

  return sorted.map((match) => {
    const cycleBalls = match.balls.filter((ball) => ball.cycleNumber === match.cycleNumber);
    const inningsSummaries = match.inningsSummaries
      .filter((s) => s.cycleNumber === match.cycleNumber)
      .map((s) => ({
        innings: s.innings,
        summary: s.summary,
        highlights: s.highlights,
        createdAt: s.createdAt.toISOString(),
      }));
    const scoreboard = computeScoreboard(cycleBalls, {
      oversPerInnings: match.oversPerInnings,
      currentInnings: match.currentInnings,
      targetRuns: match.targetRuns,
      status: match.status,
    });

    return {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      teamAFull: match.teamAFull,
      teamBFull: match.teamBFull,
      venue: match.venue,
      format: match.format,
      oversPerInnings: match.oversPerInnings,
      status: match.status,
      currentInnings: match.currentInnings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      targetRuns: match.targetRuns,
      lastSeq: match.lastSeq,
      cycleNumber: match.cycleNumber,
      scoreboard,
      inningsSummaries,
    };
  });
}
