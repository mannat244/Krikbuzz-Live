import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';
import { computeScoreboard } from './cricketEngine.js';

function buildOverByOver(inningsBalls) {
  const byOver = new Map();
  for (const ball of inningsBalls) {
    let entry = byOver.get(ball.over);
    if (!entry) {
      entry = { over: ball.over, runs: 0, wickets: 0, bowler: ball.bowler };
      byOver.set(ball.over, entry);
    }
    entry.runs += ball.totalRuns;
    if (ball.isWicket) entry.wickets += 1;
    entry.bowler = ball.bowler;
  }
  return [...byOver.values()].sort((a, b) => a.over - b.over);
}

/**
 * Pure builder creating a deterministic, authoritative Match Fact Sheet from DB rows.
 */
export function buildFactSheetFromRows(match, cycleBalls = [], summaries = []) {
  const sortedBalls = [...cycleBalls].sort((a, b) => a.seq - b.seq);
  const scoreboard = computeScoreboard(sortedBalls, {
    oversPerInnings: match.oversPerInnings,
    currentInnings: match.currentInnings,
    targetRuns: match.targetRuns,
    status: match.status,
  });

  const inningsList = [];
  const allBatters = [];
  const allBowlers = [];

  for (const innNum of [1, 2]) {
    const innData = scoreboard.innings[innNum];
    if (!innData) continue;
    const innBalls = sortedBalls.filter((b) => b.innings === innNum);
    if (innNum === 2 && innBalls.length === 0 && match.currentInnings < 2) continue;

    const battingTeam =
      innBalls[0]?.battingTeam ||
      (innNum === match.currentInnings
        ? match.battingTeam
        : match.battingTeam === match.teamA
          ? match.teamB
          : match.teamA);

    inningsList.push({
      innings: innNum,
      battingTeam,
      runs: innData.runs,
      wickets: innData.wickets,
      overs: innData.overs,
      legalBalls: innData.legalBalls,
      runRate: innData.runRate,
      requiredRunRate: innData.requiredRunRate,
      extras: innData.extras,
      batters: innData.topBatters,
      bowlers: innData.topBowlers,
      overByOver: buildOverByOver(innBalls),
    });

    for (const b of innData.topBatters) {
      allBatters.push({ batter: b.name, innings: innNum, ...b });
    }
    for (const bw of innData.topBowlers) {
      allBowlers.push({ bowler: bw.name, innings: innNum, ...bw });
    }
  }

  // Top scorers (supports ties)
  const maxRuns = allBatters.length > 0 ? Math.max(...allBatters.map((b) => b.runs)) : 0;
  const topScorers = allBatters
    .filter((b) => b.runs === maxRuns && (b.runs > 0 || b.ballsFaced > 0))
    .map((b) => ({
      batter: b.batter,
      innings: b.innings,
      runs: b.runs,
      ballsFaced: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
    }));

  // Top wicket takers (supports ties)
  const maxWickets = allBowlers.length > 0 ? Math.max(...allBowlers.map((b) => b.wickets)) : 0;
  const topWicketTakers =
    maxWickets > 0
      ? allBowlers
          .filter((b) => b.wickets === maxWickets)
          .map((b) => ({
            bowler: b.bowler,
            innings: b.innings,
            wickets: b.wickets,
            runsConceded: b.runsConceded,
            overs: b.overs,
            economy: b.economy,
          }))
      : [];

  const allOvers = inningsList.flatMap((inn) => inn.overByOver.map((o) => ({ innings: inn.innings, ...o })));
  const mostExpensiveOver =
    allOvers.length > 0
      ? allOvers.reduce((max, cur) => (cur.runs > max.runs ? cur : max), allOvers[0])
      : null;

  const eligibleBowlers = allBowlers.filter((b) => b.legalBalls >= 1);
  const mostEconomicalBowler =
    eligibleBowlers.length > 0
      ? eligibleBowlers.reduce((best, cur) => (cur.economy < best.economy ? cur : best), eligibleBowlers[0])
      : null;

  const recentBalls = sortedBalls.slice(-12).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ballInOver: b.ballInOver,
    batter: b.batter,
    bowler: b.bowler,
    totalRuns: b.totalRuns,
    extraType: b.extraType,
    isWicket: b.isWicket,
    wicketType: b.wicketType ?? null,
  }));

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      venue: match.venue,
      format: match.format,
      status: match.status,
      currentInnings: match.currentInnings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      targetRuns: match.targetRuns,
      oversPerInnings: match.oversPerInnings,
    },
    totalBallsRecorded: sortedBalls.length,
    innings: inningsList,
    leaders: {
      topScorers,
      topWicketTakers,
      mostExpensiveOver,
      mostEconomicalBowler,
    },
    recentBalls,
    inningsSummaries: summaries.map((s) => ({
      innings: s.innings,
      summary: s.summary,
      highlights: s.highlights,
    })),
    availableFieldsNote:
      'ONLY the above stored match events and derived stats exist. Weather, temperature, pitch reports, crowd size, player salaries, career records, head-to-head history, past World Cups, and future outcomes are NOT available in this data.',
  };
}

/**
 * Load a match and its current-cycle balls/summaries from Postgres to build a Match Fact Sheet.
 */
export async function buildMatchFactSheet(matchId) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(`Match not found: ${matchId}`, 404, 'MATCH_NOT_FOUND');
  }

  const [cycleBalls, summaries] = await Promise.all([
    prisma.ball.findMany({
      where: {
        matchId,
        cycleNumber: match.cycleNumber,
      },
      orderBy: { seq: 'asc' },
    }),
    prisma.inningsSummary.findMany({
      where: {
        matchId,
        cycleNumber: match.cycleNumber,
      },
      orderBy: { innings: 'asc' },
    }),
  ]);

  return buildFactSheetFromRows(match, cycleBalls, summaries);
}

/**
 * Extract the set of allowed numeric tokens from a Match Fact Sheet
 * for post-generation hallucination verification.
 */
export function buildAllowedNumbersSet(factSheet) {
  const allowed = new Set(['0', '1', '2', '3', '4', '6', '10', '11', '20']);
  const serialized = JSON.stringify(factSheet);
  const matches = serialized.match(/\d+(?:\.\d+)?/g) || [];

  for (const token of matches) {
    allowed.add(token);
    const num = Number(token);
    if (Number.isFinite(num)) {
      allowed.add(String(num));
      allowed.add(num.toFixed(1));
      allowed.add(num.toFixed(2));
      if (num % 1 === 0) {
        allowed.add(String(Math.round(num)));
      }
      // Allow integer part of overs like "1.2" -> "1", "2"
      if (token.includes('.')) {
        const [intPart, fracPart] = token.split('.');
        allowed.add(intPart);
        allowed.add(fracPart);
      }
    }
  }

  return allowed;
}

/**
 * Find any numeric tokens in candidate answer text that do NOT appear in allowedNumbers.
 * @param {string} text
 * @param {Set<string>} allowedNumbers
 * @returns {string[]}
 */
export function findUngroundedNumbers(text, allowedNumbers) {
  const tokens = String(text || '').match(/\d+(?:\.\d+)?/g) || [];
  const suspicious = [];
  for (const tok of tokens) {
    if (allowedNumbers.has(tok)) continue;
    const num = Number(tok);
    if (Number.isFinite(num) && (allowedNumbers.has(String(num)) || allowedNumbers.has(num.toFixed(1)))) {
      continue;
    }
    suspicious.push(tok);
  }
  return suspicious;
}
