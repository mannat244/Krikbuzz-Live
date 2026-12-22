import { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert } from 'lucide-react';
import { api } from '../services/apiClient.js';

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatTab({
  matchId,
  messages = [],
  user,
  onOpenAuth,
  onMessageSent,
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [modError, setModError] = useState(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const listRef = useRef(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setTimeout(() => setCooldownSeconds((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!user) {
      onOpenAuth?.();
      return;
    }
    const text = draft.trim();
    if (!text || sending || cooldownSeconds > 0) return;

    setSending(true);
    setModError(null);

    try {
      const res = await api.postChat(matchId, text);
      onMessageSent?.(res.message);
      setDraft('');
      // Scroll to bottom on own send
      requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
      });
    } catch (err) {
      if (err.status === 429) {
        setCooldownSeconds(err.retryAfter || 10);
        setModError(null);
      } else if (err.status === 422) {
        setModError(err.reason || err.message || 'Message blocked by moderation.');
      } else {
        setModError(err.message || 'Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[460px] flex-col overflow-hidden rounded-lg border border-[#E6E8E3] bg-white lg:h-[520px]">
      {/* Chat header */}
      <div className="flex items-center justify-between border-b border-[#ECEEE9] px-4 py-2.5">
        <h2 className="text-[12px] font-bold uppercase tracking-[0.06em] text-[#0B1A16]">
          Fan Chat
        </h2>
        <span className="text-[11px] text-[#64748B]">Moderated · 5 msgs / 10s</span>
      </div>

      {/* Broadcast chat message list */}
      <div
        ref={listRef}
        className="thin-scroll flex-1 overflow-y-auto divide-y divide-[#F1F3EF] px-4"
        aria-live="polite"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-[13px] font-semibold text-[#475569]">No messages yet</p>
            <p className="mt-0.5 text-[12px] text-[#94A3B8]">
              Start the match banter — keep it respectful.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = user && msg.userId === user.id;
            return (
              <div
                key={msg.id}
                className={`py-2.5 ${isMe ? 'bg-[#ECFDF5]/40 -mx-4 px-4' : ''}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-[12px] font-bold ${isMe ? 'text-[#059669]' : 'text-[#0B1A16]'}`}>
                    {msg.userName}
                    {isMe && <span className="ml-1 text-[10px] font-semibold">(You)</span>}
                  </span>
                  <span className="font-mono text-[10px] text-[#94A3B8] tabular-nums">
                    {formatTime(msg.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] leading-[1.4] text-[#18221F] break-words">
                  {msg.text}
                </p>
              </div>
            );
          })
        )}
      </div>

      {/* Moderation / Rate limit feedback */}
      {(modError || cooldownSeconds > 0) && (
        <div
          role="alert"
          className={`flex items-center gap-2 border-t px-4 py-2 text-[12px] font-medium ${
            cooldownSeconds > 0
              ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
          }`}
        >
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">
            {cooldownSeconds > 0
              ? `Slow down — try again in ${cooldownSeconds}s`
              : modError}
          </span>
        </div>
      )}

      {/* Sticky input bar */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-[#E6E8E3] bg-white/95 p-2.5 backdrop-blur-md"
      >
        {user ? (
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                maxLength={300}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Share your take..."
                aria-label="Chat message"
                className="h-10 w-full rounded-full border border-[#E6E8E3] bg-[#F5F6F3] pl-3.5 pr-12 text-[13px] text-[#18221F] placeholder:text-[#94A3B8]"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[10px] text-[#94A3B8] tabular-nums">
                {draft.length}/300
              </span>
            </div>
            <button
              type="submit"
              disabled={sending || !draft.trim() || cooldownSeconds > 0}
              aria-label="Send message"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0B1A16] text-white transition-colors hover:bg-[#132C25] disabled:bg-[#CBD5E1] disabled:cursor-not-allowed"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="h-10 w-full rounded-full bg-[#0B1A16] text-[13px] font-semibold text-white hover:bg-[#132C25]"
          >
            Sign in to join fan chat
          </button>
        )}
      </form>
    </div>
  );
}
