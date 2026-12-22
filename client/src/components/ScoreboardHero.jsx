import { getBallBadge, shortPlayerName } from '../utils/scoreboard.js';

function overPillClasses(variant) {
  switch (variant) {
    case 'wicket':
      return 'bg-[#DC2626] text-white';
    case 'four':
      return 'bg-[#1D4ED8] text-white';
    case 'six':
      return 'bg-[#D97706] text-white';
    case 'extra':
      return 'bg-[#334155] text-[#E2E8F0]';
    case 'dot':
      return 'bg-white/10 text-[#9AB0A8]';
    default:
      return 'bg-white/15 text-white';
  }
}

function formatSyncTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ScoreboardHero({
  match,
  scoreboard,
  status,
  lastSyncedAt,
  lastEventFlash,
  loading,
}) {
  if (loading && !match) {
    return (
      <section
        aria-label="Loading scoreboard"
        className="text-white"
        style={{ background: 'linear-gradient(180deg, #0E231D 0%, #091612 100%)' }}
      >
        <div className="mx-auto max-w-lg px-4 py-4 lg:max-w-6xl lg:px-6">
          <div className="h-3.5 w-36 animate-pulse rounded bg-white/15" />
          <div className="mt-3 flex items-end justify-between">
            <div className="h-10 w-36 animate-pulse rounded bg-white/15" />
            <div className="h-8 w-24 animate-pulse rounded bg-white/10" />
          </div>
          <div className="mt-3 h-6 w-full animate-pulse rounded bg-white/10" />
        </div>
      </section>
    );
  }

  const flashClass =
    lastEventFlash?.kind === 'wicket'
      ? 'flash-wicket'
      : lastEventFlash?.kind === 'six'
        ? 'flash-six'
        : lastEventFlash?.kind === 'four'
          ? 'flash-four'
          : '';

  const inningsLabel =
    match?.status === 'completed'
      ? 'Final'
      : `${scoreboard.activeInnings === 2 ? '2nd' : '1st'} Inn`;

  const statusDotClass =
    status === 'live'
      ? 'bg-[#10B981] animate-pulse'
      : status === 'reconnecting'
        ? 'bg-[#D97706]'
        : 'bg-[#DC2626]';

  const statusLabel =
    status === 'live'
      ? 'LIVE'
      : status === 'reconnecting'
        ? 'SYNCING'
        : status === 'offline'
          ? 'OFFLINE'
          : 'CONNECTING';

  const striker = scoreboard.currentStriker;
  const bowler = scoreboard.currentBowler;
  const overBalls = scoreboard.currentOverBalls || [];

  return (
    <section
      key={lastEventFlash ? `flash-${lastEventFlash.key}` : 'sb'}
      aria-label="Live scoreboard"
      className={`text-white border-b border-white/10 ${flashClass}`}
      style={{ background: 'linear-gradient(180deg, #0E231D 0%, #091612 100%)' }}
    >
      <div className="mx-auto max-w-lg px-4 pt-3 pb-3 lg:max-w-6xl lg:px-6 lg:py-4">
        {/* Top metadata row */}
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-[#9AB0A8]">
            {scoreboard.battingTeam} vs {scoreboard.bowlingTeam} · {inningsLabel}
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.08em] text-white shrink-0">
            <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
            {statusLabel}
          </span>
        </div>

        {/* Main score + stat block */}
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-[2.5rem] sm:text-[2.75rem] font-extrabold leading-none tracking-[-0.03em] tabular-nums">
              {scoreboard.runs}/{scoreboard.wickets}
            </span>
            <span className="font-mono text-base sm:text-lg font-medium text-[#9AB0A8] tabular-nums">
              ({scoreboard.overs})
            </span>
          </div>

          <div className="flex items-center gap-4 text-right shrink-0">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8DA39B]">
                CRR
              </div>
              <div className="font-mono text-sm font-bold text-white tabular-nums">
                {Number(scoreboard.runRate || 0).toFixed(2)}
              </div>
            </div>

            {scoreboard.targetRuns != null ? (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8DA39B]">
                  TGT {scoreboard.targetRuns}
                </div>
                <div className="font-mono text-sm font-bold text-[#10B981] tabular-nums">
                  {scoreboard.requiredRunRate != null
                    ? `REQ ${Number(scoreboard.requiredRunRate).toFixed(2)}`
                    : '—'}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8DA39B]">
                  OVERS
                </div>
                <div className="font-mono text-sm font-bold text-[#D1DFDA] tabular-nums">
                  {match?.oversPerInnings ?? 20}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Screen reader score announcer */}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {scoreboard.battingTeam} {scoreboard.runs} for {scoreboard.wickets} after {scoreboard.overs} overs.
        </div>

        {/* Striker, bowler & current over pills */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2">
          <div className="flex min-w-0 items-center gap-3 text-[12px] text-[#D1DFDA] tabular-nums">
            <span className="truncate">
              <span className="font-semibold text-white">
                {striker ? `${shortPlayerName(striker.name)}*` : 'Waiting'}
              </span>{' '}
              {striker ? (
                <span className="font-mono text-[11px] text-[#9AB0A8]">
                  {striker.runs}({striker.ballsFaced})
                </span>
              ) : null}
            </span>
            {bowler && (
              <span className="truncate border-l border-white/15 pl-3">
                <span className="font-medium text-[#E5EFEA]">
                  {shortPlayerName(bowler.name)}
                </span>{' '}
                <span className="font-mono text-[11px] text-[#9AB0A8]">
                  {bowler.wickets}-{bowler.runsConceded} ({bowler.overs})
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5" aria-label="This over">
            <span className="hidden sm:inline text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8DA39B] mr-0.5">
              This Over
            </span>
            {overBalls.length === 0 ? (
              <span className="font-mono text-[11px] text-[#8DA39B]">0 balls</span>
            ) : (
              overBalls.map((ball) => {
                const badge = getBallBadge(ball);
                return (
                  <span
                    key={ball.seq}
                    className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-mono text-[11px] font-bold tabular-nums ${overPillClasses(badge.variant)}`}
                    title={`Over ${ball.over}.${ball.ballInOver}: ${badge.label}`}
                  >
                    {badge.label}
                  </span>
                );
              })
            )}
          </div>
        </div>

        {/* Offline cached notice */}
        {status === 'offline' && lastSyncedAt && (
          <div className="mt-2 rounded bg-[#DC2626]/20 px-2 py-1 text-[11px] font-medium text-[#FECACA]">
            Offline mode — showing cached scorecard from {formatSyncTime(lastSyncedAt)}
          </div>
        )}
      </div>
    </section>
  );
}
