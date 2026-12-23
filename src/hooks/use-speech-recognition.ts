"use client";

import * as React from "react";

export type SpeechLang = "en-IN" | "hi-IN";

export type SpeechRecognitionStatus =
  | "idle"
  | "starting"
  | "listening"
  | "finalizing"
  | "error";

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

const FINALIZE_SAFETY_TIMEOUT_MS = 2500;

export function isSpeechRecognitionBusy(
  status: SpeechRecognitionStatus,
): boolean {
  return (
    status === "starting" || status === "listening" || status === "finalizing"
  );
}

export interface UseSpeechRecognitionOptions {
  language: SpeechLang;
  /**
   * Scopes an active recognition session to the current conversation draft.
   * If the user switches conversations while listening/finalizing, the session
   * is invalidated immediately so late callbacks never mutate the new draft.
   */
  sessionKey: string;
  onFinalTranscript: (transcript: string, sessionKey: string) => void;
  onBeforeStart?: () => void;
}

/**
 * Browser-native speech recognition hook (zero paid APIs, zero audio storage).
 *
 * Safety guarantees:
 * - Explicit lifecycle states: idle | starting | listening | finalizing | error.
 * - Never auto-requests mic permission on mount and never auto-submits.
 * - `stop()` enters `finalizing` so delayed final results (e.g. an allergy
 *   spoken at the end of a sentence) are appended before restoring submit.
 * - `cancel()` immediately invalidates the active session ID so late
 *   recognition callbacks cannot mutate any draft.
 * - Scoped by `sessionKey` so conversation switches never leak transcripts.
 */
