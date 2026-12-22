import { useState } from 'react';
import { Check, Lock, Trophy } from 'lucide-react';
import { api } from '../services/apiClient.js';

const BUCKET_OPTIONS = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Par over' },
  { value: '11+', label: '11+', hint: 'Big over' },
];

function rankBadgeStyle(rank) {
  if (rank === 1) return 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]';
  if (rank === 2) return 'bg-[#F1F5F9] text-[#334155] border-[#CBD5E1]';
  if (rank === 3) return 'bg-[#FFEDD5] text-[#9A3412] border-[#FDBA74]';
  return 'bg-transparent text-[#64748B] border-transparent';
}

export function PredictionsTab({
  matchId,
  scoreboard,
  leaderboard = [],
  myPredictions = [],
  user,
  onOpenAuth,
  onPredictionSaved,
}) {
  const [submitting, setSubmitting] = useState('');
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text }

  const targetOver = scoreboard.nextPredictableOver;
  const targetInnings = scoreboard.activeInnings;

  const existingForTarget =
    targetOver != null
      ? myPredictions.find((p) => p.innings === targetInnings && p.over === targetOver)
      : null;

  async function handlePick(bucket) {
    if (!user) {
      onOpenAuth?.();
      return;
    }
    if (targetOver == null || submitting) return;

    setSubmitting(bucket);
    setFeedback(null);

    try {
      const res = await api.submitPrediction(matchId, {
        innings: targetInnings,
        over: targetOver,
        bucket,
      });
      onPredictionSaved?.(res.prediction);
      setFeedback({
        type: 'success',
        text: `Locked in: Over ${targetOver} → ${bucket} runs`,
      });
    } catch (err) {
      let text = err.message || 'Could not submit prediction.';
      if (err.code === 'OVER_LOCKED') {
        text = `Over ${targetOver} has already started — wait for the next over.`;
      } else if (err.code === 'DUPLICATE_PREDICTION') {
        text = `You already predicted Over ${targetOver}.`;
      }
      setFeedback({ type: 'error', text });
    } finally {
      setSubmitting('');
    }
  }

  return (
    <div className="space-y-4">
      {/* Prediction Card */}
      <section className="rounded-lg border border-[#E6E8E3] bg-white p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-bold text-[#0B1A16]">
              {targetOver != null
                ? `Predict Over ${targetOver} (${targetInnings === 2 ? '2nd' : '1st'} Inn)`
                : 'Predictions Closed'}
            </h2>
            <p className="mt-0.5 text-[12px] text-[#64748B]">
              Exact <span className="font-mono font-semibold text-[#059669]">+10</span> · Adjacent{' '}
              <span className="font-mono font-semibold text-[#475569]">+3</span> · Far{' '}
              <span className="font-mono font-semibold text-[#94A3B8]">0</span>
            </p>
          </div>
          {targetOver == null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Closed
            </span>
          )}
        </div>

        {targetOver == null ? (
          <p className="mt-3 rounded-md bg-[#F5F6F3] px-3 py-2.5 text-[13px] text-[#64748B]">
            Predictions closed — final over or innings complete.
          </p>
        ) : (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {BUCKET_OPTIONS.map((opt) => {
              const isSelected = existingForTarget?.bucket === opt.value;
              const isDisabled = Boolean(submitting) || Boolean(existingForTarget);
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => handlePick(opt.value)}
                  className={`relative flex min-h-[60px] flex-col items-center justify-center rounded-lg border px-2 py-2.5 text-center transition-all active:scale-[0.98] disabled:cursor-not-allowed ${
                    isSelected
                      ? 'border-2 border-[#059669] bg-[#ECFDF5] text-[#047857]'
                      : 'border-[#E6E8E3] bg-[#F5F6F3]/60 text-[#18221F] hover:border-[#059669]/60 hover:bg-white disabled:opacity-60'
                  }`}
                >
                  <span className="font-mono text-[15px] font-extrabold tabular-nums">
                    {opt.label}
                  </span>
                  <span className="text-[10px] font-medium text-[#64748B]">{opt.hint}</span>
                  {isSelected && (
                    <span className="absolute top-1.5 right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#059669] text-white">
                      <Check className="h-2.5 w-2.5" aria-hidden="true" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {!user && targetOver != null && (
          <p className="mt-2.5 text-[12px] text-[#64748B]">
            <button
              type="button"
              onClick={onOpenAuth}
              className="font-semibold text-[#059669] hover:underline"
            >
              Sign in
            </button>{' '}
            to lock your prediction and climb the leaderboard.
          </p>
        )}

        {feedback && (
          <p
            role="status"
            className={`mt-2.5 rounded-md px-3 py-2 text-[12px] font-medium ${
              feedback.type === 'success'
                ? 'bg-[#ECFDF5] text-[#047857]'
                : 'bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            {feedback.text}
          </p>
        )}

        {existingForTarget && !feedback && (
          <p className="mt-2.5 rounded-md bg-[#ECFDF5] px-3 py-2 text-[12px] font-medium text-[#047857]">
            Locked in: Over {existingForTarget.over} → {existingForTarget.bucket} runs
          </p>
        )}
      </section>

      {/* My Predictions History */}
      {myPredictions.length > 0 && (
        <section className="rounded-lg border border-[#E6E8E3] bg-white overflow-hidden">
          <div className="border-b border-[#ECEEE9] px-4 py-2.5">
            <h3 className="text-[12px] font-bold uppercase tracking-[0.06em] text-[#64748B]">
              My Predictions
            </h3>
          </div>
          <ul className="divide-y divide-[#ECEEE9]">
            {[...myPredictions].reverse().slice(0, 6).map((p) => (
              <li key={p.id} className="flex items-center justify-between px-4 py-2 text-[13px]">
                <span className="font-mono text-[#475569] tabular-nums">
                  Inn {p.innings} · Ov {p.over} · <strong className="text-[#0B1A16]">{p.bucket}</strong>
                </span>
                {p.pointsAwarded !== null ? (
                  <span
                    className={`font-mono text-[12px] font-bold tabular-nums ${
                      p.pointsAwarded === 10
                        ? 'text-[#059669]'
                        : p.pointsAwarded === 3
                          ? 'text-[#D97706]'
                          : 'text-[#94A3B8]'
                    }`}
                  >
                    +{p.pointsAwarded} pt ({p.actualRuns}r)
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-[#94A3B8]">Pending</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Live Leaderboard */}
      <section className="rounded-lg border border-[#E6E8E3] bg-white overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#ECEEE9] px-4 py-2.5">
          <h3 className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.06em] text-[#0B1A16]">
            <Trophy className="h-3.5 w-3.5 text-[#D97706]" aria-hidden="true" />
            Leaderboard
          </h3>
          <span className="text-[11px] text-[#64748B] tabular-nums">
            {leaderboard.length} {leaderboard.length === 1 ? 'player' : 'players'}
          </span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] font-medium text-[#475569]">No scored predictions yet</p>
            <p className="mt-0.5 text-[12px] text-[#94A3B8]">
              Rankings update automatically when each over completes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-[#F5F6F3] text-[10px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                <tr>
                  <th className="py-2 pl-4 pr-2">Rank</th>
                  <th className="py-2 px-2">Fan</th>
                  <th className="py-2 px-2 text-right">10pt</th>
                  <th className="py-2 px-2 text-right">3pt</th>
                  <th className="py-2 pl-2 pr-4 text-right">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEEE9]">
                {leaderboard.map((entry) => {
                  const isMe = user && entry.userId === user.id;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-[#ECFDF5]/60 font-semibold' : 'bg-white'}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full border font-mono text-[11px] font-bold tabular-nums ${rankBadgeStyle(entry.rank)}`}
                        >
                          {entry.rank}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-[#18221F]">
                        <span className="truncate">{entry.name}</span>
                        {isMe && (
                          <span className="ml-1.5 rounded-full bg-[#059669] px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                            You
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-[12px] text-[#059669] tabular-nums">
                        {entry.exactHits}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-[12px] text-[#64748B] tabular-nums">
                        {entry.nearHits}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right font-mono text-[13px] font-extrabold text-[#0B1A16] tabular-nums">
                        {entry.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
