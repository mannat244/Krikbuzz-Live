import { Sparkles } from 'lucide-react';
import { getBallBadge, shortPlayerName } from '../utils/scoreboard.js';

function stampStyles(variant) {
  switch (variant) {
    case 'wicket':
      return 'bg-[#DC2626] text-white';
    case 'four':
      return 'bg-[#1D4ED8] text-white';
    case 'six':
      return 'bg-[#D97706] text-white';
    case 'extra':
      return 'bg-[#475569] text-white text-[10px]';
    case 'dot':
      return 'bg-[#ECEEE9] text-[#64748B]';
    default:
      return 'bg-[#0B1A16]/10 text-[#18221F]';
  }
}

function rowHighlight(variant) {
  if (variant === 'wicket') return 'border-l-[3px] border-l-[#DC2626] bg-[#FEF2F2]/60';
  if (variant === 'six') return 'border-l-[3px] border-l-[#D97706] bg-[#FFFBEB]/50';
  if (variant === 'four') return 'border-l-[3px] border-l-[#1D4ED8] bg-[#EFF6FF]/45';
  return 'border-l-[3px] border-l-transparent';
}

function outcomeHeadline(ball) {
  if (ball.isWicket) return `WICKET (${ball.wicketType || 'out'})`;
  if (ball.extraType === 'wide') return `WIDE (+${ball.extraRuns})`;
  if (ball.extraType === 'no_ball') return `NO BALL (+${ball.totalRuns})`;
  if (ball.extraType === 'bye') return `${ball.extraRuns} BYE${ball.extraRuns === 1 ? '' : 'S'}`;
  if (ball.extraType === 'leg_bye') return `${ball.extraRuns} LEG BYE${ball.extraRuns === 1 ? '' : 'S'}`;
  if (ball.batRuns === 6) return 'SIX';
  if (ball.batRuns === 4) return 'FOUR';
  if (ball.totalRuns === 0) return 'no run';
  return `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`;
}

export function BallFeedTab({ balls = [], summaries = [], loading }) {
  if (loading && balls.length === 0) {
    return (
      <div className="rounded-lg border border-[#E6E8E3] bg-white divide-y divide-[#ECEEE9]">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex gap-3 px-3.5 py-3.5">
            <div className="flex w-11 flex-col items-center gap-1.5">
              <div className="h-3 w-7 animate-pulse rounded bg-[#ECEEE9]" />
              <div className="h-8 w-8 animate-pulse rounded-full bg-[#ECEEE9]" />
            </div>
            <div className="flex-1 space-y-2 pt-0.5">
              <div className="h-3.5 w-44 animate-pulse rounded bg-[#ECEEE9]" />
              <div className="h-3.5 w-full animate-pulse rounded bg-[#F5F6F3]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const orderedBalls = [...balls].sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));

  return (
    <div className="space-y-3">
      {/* G2: Innings Summaries with 3 highlights */}
      {summaries.length > 0 &&
        summaries.map((item) => (
          <section
            key={`sum-${item.cycleNumber}-${item.innings}`}
            aria-label={`Innings ${item.innings} summary`}
            className="rounded-lg border border-[#E6E8E3] bg-white px-4 py-3.5 border-l-[3px] border-l-[#059669]"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#059669]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Innings {item.innings} Summary
            </div>
            <p className="mt-1.5 text-[13px] leading-[1.45] text-[#18221F] font-medium">
              {item.summary}
            </p>
            {Array.isArray(item.highlights) && item.highlights.length > 0 && (
              <ul className="mt-2 space-y-1 text-[12px] text-[#475569] list-disc pl-4">
                {item.highlights.map((h, idx) => (
                  <li key={idx}>{h}</li>
                ))}
              </ul>
            )}
          </section>
        ))}

      {/* Unified white ball-by-ball editorial sheet */}
      {orderedBalls.length === 0 ? (
        <div className="rounded-lg border border-[#E6E8E3] bg-white px-5 py-10 text-center">
          <p className="text-[14px] font-semibold text-[#18221F]">Waiting for the first ball</p>
          <p className="mt-1 text-[13px] text-[#64748B]">
            Live deliveries and AI commentary will appear here automatically.
          </p>
        </div>
      ) : (
        <div
          className="overflow-hidden rounded-lg border border-[#E6E8E3] bg-white divide-y divide-[#ECEEE9]"
          role="feed"
          aria-label="Ball by ball commentary"
        >
          {orderedBalls.map((ball, idx) => {
            const badge = getBallBadge(ball);
            return (
              <article
                key={ball.seq}
                className={`flex gap-3 px-3.5 py-3 transition-colors ${rowHighlight(badge.variant)} ${idx === 0 ? 'animate-ball-enter' : ''}`}
              >
                {/* Left fixed 44px column: over marker + outcome stamp */}
                <div className="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span className="font-mono text-[11px] font-semibold text-[#64748B] tabular-nums">
                    {ball.over}.{ball.ballInOver}
                  </span>
                  <span
                    className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1 font-mono text-[12px] font-extrabold tabular-nums ${stampStyles(badge.variant)}`}
                  >
                    {badge.label}
                  </span>
                </div>

                {/* Right commentary content */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] font-bold text-[#0B1A16]">
                      {shortPlayerName(ball.bowler)} to {shortPlayerName(ball.batter)} ·{' '}
                      <span
                        className={
                          badge.variant === 'wicket'
                            ? 'text-[#DC2626]'
                            : badge.variant === 'six'
                              ? 'text-[#D97706]'
                              : badge.variant === 'four'
                                ? 'text-[#1D4ED8]'
                                : 'text-[#475569]'
                        }
                      >
                        {outcomeHeadline(ball)}
                      </span>
                    </p>
                    <span className="font-mono text-[10px] text-[#94A3B8] shrink-0 tabular-nums">
                      #{ball.seq}
                    </span>
                  </div>

                  {ball.commentary ? (
                    <p className="mt-1 text-[14px] leading-[1.45] text-[#18221F]">
                      {ball.commentary}
                    </p>
                  ) : (
                    <div
                      className="mt-1.5 h-3.5 w-4/5 animate-pulse rounded bg-[#ECEEE9]"
                      aria-label="Generating commentary"
                    />
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
