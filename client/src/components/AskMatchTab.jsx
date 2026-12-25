import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { useVoiceInput } from '../hooks/useVoiceInput.js';
import { api } from '../services/apiClient.js';

const STARTER_CHIPS = [
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'What is the current score and run rate?',
  'What is the weather at the stadium?',
];

export function AskMatchTab({ matchId, onOpenVoice }) {
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const endRef = useRef(null);

  const submitQuestion = useCallback(
    async (rawText) => {
      const trimmed = String(rawText || '').trim();
      if (trimmed.length < 2 || loading) return;

      const entryId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setEntries((prev) => [...prev, { id: entryId, question: trimmed, answer: null, error: null }]);
      setQuestion('');
      setLoading(true);

      try {
        const res = await api.askMatch(matchId, trimmed);
        setEntries((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, answer: res.answer } : e))
        );
        if (readAloud && res.answer) {
          speakText(res.answer);
        }
      } catch (err) {
        setEntries((prev) =>
          prev.map((e) =>
            e.id === entryId ? { ...e, error: err.message || 'Unable to answer right now.' } : e
          )
        );
      } finally {
        setLoading(false);
      }
    },
    // speakText defined below via ref-safe hook
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loading, matchId, readAloud]
  );

  const {
    isSupported,
    isSpeechOutputSupported,
    isListening,
    transcript,
    error: voiceError,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
  } = useVoiceInput({
    onFinalTranscript: (text) => {
      setQuestion(text);
      submitQuestion(text);
    },
  });

  useEffect(() => {
    if (isListening && transcript) {
      setQuestion(transcript);
    }
  }, [isListening, transcript]);

  useEffect(() => {
    if (typeof endRef.current?.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [entries.length]);

  function handleFormSubmit(e) {
    e.preventDefault();
    submitQuestion(question);
  }

  return (
    <div className="flex h-[460px] flex-col overflow-hidden rounded-lg border border-[#E6E8E3] bg-white lg:h-full">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#ECEEE9] px-4 py-2.5">
        <h2 className="text-[12px] font-bold uppercase tracking-[0.06em] text-[#0B1A16]">
          Ask the Match
        </h2>
        <div className="flex items-center gap-1.5">
          {onOpenVoice && (
            <button
              type="button"
              onClick={onOpenVoice}
              className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857] transition-colors hover:bg-[#D1FAE5]"
            >
              <Mic className="h-3 w-3" aria-hidden="true" />
              Live Voice
            </button>
          )}
          {isSpeechOutputSupported && (
            <button
              type="button"
              onClick={() => {
                const next = !readAloud;
                setReadAloud(next);
                if (!next) stopSpeaking();
              }}
              aria-pressed={readAloud}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                readAloud
                  ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]'
                  : 'border-[#E6E8E3] text-[#64748B] hover:bg-[#F5F6F3]'
              }`}
            >
              {readAloud ? (
                <Volume2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <VolumeX className="h-3 w-3" aria-hidden="true" />
              )}
              Read aloud
            </button>
          )}
        </div>
      </div>

      {/* Q&A thread */}
      <div className="thin-scroll flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {entries.length === 0 ? (
          <div className="flex h-full flex-col justify-center py-2">
            <p className="text-[13px] text-[#475569]">
              Ask anything about the live scorecard, batters, bowlers, or recent overs. Answers are strictly grounded in stored match data.
            </p>
          </div>
        ) : (
          <>
            {entries.map((item) => (
              <div key={item.id} className="space-y-2">
                <p className="text-[13px] font-bold text-[#0B1A16]">{item.question}</p>
                <div className="border-l-2 border-[#059669] pl-3">
                  {item.error ? (
                    <p className="text-[13px] text-[#B91C1C]">{item.error}</p>
                  ) : item.answer ? (
                    <>
                      <p className="text-[13px] leading-[1.5] text-[#18221F]">{item.answer}</p>
                      <p className="mt-1 text-[10px] font-medium text-[#64748B]">
                        Grounded in match data
                      </p>
                    </>
                  ) : (
                    <div className="space-y-1.5 py-1">
                      <div className="h-3.5 w-3/4 animate-pulse rounded bg-[#ECEEE9]" />
                      <div className="h-3.5 w-1/2 animate-pulse rounded bg-[#F5F6F3]" />
                    </div>
                  )}
                </div>
              </div>
            ))}
          </>
        )}
        <div ref={endRef} />
      </div>

      {/* Starter chips docked neatly above input */}
      <div className="flex flex-wrap gap-1.5 border-t border-[#F1F3EF] bg-[#F5F6F3]/50 px-3 py-2">
        {(entries.length === 0 ? STARTER_CHIPS : STARTER_CHIPS.slice(0, 2)).map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => submitQuestion(chip)}
            className="rounded-full border border-[#E6E8E3] bg-white px-2.5 py-1 text-[11px] font-medium text-[#475569] transition-colors hover:border-[#059669] hover:bg-[#ECFDF5] hover:text-[#047857]"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Voice error notice */}
      {voiceError && (
        <p className="border-t border-[#FECACA] bg-[#FEF2F2] px-4 py-1.5 text-[11px] text-[#B91C1C]">
          {voiceError}
        </p>
      )}

      {/* Input bar with Voice Mic */}
      <form
        onSubmit={handleFormSubmit}
        className="border-t border-[#E6E8E3] bg-white/95 p-2.5 backdrop-blur-md"
      >
        <div className="flex items-center gap-2">
          <input
            type="text"
            maxLength={400}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={isListening ? 'Listening...' : 'Ask about scores, batters, wickets...'}
            aria-label="Ask a question about the match"
            className="h-10 flex-1 rounded-full border border-[#E6E8E3] bg-[#F5F6F3] px-3.5 text-[13px] text-[#18221F] placeholder:text-[#94A3B8]"
          />

          <button
            type="button"
            disabled={!isSupported}
            onClick={() => (isListening ? stopListening() : startListening())}
            aria-label={
              isSupported
                ? isListening
                  ? 'Stop voice input'
                  : 'Ask by voice'
                : 'Voice input not supported in this browser'
            }
            aria-pressed={isListening}
            title={
              isSupported
                ? isListening
                  ? 'Listening... click to stop'
                  : 'Ask by voice'
                : 'Voice input requires a browser with Web Speech API support'
            }
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors ${
              isListening
                ? 'border-[#DC2626] bg-[#DC2626] text-white animate-pulse'
                : isSupported
                  ? 'border-[#E6E8E3] bg-white text-[#18221F] hover:border-[#059669] hover:text-[#059669]'
                  : 'border-[#E6E8E3] bg-[#F5F6F3] text-[#CBD5E1] cursor-not-allowed'
            }`}
          >
            {isListening ? (
              <MicOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="submit"
            disabled={loading || question.trim().length < 2}
            aria-label="Submit question"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#059669] text-white transition-colors hover:bg-[#047857] disabled:bg-[#CBD5E1] disabled:cursor-not-allowed"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}
