/**
 * Single source of truth converting a Prisma Ball record into the canonical JSON payload
 * shared across REST (`GET /api/matches/:id/balls`) and WebSocket (`/ws`) messages.
 * @param {object} ball
 * @returns {object}
 */
export function serializeBall(ball) {
  return {
    type: 'ball',
    seq: ball.seq,
    id: ball.id,
    matchId: ball.matchId,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    isLegal: ball.isLegal,
    extraType: ball.extraType,
    batRuns: ball.batRuns,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    runs: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType ?? null,
    batter: ball.batter,
    nonStriker: ball.nonStriker ?? null,
    bowler: ball.bowler,
    dismissedPlayer: ball.dismissedPlayer ?? null,
    battingTeam: ball.battingTeam,
    commentary: ball.commentary ?? null,
    commentaryStatus: ball.commentaryStatus ?? 'pending',
    createdAt:
      ball.createdAt instanceof Date
        ? ball.createdAt.toISOString()
        : new Date(ball.createdAt).toISOString(),
  };
}
