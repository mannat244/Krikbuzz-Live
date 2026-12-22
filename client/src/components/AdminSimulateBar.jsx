import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { api } from '../services/apiClient.js';

const ACTIONS = [
  { label: '+1 Ball', payload: {} },
  { label: '4', payload: { batRuns: 4, extraType: 'none' }, tone: 'four' },
  { label: '6', payload: { batRuns: 6, extraType: 'none' }, tone: 'six' },
  { label: 'Wicket', payload: { isWicket: true, wicketType: 'bowled', batRuns: 0, extraType: 'none' }, tone: 'wicket' },
  { label: 'Wide', payload: { extraType: 'wide', batRuns: 0, extraRuns: 1 } },
  { label: 'Reset Cycle', payload: { action: 'reset' } },
];

export function AdminSimulateBar({ matchId, user, onAfterReset }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [aiCommEnabled, setAiCommEnabled] = useState(true);
  const [togglingAi, setTogglingAi] = useState(false);

  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    api
      .getCommentarySetting()
      .then((res) => {
        if (active && typeof res?.enabled === 'boolean') {
          setAiCommEnabled(res.enabled);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAdmin]);

  if (!isAdmin) return null;

  async function trigger(action) {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      await api.simulate(matchId, action.payload);
      if (action.payload.action === 'reset') {
        setNote('Cycle reset');
        onAfterReset?.();
      }
    } catch (err) {
      setNote(err.message || 'Simulate failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAiCommentary() {
    if (togglingAi) return;
    setTogglingAi(true);
    setNote('');
    try {
      const next = !aiCommEnabled;
      const res = await api.setCommentarySetting(next);
      setAiCommEnabled(Boolean(res?.enabled));
      setNote(res?.enabled ? 'AI commentary ON' : 'AI commentary OFF (tokens saved)');
    } catch (err) {
      setNote(err.message || 'Toggle failed');
    } finally {
      setTogglingAi(false);
    }
  }

  return (
    <div className="border-b border-[#E6E8E3] bg-[#0B1A16]/5">
      <div className="mx-auto flex max-w-lg flex-wrap items-center gap-1.5 px-3 py-1.5 lg:max-w-6xl lg:px-6">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#475569]">
          Admin Sim
        </span>
        {ACTIONS.map((action) => (
          <button
            key={action.label}
            type="button"
            disabled={busy}
            onClick={() => trigger(action)}
            className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
              action.tone === 'wicket'
                ? 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]'
                : action.tone === 'four'
                  ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]'
                  : action.tone === 'six'
                    ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
                    : 'border-[#D4D9D2] bg-white text-[#18221F] hover:bg-[#F5F6F3]'
            }`}
          >
            {action.label}
          </button>
        ))}

        <button
          type="button"
          disabled={togglingAi}
          onClick={handleToggleAiCommentary}
          aria-pressed={aiCommEnabled}
          title="Toggle LLM calls for ball-by-ball commentary (Ask & Chat moderation stay active)"
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
            aiCommEnabled
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
              : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
          }`}
        >
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          AI Comm: {aiCommEnabled ? 'ON' : 'OFF'}
        </button>

        {note && <span className="ml-auto text-[11px] font-medium text-[#475569]">{note}</span>}
      </div>
    </div>
  );
}
