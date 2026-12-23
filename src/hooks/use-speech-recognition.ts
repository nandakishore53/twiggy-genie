"use client";

import * as React from "react";

export type SpeechLang = "en-IN" | "hi-IN";

export type SpeechRecognitionErrorKind =
  | "unsupported"
  | "permission_denied"
  | "no_microphone"
  | "no_speech"
  | "network"
  | "aborted"
  | "error";

interface SpeechRecognitionResultItem {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionResultItem;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const FRIENDLY_ERROR_MESSAGES: Record<SpeechRecognitionErrorKind, string> = {
  unsupported:
    "Voice input isn't supported in this browser. You can keep typing your order below.",
  permission_denied:
    "Microphone access was denied. Enable mic permission in your browser settings or type below.",
  no_microphone:
    "No microphone was detected on this device. You can continue using text chat.",
  no_speech: "I didn't hear anything. Tap the microphone to try again.",
  network:
    "Voice recognition couldn't reach your browser's speech service. Please try again or type below.",
  aborted: "Listening cancelled.",
  error: "Voice input hit an issue. Please try again or type your message.",
};

function mapBrowserError(code: string): SpeechRecognitionErrorKind {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "permission_denied";
  }
  if (code === "audio-capture") return "no_microphone";
  if (code === "no-speech") return "no_speech";
  if (code === "network") return "network";
  if (code === "aborted") return "aborted";
  return "error";
}

export interface UseSpeechRecognitionOptions {
  language: SpeechLang;
  onFinalTranscript: (transcript: string) => void;
  onBeforeStart?: () => void;
}

/**
 * Browser-native speech recognition hook (zero paid APIs, zero audio storage).
 * Never auto-requests mic permission on mount, never auto-submits transcripts,
 * and deduplicates repeated final recognition results.
 */
export function useSpeechRecognition(options: UseSpeechRecognitionOptions) {
  const { language, onFinalTranscript, onBeforeStart } = options;

  const supported = React.useSyncExternalStore(
    () => () => {},
    () => Boolean(getSpeechRecognitionCtor()),
    () => false,
  );
  const [listening, setListening] = React.useState(false);
  const [interimTranscript, setInterimTranscript] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [errorKind, setErrorKind] =
    React.useState<SpeechRecognitionErrorKind | null>(null);

  const recognitionRef = React.useRef<BrowserSpeechRecognitionLike | null>(null);
  const activeSessionIdRef = React.useRef(0);
  const seenFinalsRef = React.useRef<Set<string>>(new Set());
  const cancelledRef = React.useRef(false);
  const onFinalRef = React.useRef(onFinalTranscript);
  const onBeforeStartRef = React.useRef(onBeforeStart);

  React.useEffect(() => {
    onFinalRef.current = onFinalTranscript;
    onBeforeStartRef.current = onBeforeStart;
  }, [onFinalTranscript, onBeforeStart]);

  React.useEffect(() => {
    return () => {
      cancelledRef.current = true;
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore teardown errors
      }
      recognitionRef.current = null;
    };
  }, []);

  const stop = React.useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      // ignore if already stopped
    }
  }, []);

  const cancel = React.useCallback(() => {
    cancelledRef.current = true;
    setInterimTranscript("");
    setListening(false);
    setError(null);
    setErrorKind(null);
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const clearError = React.useCallback(() => {
    setError(null);
    setErrorKind(null);
  }, []);

  const start = React.useCallback(() => {
    // Guard against overlapping sessions / rapid repeated clicks.
    if (listening || recognitionRef.current) return;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorKind("unsupported");
      setError(FRIENDLY_ERROR_MESSAGES.unsupported);
      return;
    }

    onBeforeStartRef.current?.();
    cancelledRef.current = false;
    seenFinalsRef.current.clear();
    setError(null);
    setErrorKind(null);
    setInterimTranscript("");

    const sessionId = activeSessionIdRef.current + 1;
    activeSessionIdRef.current = sessionId;

    let rec: BrowserSpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      setErrorKind("error");
      setError(FRIENDLY_ERROR_MESSAGES.error);
      return;
    }

    rec.lang = language;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (activeSessionIdRef.current !== sessionId) return;
      setListening(true);
    };

    rec.onresult = (event) => {
      if (activeSessionIdRef.current !== sessionId || cancelledRef.current) {
        return;
      }
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res?.[0]?.transcript?.trim() ?? "";
        if (!text) continue;
        if (res.isFinal) {
          const dedupeKey = `${i}:${text.toLowerCase()}`;
          if (!seenFinalsRef.current.has(dedupeKey)) {
            seenFinalsRef.current.add(dedupeKey);
            onFinalRef.current(text);
          }
        } else {
          interim += (interim ? " " : "") + text;
        }
      }
      setInterimTranscript(interim);
    };

    rec.onerror = (event) => {
      if (activeSessionIdRef.current !== sessionId) return;
      const kind = mapBrowserError(event.error);
      setListening(false);
      setInterimTranscript("");
      if (kind !== "aborted") {
        setErrorKind(kind);
        setError(FRIENDLY_ERROR_MESSAGES[kind]);
      }
      recognitionRef.current = null;
    };

    rec.onend = () => {
      if (activeSessionIdRef.current !== sessionId) return;
      setListening(false);
      setInterimTranscript("");
      recognitionRef.current = null;
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setErrorKind("error");
      setError(FRIENDLY_ERROR_MESSAGES.error);
    }
  }, [language, listening]);

  return {
    supported,
    listening,
    interimTranscript,
    error,
    errorKind,
    start,
    stop,
    cancel,
    clearError,
  };
}
