import { useCallback, useEffect, useRef, useState } from 'react';
import type { LanguageCode } from '../lib/validation';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

const SPEECH_LOCALE_MAP: Record<LanguageCode, string> = {
  auto: '',
  en: 'en-IN',
  hi: 'hi-IN',
  bn: 'bn-IN',
  ur: 'ur-PK',
  mr: 'mr-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  gu: 'gu-IN',
  pa: 'pa-IN',
};

function getSpeechConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

interface UseVoiceInputOptions {
  language: LanguageCode;
  onTranscript: (text: string) => void;
  getBaseText: () => string;
}

export function useVoiceInput({
  language,
  onTranscript,
  getBaseText,
}: UseVoiceInputOptions) {
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const baseTextRef = useRef('');
  const finalBufferRef = useRef('');

  const isSupported = Boolean(getSpeechConstructor());

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // ignore if already stopped
      }
    }
    setIsListening(false);
  }, []);

  const clearVoiceError = useCallback(() => {
    setVoiceError(null);
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechConstructor();
    if (!Ctor) {
      setVoiceError('Voice input is not supported in this browser or WebView.');
      return;
    }

    // Stop any previous session before starting a fresh one.
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    setVoiceError(null);
    baseTextRef.current = getBaseText().trimEnd();
    finalBufferRef.current = '';

    const recognition = new Ctor();
    const mappedLocale = SPEECH_LOCALE_MAP[language];
    recognition.lang =
      mappedLocale ||
      (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-IN');
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const piece = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalBufferRef.current = `${finalBufferRef.current} ${piece}`.trim();
        } else {
          interim = `${interim} ${piece}`.trim();
        }
      }
      const spoken = [finalBufferRef.current, interim].filter(Boolean).join(' ').trim();
      const combined = [baseTextRef.current, spoken].filter(Boolean).join(' ');
      onTranscript(combined);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      const code = event.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError(
          'Microphone permission denied. Please allow microphone access to use voice input.'
        );
      } else if (code === 'audio-capture') {
        setVoiceError('No microphone was found on this device.');
      } else if (code === 'no-speech') {
        setVoiceError('No speech detected. Please tap the microphone and try again.');
      } else if (code === 'network') {
        setVoiceError('Voice recognition needs an internet connection. Please try again.');
      } else if (code !== 'aborted') {
        setVoiceError('Could not recognize speech. Please try again.');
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
      setIsListening(true);
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError('Could not start voice recording. Please try again.');
    }
  }, [language, getBaseText, onTranscript]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  return {
    isSupported,
    isListening,
    voiceError,
    startListening,
    stopListening,
    clearVoiceError,
  };
}
