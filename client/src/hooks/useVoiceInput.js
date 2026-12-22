import { useCallback, useEffect, useRef, useState } from 'react';

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/**
 * Bonus: Native Web Speech API hook for Voice "Ask the Match" and optional read-aloud.
 */
export function useVoiceInput({ onFinalTranscript, lang = 'en-IN' } = {}) {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const recognitionRef = useRef(null);
  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;

  const isSupported = Boolean(getSpeechRecognitionCtor());
  const isSpeechOutputSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore.
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }

    stopListening();
    setError('');
    setTranscript('');

    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    recognition.onstart = () => {
      setIsListening(true);
    };

    recognition.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const piece = result[0]?.transcript || '';
        if (result.isFinal) {
          finalText += piece;
        } else {
          interim += piece;
        }
      }
      const combined = (finalText || interim).trim();
      setTranscript(combined);

      if (finalText.trim()) {
        onFinalRef.current?.(finalText.trim());
      }
    };

    recognition.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setError(`Microphone error: ${event.error}`);
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setError('Could not start microphone.');
      setIsListening(false);
    }
  }, [lang, stopListening]);

  const speakText = useCallback((text) => {
    if (!isSpeechOutputSupported || !text) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang;
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors.
    }
  }, [isSpeechOutputSupported, lang]);

  const stopSpeaking = useCallback(() => {
    if (!isSpeechOutputSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore.
    }
  }, [isSpeechOutputSupported]);

  useEffect(() => () => stopListening(), [stopListening]);

  return {
    isSupported,
    isSpeechOutputSupported,
    isListening,
    transcript,
    error,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
  };
}
