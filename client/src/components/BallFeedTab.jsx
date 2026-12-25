import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio, Sparkles } from 'lucide-react';
import { getBallBadge, shortPlayerName } from '../utils/scoreboard.js';
import { cancelSpeech, speakUtterance } from '../utils/speech.js';

const RADIO_MODES = ['off', 'key', 'all'];
const RADIO_LABELS = {
  off: 'Radio: Off',
  key: 'Radio: Key Moments',
  all: 'Radio: All Balls',
};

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

function isKeyMoment(ball) {
  return (
    Boolean(ball.isWicket) ||
    ball.batRuns === 4 ||
    ball.batRuns === 6 ||
    (ball.isLegal && ball.ballInOver === 6)
  );
}

/**
 * Compute per-over totals and cumulative team score at the end of each completed over.
 */
function buildOverSummaries(balls) {
  const chronological = [...balls].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const summaryByLastSeq = new Map();
  const innTotals = { 1: { runs: 0, wickets: 0 }, 2: { runs: 0, wickets: 0 } };
  const overRunsMap = new Map();

  for (const ball of chronological) {
    const inn = ball.innings ?? 1;
    const total = ball.totalRuns ?? ball.runs ?? (ball.batRuns ?? 0) + (ball.extraRuns ?? 0);
    innTotals[inn].runs += total;
    if (ball.isWicket) innTotals[inn].wickets = Math.min(10, innTotals[inn].wickets + 1);

    const overKey = `${inn}-${ball.over}`;
    const prevOverRuns = overRunsMap.get(overKey) || 0;
    const nextOverRuns = prevOverRuns + total;
    overRunsMap.set(overKey, nextOverRuns);

    if (ball.isLegal && ball.ballInOver === 6) {
      summaryByLastSeq.set(ball.seq, {
        over: ball.over,
        overRuns: nextOverRuns,
        team: ball.battingTeam || 'IND',
        runs: innTotals[inn].runs,
        wickets: innTotals[inn].wickets,
      });
    }
  }

  return summaryByLastSeq;
}

export function BallFeedTab({ balls = [], summaries = [], loading, voiceModalOpen = false }) {
  const [radioMode, setRadioMode] = useState('off'); // off | key | all
  const lastSpokenSeqRef = useRef(0);

  const cycleRadioMode = () => {
    setRadioMode((prev) => {
      const next = RADIO_MODES[(RADIO_MODES.indexOf(prev) + 1) % RADIO_MODES.length];
      if (next === 'off') {
        cancelSpeech();
      } else if (balls.length > 0) {
        // Start from current latest ball so turning on Radio doesn't blast historical balls.
        lastSpokenSeqRef.current = Math.max(...balls.map((b) => b.seq ?? 0));
      }
      return next;
    });
  };

  // Auto-pause Radio Mode whenever Live Voice Studio is open.
  useEffect(() => {
    if (voiceModalOpen) {
      cancelSpeech();
    }
  }, [voiceModalOpen]);

  // Zero-token live radio commentary reading already-received feed text aloud.
  useEffect(() => {
    if (radioMode === 'off' || voiceModalOpen || balls.length === 0) return;

    const latest = [...balls].sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))[0];
    if (!latest || (latest.seq ?? 0) <= lastSpokenSeqRef.current) return;
    if (!latest.commentary) return;
    if (radioMode === 'key' && !isKeyMoment(latest)) {
      lastSpokenSeqRef.current = latest.seq;
      return;
    }

    lastSpokenSeqRef.current = latest.seq;
    speakUtterance(latest.commentary, { lang: 'en-IN', rate: 1.04 });
  }, [balls, radioMode, voiceModalOpen]);

  useEffect(() => () => cancelSpeech(), []);

  const overSummaryBySeq = useMemo(() => buildOverSummaries(balls), [balls]);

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
      {/* Feed Header Bar with Radio Mode toggle */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-medium text-[#64748B] tabular-nums">
          {balls.length} {balls.length === 1 ? 'ball' : 'balls'}
        </span>

        <button
          type="button"
          onClick={cycleRadioMode}
          aria-pressed={radioMode !== 'off'}
          title="Cycle zero-token browser speech radio commentary"
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            radioMode !== 'off'
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]'
              : 'border-[#E6E8E3] bg-white text-[#475569] hover:bg-[#F5F6F3]'
          }`}
        >
          <Radio
            className={`h-3 w-3 ${radioMode !== 'off' ? 'text-[#059669] animate-pulse' : 'text-[#64748B]'}`}
            aria-hidden="true"
          />
          {RADIO_LABELS[radioMode]}
        </button>
      </div>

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
            const overEnd = overSummaryBySeq.get(ball.seq);

            return (
              <div key={ball.seq}>
                {overEnd && (
                  <div className="flex items-center justify-between border-b border-[#ECEEE9] bg-[#F5F6F3] px-3.5 py-1.5 text-[11px] font-semibold text-[#475569] tabular-nums">
                    <span>
                      End of Over {overEnd.over} · {overEnd.overRuns} run{overEnd.overRuns === 1 ? '' : 's'}
                    </span>
                    <span className="font-mono text-[#0B1A16]">
                      {overEnd.team} {overEnd.runs}/{overEnd.wickets}
                    </span>
                  </div>
                )}

                <article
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
