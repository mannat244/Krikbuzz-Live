import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Server, X } from 'lucide-react';
import { api } from '../services/apiClient.js';

export function ServerWakeModal({ isOpen, onAwake, onDismiss }) {
  const [waking, setWaking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const pollingRef = useRef(false);
  const pollTimerRef = useRef(null);
  const elapsedTimerRef = useRef(null);

  const stopTimers = useCallback(() => {
    pollingRef.current = false;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (elapsedTimerRef.current) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopTimers();
      setWaking(false);
      setElapsed(0);
      setError('');
    }
    return () => stopTimers();
  }, [isOpen, stopTimers]);

  const handleWake = useCallback(() => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    setWaking(true);
    setElapsed(0);
    setError('');

    const startedAt = Date.now();
    elapsedTimerRef.current = setInterval(() => {
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      setElapsed(secs);
    }, 1000);

    const ping = async () => {
      if (!pollingRef.current) return;
      try {
        const res = await api.getHealth();
        if (res?.status === 'ok') {
          stopTimers();
          setWaking(false);
          onAwake?.();
          return;
        }
      } catch {
        // Server is still spinning up — retry shortly.
      }

      if (!pollingRef.current) return;
      if (Date.now() - startedAt > 90000) {
        stopTimers();
        setWaking(false);
        setError('Server is taking longer than expected. Please try again.');
        return;
      }

      pollTimerRef.current = setTimeout(ping, 3000);
    };

    void ping();
  }, [onAwake, stopTimers]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1A16]/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wake-modal-title"
    >
      <div className="w-full max-w-sm rounded-xl border border-[#E6E8E3] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#059669]">
              <Server className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="wake-modal-title" className="text-[15px] font-extrabold text-[#0B1A16]">
                {waking ? 'Waking up live server...' : 'Live server is sleeping'}
              </h2>
              <p className="text-[11px] font-medium text-[#64748B]">
                Hosted on Render Free Tier
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopTimers();
              onDismiss?.();
            }}
            aria-label="Close server wake dialog"
            className="rounded-full p-1 text-[#64748B] hover:bg-[#F5F6F3] hover:text-[#0B1A16]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-[13px] leading-[1.45] text-[#475569]">
          {waking
            ? 'Checking /api/health every 3 seconds. The match centre will connect automatically as soon as the server responds.'
            : 'After inactivity, the backend goes to sleep. Click below once to wake it up — it usually takes 20–45 seconds.'}
        </p>

        {waking && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#F5F6F3] px-3 py-2 text-[12px] font-semibold text-[#18221F] tabular-nums">
            <Loader2 className="h-4 w-4 animate-spin text-[#059669]" aria-hidden="true" />
            Waiting for server response... {elapsed}s
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-[12px] font-medium text-[#B91C1C]">
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={waking}
            onClick={handleWake}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0B1A16] text-[13px] font-semibold text-white transition-colors hover:bg-[#132C25] disabled:opacity-60"
          >
            {waking ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Waking server...
              </>
            ) : (
              'Wake Server & Connect'
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              stopTimers();
              onDismiss?.();
            }}
            className="h-9 w-full rounded-lg border border-[#E6E8E3] bg-white text-[12px] font-semibold text-[#475569] hover:bg-[#F5F6F3]"
          >
            Continue with cached view
          </button>
        </div>
      </div>
    </div>
  );
}
