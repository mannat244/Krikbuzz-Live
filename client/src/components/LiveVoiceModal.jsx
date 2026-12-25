import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import { api } from '../services/apiClient.js';
import { cancelSpeech, speakUtterance } from '../utils/speech.js';

const BAR_COUNT = 12;
const FILLER_REGEX = /^(um+|uh+|ah+|er+|hmm+|hm+|oh+|eh+)[.!?\s]*$/i;

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function normalizeQuestion(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isFillerOrTooShort(text) {
  const cleaned = String(text || '').trim();
  if (cleaned.length < 3) return true;
  return FILLER_REGEX.test(cleaned);
}

const STATE_LABELS = {
  idle: 'Tap to ask',
  listening: 'Listening...',
  thinking: 'Checking match data...',
  speaking: 'Speaking',
};

export function LiveVoiceModal({ isOpen, onClose, matchId, scoreboard }) {
  const [studioState, setStudioState] = useState('idle'); // idle | listening | thinking | speaking
  const [handsFree, setHandsFree] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [answer, setAnswer] = useState('');
  const [cacheHit, setCacheHit] = useState(false);
  const [error, setError] = useState('');
  const [levels, setLevels] = useState(() => Array(BAR_COUNT).fill(0.18));

  const recognitionRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const rafRef = useRef(null);
  const cacheRef = useRef(new Map());
  const handsFreeRef = useRef(handsFree);
  const lastSeqRef = useRef(scoreboard?.lastSeq ?? 0);
  const onCloseRef = useRef(onClose);
  const studioStateRef = useRef(studioState);
  const isOpenRef = useRef(isOpen);

  handsFreeRef.current = handsFree;
  lastSeqRef.current = scoreboard?.lastSeq ?? 0;
  onCloseRef.current = onClose;
  studioStateRef.current = studioState;
  isOpenRef.current = isOpen;

  const isSupported = Boolean(getSpeechRecognitionCtor());

  const stopVisualizer = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // Ignore.
      }
      audioCtxRef.current = null;
    }
    setLevels(Array(BAR_COUNT).fill(0.18));
  }, []);

  const stopRecognition = useCallback(() => {
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onend = null;
      rec.onerror = null;
      try {
        rec.stop();
      } catch {
        // Ignore.
      }
    }
    stopVisualizer();
  }, [stopVisualizer]);

  const stopAllAudio = useCallback(() => {
    stopRecognition();
    cancelSpeech();
  }, [stopRecognition]);

  const startVisualizer = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof window === 'undefined' ||
      !(window.AudioContext || window.webkitAudioContext)
    ) {
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isOpenRef.current || studioStateRef.current !== 'listening') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!streamRef.current) return;
        analyser.getByteFrequencyData(bins);
        const next = Array.from({ length: BAR_COUNT }, (_, i) => {
          const val = bins[(i * 2) % bins.length] || 0;
          return Math.max(0.18, Math.min(1, val / 220));
        });
        setLevels(next);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Fallback to CSS animation if mic analyser permission is unavailable.
    }
  }, []);

  const askAndSpeakRef = useRef(null);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input requires a browser with Web Speech API support.');
      return;
    }

    // Barge-in safety: cancel any active TTS immediately before opening mic.
    cancelSpeech();
    stopRecognition();
    setError('');
    setCacheHit(false);
    setTranscript('');

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let finalCaptured = '';

    rec.onstart = () => {
      setStudioState('listening');
      void startVisualizer();
    };

    rec.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res[0]?.transcript || '';
        if (res.isFinal) finalText += piece;
        else interim += piece;
      }

      const display = (finalText || interim).trim();
      if (display) setTranscript(display);

      if (finalText.trim()) {
        finalCaptured = finalText.trim();
        stopRecognition();
        askAndSpeakRef.current?.(finalCaptured);
      }
    };

    rec.onerror = (event) => {
      stopVisualizer();
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(`Microphone error: ${event.error}`);
      }
      if (!finalCaptured) setStudioState('idle');
    };

    rec.onend = () => {
      stopVisualizer();
      recognitionRef.current = null;
      if (!finalCaptured && studioStateRef.current === 'listening') {
        setStudioState('idle');
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setError('Could not start microphone.');
      setStudioState('idle');
    }
  }, [startVisualizer, stopRecognition, stopVisualizer]);

  const askAndSpeak = useCallback(
    async (spokenText) => {
      // Strictly stop recognition before processing/speaking to prevent echo loops.
      stopRecognition();

      if (isFillerOrTooShort(spokenText)) {
        setStudioState('idle');
        setError('Heard filler or very short audio — try asking a full match question.');
        return;
      }

      const normalized = normalizeQuestion(spokenText);
      const cacheKey = `${normalized}::${lastSeqRef.current}`;

      let answerText = '';
      if (cacheRef.current.has(cacheKey)) {
        answerText = cacheRef.current.get(cacheKey);
        setCacheHit(true);
      } else {
        setStudioState('thinking');
        setAnswer('');
        setCacheHit(false);
        try {
          const res = await api.askMatch(matchId, spokenText.trim());
          answerText = String(res?.answer || '').trim();
          if (answerText) {
            cacheRef.current.set(cacheKey, answerText);
            if (cacheRef.current.size > 40) {
              const firstKey = cacheRef.current.keys().next().value;
              cacheRef.current.delete(firstKey);
            }
          }
        } catch (err) {
          setError(err.message || 'Unable to reach match assistant.');
          setStudioState('idle');
          return;
        }
      }

      if (!isOpenRef.current) return;
      setAnswer(answerText);

      // Never start speech recognition while speechSynthesis is speaking.
      setStudioState('speaking');
      const spoke = speakUtterance(answerText, {
        lang: 'en-IN',
        onEnd: () => {
          if (!isOpenRef.current) return;
          setStudioState('idle');
          if (handsFreeRef.current && !(window.speechSynthesis?.speaking)) {
            startListening();
          }
        },
        onError: () => {
          if (isOpenRef.current) setStudioState('idle');
        },
      });

      if (!spoke) {
        setStudioState('idle');
      }
    },
    [matchId, startListening, stopRecognition]
  );

  askAndSpeakRef.current = askAndSpeak;

  const handlePrimaryAction = useCallback(() => {
    if (studioStateRef.current === 'listening') {
      stopRecognition();
      setStudioState('idle');
      return;
    }
    // Barge-in when speaking or start listening when idle.
    if (studioStateRef.current === 'speaking') {
      cancelSpeech();
    }
    startListening();
  }, [startListening, stopRecognition]);

  useEffect(() => {
    if (!isOpen) {
      stopAllAudio();
      setStudioState('idle');
      return;
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        stopAllAudio();
        onCloseRef.current?.();
      } else if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        handlePrimaryAction();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopAllAudio();
    };
  }, [handlePrimaryAction, isOpen, stopAllAudio]);

  if (!isOpen) return null;

  const scorePill = `${scoreboard?.battingTeam || 'IND'} ${scoreboard?.runs ?? 0}/${scoreboard?.wickets ?? 0} · ${scoreboard?.overs || '0.0'} ov`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live Voice Studio"
      className="fixed inset-0 z-50 flex flex-col justify-between bg-[#0B1A16] text-white"
      style={{ background: 'linear-gradient(180deg, #0E231D 0%, #07120E 100%)' }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-3 py-1 font-mono text-[12px] font-bold tabular-nums">
            {scorePill}
          </span>
          {cacheHit && (
            <span className="rounded-full border border-[#10B981]/30 bg-[#10B981]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#34D399]">
              Cached · 0 tokens
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            stopAllAudio();
            onClose?.();
          }}
          aria-label="Close Live Voice Studio"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-[#CBD5E1] transition-colors hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Center Stage: Equalizer + State + Captions */}
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center px-6 text-center">
        {/* 12-bar vertical broadcast equalizer */}
        <div
          className="flex h-20 items-center justify-center gap-1.5"
          aria-hidden="true"
        >
          {levels.map((level, idx) => {
            const isActive = studioState === 'listening' || studioState === 'speaking';
            const cssHeight = isActive
              ? `${Math.round((studioState === 'speaking' ? 0.35 + ((idx * 37) % 65) / 100 : level) * 100)}%`
              : '20%';
            return (
              <span
                key={idx}
                className={`w-1.5 rounded-full transition-all duration-100 ${
                  studioState === 'listening'
                    ? 'bg-[#10B981]'
                    : studioState === 'speaking'
                      ? 'bg-[#34D399] animate-pulse'
                      : studioState === 'thinking'
                        ? 'bg-[#D97706] animate-pulse'
                        : 'bg-white/25'
                }`}
                style={{
                  height: cssHeight,
                  animationDelay: `${idx * 65}ms`,
                }}
              />
            );
          })}
        </div>

        <p
          role="status"
          aria-live="polite"
          className="mt-4 text-[12px] font-bold uppercase tracking-[0.14em] text-[#9AB0A8]"
        >
          {STATE_LABELS[studioState]}
        </p>

        {/* Live transcript */}
        <p className="mt-4 min-h-[28px] text-[16px] font-semibold leading-snug text-white">
          {transcript || (isSupported ? 'Ask about the score, top scorer, or recent overs.' : 'Voice input is not supported in this browser.')}
        </p>

        {/* Grounded Answer Caption */}
        {answer && (
          <div className="mt-4 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-left">
            <p className="text-[14px] leading-[1.5] text-[#E5EFEA]">{answer}</p>
            <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#34D399]">
              Grounded in match data
            </p>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-lg bg-[#DC2626]/20 px-3 py-1.5 text-[12px] text-[#FECACA]">
            {error}
          </p>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="border-t border-white/10 px-6 py-5">
        <div className="mx-auto flex max-w-lg flex-col items-center gap-3">
          <button
            type="button"
            disabled={!isSupported || studioState === 'thinking'}
            onClick={handlePrimaryAction}
            className={`inline-flex h-14 items-center gap-2.5 rounded-full px-7 text-[14px] font-bold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 ${
              studioState === 'listening'
                ? 'bg-[#DC2626] text-white'
                : 'bg-[#10B981] text-[#07120E] hover:bg-[#34D399]'
            }`}
          >
            {studioState === 'listening' ? (
              <>
                <MicOff className="h-4 w-4" aria-hidden="true" />
                Stop Listening
              </>
            ) : studioState === 'speaking' ? (
              <>
                <Mic className="h-4 w-4" aria-hidden="true" />
                Talk Now
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" aria-hidden="true" />
                Tap to Speak
              </>
            )}
          </button>

          <div className="flex items-center gap-4 text-[11px] text-[#9AB0A8]">
            <label className="inline-flex cursor-pointer items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={handsFree}
                onChange={(e) => setHandsFree(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#10B981]"
              />
              Hands-Free Loop
            </label>
            <span className="text-white/20">·</span>
            <span>Space to talk · Esc to close</span>
          </div>
        </div>
      </div>
    </div>
  );
}
