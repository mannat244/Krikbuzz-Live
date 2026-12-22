import { X } from 'lucide-react';

export function WicketToast({ ball, onDismiss }) {
  if (!ball) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-24px)] max-w-sm -translate-x-1/2 rounded-lg border border-[#DC2626]/30 bg-[#0B1A16] px-3.5 py-2.5 text-white shadow-lg"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#F87171]">
            Wicket · {ball.over}.{ball.ballInOver}
          </p>
          <p className="mt-0.5 text-[13px] font-semibold">
            {ball.dismissedPlayer || ball.batter} out ({ball.wicketType || 'out'})
          </p>
          <p className="text-[11px] text-[#9AB0A8]">Bowled by {ball.bowler}</p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss wicket alert"
          className="rounded p-1 text-[#9AB0A8] hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