export function useSpeechRecognition(options: UseSpeechRecognitionOptions) {
  const { language, sessionKey, onFinalTranscript, onBeforeStart } = options;

  const supported = React.useSyncExternalStore(
    () => () => {},
    () => Boolean(getSpeechRecognitionCtor()),
    () => false,
  );
  const [status, setStatus] = React.useState<SpeechRecognitionStatus>("idle");
  const [interimTranscript, setInterimTranscript] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [errorKind, setErrorKind] =
    React.useState<SpeechRecognitionErrorKind | null>(null);

  const statusRef = React.useRef<SpeechRecognitionStatus>("idle");
  const recognitionRef = React.useRef<BrowserSpeechRecognitionLike | null>(null);
  const activeSessionIdRef = React.useRef(0);
  const activeSessionKeyRef = React.useRef<string | null>(null);
  const currentSessionKeyRef = React.useRef(sessionKey);
  const finalizeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const seenFinalsRef = React.useRef<Set<string>>(new Set());
  const sessionHadErrorRef = React.useRef(false);
  const onFinalRef = React.useRef(onFinalTranscript);
  const onBeforeStartRef = React.useRef(onBeforeStart);

  const setStatusSynced = React.useCallback((next: SpeechRecognitionStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearFinalizeTimer = React.useCallback(() => {
    if (finalizeTimerRef.current !== null) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    onFinalRef.current = onFinalTranscript;
    onBeforeStartRef.current = onBeforeStart;
  }, [onFinalTranscript, onBeforeStart]);

  const cancel = React.useCallback(() => {
    // Bump session ID immediately so any late callback from the cancelled
    // recognition instance is strictly ignored.
    activeSessionIdRef.current += 1;
    activeSessionKeyRef.current = null;
    sessionHadErrorRef.current = false;
    clearFinalizeTimer();
    setInterimTranscript("");
    setError(null);
    setErrorKind(null);
    setStatusSynced("idle");
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch {
        // ignore abort errors
      }
    }
  }, [clearFinalizeTimer, setStatusSynced]);

  // Immediately invalidate any in-flight voice session if the conversation changes.
  React.useEffect(() => {
    const previous = currentSessionKeyRef.current;
    currentSessionKeyRef.current = sessionKey;
    if (
      previous !== sessionKey &&
      (isSpeechRecognitionBusy(statusRef.current) ||
        recognitionRef.current !== null)
    ) {
      cancel();
    }
  }, [sessionKey, cancel]);

  React.useEffect(() => {
    return () => {
      activeSessionIdRef.current += 1;
      activeSessionKeyRef.current = null;
      clearFinalizeTimer();
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try {
          rec.onstart = null;
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.abort();
        } catch {
          // ignore teardown errors
        }
      }
    };
  }, [clearFinalizeTimer]);

  const stop = React.useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) {
      if (isSpeechRecognitionBusy(statusRef.current)) {
        clearFinalizeTimer();
        setInterimTranscript("");
        setStatusSynced("idle");
      }
      return;
    }
    if (statusRef.current === "finalizing") return;

    const stoppingSessionId = activeSessionIdRef.current;
    setStatusSynced("finalizing");
    clearFinalizeTimer();

    // Safety net: if a browser never fires `onend` after `stop()`, release the
    // composer back to `idle` after a short grace window without dropping text.
    finalizeTimerRef.current = setTimeout(() => {
      if (activeSessionIdRef.current !== stoppingSessionId) return;
      recognitionRef.current = null;
      activeSessionKeyRef.current = null;
      finalizeTimerRef.current = null;
      setInterimTranscript("");
      if (!sessionHadErrorRef.current) {
        setStatusSynced("idle");
      }
    }, FINALIZE_SAFETY_TIMEOUT_MS);

    try {
      rec.stop();
    } catch {
      clearFinalizeTimer();
      recognitionRef.current = null;
      activeSessionKeyRef.current = null;
      setInterimTranscript("");
      setStatusSynced("idle");
    }
  }, [clearFinalizeTimer, setStatusSynced]);

  const clearError = React.useCallback(() => {
    setError(null);
    setErrorKind(null);
    if (statusRef.current === "error") {
      setStatusSynced("idle");
    }
  }, [setStatusSynced]);

  const start = React.useCallback(() => {
    // Synchronous guard against rapid repeated clicks / overlapping sessions.
    if (
      isSpeechRecognitionBusy(statusRef.current) ||
      recognitionRef.current !== null
    ) {
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorKind("unsupported");
      setError(FRIENDLY_ERROR_MESSAGES.unsupported);
      setStatusSynced("error");
      return;
    }

    onBeforeStartRef.current?.();
    clearFinalizeTimer();
    sessionHadErrorRef.current = false;
    seenFinalsRef.current.clear();
    setError(null);
    setErrorKind(null);
    setInterimTranscript("");

    const sessionId = activeSessionIdRef.current + 1;
    activeSessionIdRef.current = sessionId;
    const capturedKey = currentSessionKeyRef.current;
    activeSessionKeyRef.current = capturedKey;
    setStatusSynced("starting");

    let rec: BrowserSpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      activeSessionKeyRef.current = null;
      setErrorKind("error");
      setError(FRIENDLY_ERROR_MESSAGES.error);
      setStatusSynced("error");
      return;
    }

    rec.lang = language;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (activeSessionIdRef.current !== sessionId) return;
      if (activeSessionKeyRef.current !== currentSessionKeyRef.current) return;
      // Do not regress from `finalizing` back to `listening` if Stop was fast.
      if (statusRef.current === "starting") {
        setStatusSynced("listening");
      }
    };

    rec.onresult = (event) => {
      if (activeSessionIdRef.current !== sessionId) return;
      if (
        !activeSessionKeyRef.current ||
        activeSessionKeyRef.current !== currentSessionKeyRef.current
      ) {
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
            onFinalRef.current(text, activeSessionKeyRef.current);
          }
        } else {
          interim += (interim ? " " : "") + text;
        }
      }
      setInterimTranscript(interim);
    };

    rec.onerror = (event) => {
      if (activeSessionIdRef.current !== sessionId) return;
      clearFinalizeTimer();
      const kind = mapBrowserError(event.error);
      recognitionRef.current = null;
      activeSessionKeyRef.current = null;
      setInterimTranscript("");
      if (kind !== "aborted") {
        sessionHadErrorRef.current = true;
        setErrorKind(kind);
        setError(FRIENDLY_ERROR_MESSAGES[kind]);
        setStatusSynced("error");
      } else {
        setStatusSynced("idle");
      }
    };

    rec.onend = () => {
      if (activeSessionIdRef.current !== sessionId) return;
      clearFinalizeTimer();
      recognitionRef.current = null;
      activeSessionKeyRef.current = null;
      setInterimTranscript("");
      if (!sessionHadErrorRef.current) {
        setStatusSynced("idle");
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      clearFinalizeTimer();
      recognitionRef.current = null;
      activeSessionKeyRef.current = null;
      sessionHadErrorRef.current = true;
      setErrorKind("error");
      setError(FRIENDLY_ERROR_MESSAGES.error);
      setStatusSynced("error");
    }
  }, [clearFinalizeTimer, language, setStatusSynced]);

  const busy = isSpeechRecognitionBusy(status);

  return {
    supported,
    status,
    busy,
    listening: status === "listening" || status === "starting",
    finalizing: status === "finalizing",
    interimTranscript,
    error,
    errorKind,
    start,
    stop,
    cancel,
    clearError,
  };
}
