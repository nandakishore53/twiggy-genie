"use client";

import * as React from "react";
import type { SpeechLang } from "@/hooks/use-speech-recognition";
import type { SendMessageResult } from "@/hooks/use-genie-chat";
import { buildSpokenSummary } from "@/lib/voice/spoken-summary";
import {
  VOICE_FINALIZE_WINDOW_MS,
  VOICE_INACTIVITY_TIMEOUT_MS,
  VOICE_MAX_CONSECUTIVE_NO_SPEECH,
  appendFinalSegment,
  buildUtteranceFingerprint,
  createUtteranceSegmentState,
  getVoiceErrorMessage,
  getVoiceStateLabel,
  getVoiceWelcomePrompt,
  isVoiceSessionActive,
  mapVoiceRecognitionError,
  type UtteranceSegmentState,
  type VoiceSessionErrorCode,
  type VoiceSessionState,
} from "@/lib/voice/voice-session-logic";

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

function makeVoiceClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `voice-${crypto.randomUUID()}`;
  }
  return `voice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface UseVoiceConversationOptions {
  language: SpeechLang;
  /** Active conversation key — switching conversations stops the voice session cleanly. */
  conversationKey: string;
  /** Reuses existing SpeechSynthesis hook without altering text-mode `autoRead`. */
  tts: {
    supported: boolean;
    speak: (
      id: string,
      text: string,
      options?: { onDone?: (reason: "ended" | "error") => void },
    ) => void;
    stop: () => void;
    hasPreferredVoice: boolean;
    usingFallbackVoice: boolean;
  };
  /** Submits a completed utterance through the existing authenticated SSE chat pipeline. */
  onSubmitUtterance: (
    transcript: string,
    clientMessageId: string,
  ) => Promise<SendMessageResult>;
  /** Cancels any manual composer dictation before Voice Mode takes ownership of the mic. */
  onBeforeStart?: () => void;
  /** Optional hook when user cancels an in-flight chat generation. */
  onAbortProcessing?: () => void;
}

/**
 * Hands-free, turn-based conversational Voice Mode controller.
 *
 * Explicit state machine:
 *   INACTIVE -> STARTING -> SPEAKING (welcome) -> LISTENING -> FINALIZING
 *            -> PROCESSING -> SPEAKING (reply) -> LISTENING ...
 *   plus PAUSED, ERROR, ENDING.
 *
 * Safety & privacy guarantees:
 * - Never auto-starts on mount, reload, or login.
 * - Generation counter invalidates all stale async recognition/TTS/timer callbacks.
 * - Pauses microphone BEFORE speech synthesis starts; restarts ONLY after playback ends.
 * - Never submits interim transcripts; aggregates final segments with a completion
 *   grace window so trailing restrictions (e.g. "...and I'm allergic to peanuts") stay intact.
 * - Sends `inputMode: "voice_hands_free"` via `onSubmitUtterance` so server-side consent
 *   rejects bare ambiguous affirmations ("yes", "ok", "haan") during checkout.
 * - Never stores raw audio and never modifies text-mode `autoRead`.
 */
export function useVoiceConversation(options: UseVoiceConversationOptions) {
  const {
    language,
    conversationKey,
    tts,
    onSubmitUtterance,
    onBeforeStart,
    onAbortProcessing,
  } = options;

  const supported = React.useSyncExternalStore(
    () => () => {},
    () => Boolean(getSpeechRecognitionCtor()),
    () => false,
  );

  const [state, setState] = React.useState<VoiceSessionState>("INACTIVE");
  const [interimTranscript, setInterimTranscript] = React.useState("");
  const [pendingTranscript, setPendingTranscript] = React.useState("");
  const [lastUserCaption, setLastUserCaption] = React.useState("");
  const [lastAssistantCaption, setLastAssistantCaption] = React.useState("");
  const [notice, setNotice] = React.useState<string | null>(null);
  const [errorCode, setErrorCode] =
    React.useState<VoiceSessionErrorCode | null>(null);
  const [finalizeDeadlineMs, setFinalizeDeadlineMs] = React.useState<number | null>(
    null,
  );
  const [muted, setMuted] = React.useState(false);

  const stateRef = React.useRef<VoiceSessionState>("INACTIVE");
  const mutedRef = React.useRef(false);
  const langRef = React.useRef<SpeechLang>(language);
  const convKeyRef = React.useRef(conversationKey);
  const sessionGenRef = React.useRef(0);
  const listenCycleRef = React.useRef(0);
  const recognitionRef = React.useRef<BrowserSpeechRecognitionLike | null>(null);
  const segmentsRef = React.useRef<UtteranceSegmentState>(
    createUtteranceSegmentState(),
  );
  const finalizeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const inactivityTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const submittingRef = React.useRef(false);
  const lastSubmittedFingerprintRef = React.useRef<string | null>(null);
  const consecutiveNoSpeechRef = React.useRef(0);
  const processingStartRef = React.useRef<boolean>(false);

  const ttsRef = React.useRef(tts);
  const onSubmitRef = React.useRef(onSubmitUtterance);
  const onBeforeStartRef = React.useRef(onBeforeStart);
  const onAbortProcessingRef = React.useRef(onAbortProcessing);

  React.useEffect(() => {
    langRef.current = language;
    ttsRef.current = tts;
    onSubmitRef.current = onSubmitUtterance;
    onBeforeStartRef.current = onBeforeStart;
    onAbortProcessingRef.current = onAbortProcessing;
  }, [language, tts, onSubmitUtterance, onBeforeStart, onAbortProcessing]);

  const setStateSynced = React.useCallback((next: VoiceSessionState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const clearTimers = React.useCallback(() => {
    if (finalizeTimerRef.current !== null) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
    if (inactivityTimerRef.current !== null) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
    setFinalizeDeadlineMs(null);
  }, []);

  const destroyRecognition = React.useCallback(() => {
    listenCycleRef.current += 1;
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
  }, []);

  const resetDraftBuffers = React.useCallback(() => {
    segmentsRef.current = createUtteranceSegmentState();
    setInterimTranscript("");
    setPendingTranscript("");
  }, []);

  const beginListeningRef = React.useRef<(() => void) | null>(null);
  const submitUtteranceRef = React.useRef<((text: string) => void) | null>(null);

  const pauseSession = React.useCallback(
    (message?: string) => {
      if (!isVoiceSessionActive(stateRef.current)) return;
      sessionGenRef.current += 1;
      clearTimers();
      destroyRecognition();
      ttsRef.current.stop();
      mutedRef.current = true;
      setMuted(true);
      resetDraftBuffers();
      setErrorCode(null);
      setNotice(message ?? null);
      setStateSynced("PAUSED");
    },
    [clearTimers, destroyRecognition, resetDraftBuffers, setStateSynced],
  );

  const endSession = React.useCallback(() => {
    if (stateRef.current === "INACTIVE") return;
    const wasProcessing = stateRef.current === "PROCESSING";
    sessionGenRef.current += 1;
    clearTimers();
    destroyRecognition();
    ttsRef.current.stop();
    if (wasProcessing) {
      onAbortProcessingRef.current?.();
    }
    submittingRef.current = false;
    mutedRef.current = false;
    setMuted(false);
    consecutiveNoSpeechRef.current = 0;
    lastSubmittedFingerprintRef.current = null;
    resetDraftBuffers();
    setErrorCode(null);
    setNotice(null);
    setStateSynced("ENDING");
    // Transition cleanly to INACTIVE on next microtask (or immediately for tests).
    setStateSynced("INACTIVE");
  }, [clearTimers, destroyRecognition, resetDraftBuffers, setStateSynced]);

  const scheduleInactivityTimeout = React.useCallback(
    (sessionGen: number) => {
      if (inactivityTimerRef.current !== null) {
        clearTimeout(inactivityTimerRef.current);
      }
      inactivityTimerRef.current = setTimeout(() => {
        if (sessionGenRef.current !== sessionGen) return;
        if (
          stateRef.current === "LISTENING" ||
          stateRef.current === "STARTING"
        ) {
          pauseSession(getVoiceErrorMessage("no_speech", langRef.current));
        }
      }, VOICE_INACTIVITY_TIMEOUT_MS);
    },
    [pauseSession],
  );

  const scheduleAutoSubmit = React.useCallback(
    (sessionGen: number, combinedText: string) => {
      if (finalizeTimerRef.current !== null) {
        clearTimeout(finalizeTimerRef.current);
      }
      if (inactivityTimerRef.current !== null) {
        clearTimeout(inactivityTimerRef.current);
        inactivityTimerRef.current = null;
      }
      setPendingTranscript(combinedText);
      setStateSynced("FINALIZING");
      setFinalizeDeadlineMs(Date.now() + VOICE_FINALIZE_WINDOW_MS);

      finalizeTimerRef.current = setTimeout(() => {
        finalizeTimerRef.current = null;
        setFinalizeDeadlineMs(null);
        if (sessionGenRef.current !== sessionGen) return;
        if (mutedRef.current) return;
        const finalText = segmentsRef.current.segments.join(" ").trim();
        if (!finalText) {
          resetDraftBuffers();
          beginListeningRef.current?.();
          return;
        }
        submitUtteranceRef.current?.(finalText);
      }, VOICE_FINALIZE_WINDOW_MS);
    },
    [resetDraftBuffers, setStateSynced],
  );

  const speakThenResume = React.useCallback(
    (sessionGen: number, speechId: string, spokenText: string) => {
      if (sessionGenRef.current !== sessionGen) return;
      // Ensure microphone is strictly stopped BEFORE speech synthesis begins.
      clearTimers();
      destroyRecognition();
      resetDraftBuffers();
      setLastAssistantCaption(spokenText);

      if (!ttsRef.current.supported || !spokenText.trim()) {
        setNotice(getVoiceErrorMessage("tts_error", langRef.current));
        if (!mutedRef.current && sessionGenRef.current === sessionGen) {
          beginListeningRef.current?.();
        }
        return;
      }

      setStateSynced("SPEAKING");
      ttsRef.current.speak(speechId, spokenText, {
        onDone: (reason) => {
          if (sessionGenRef.current !== sessionGen) return;
          if (reason === "error") {
            setNotice(getVoiceErrorMessage("tts_error", langRef.current));
          }
          if (!mutedRef.current && isVoiceSessionActive(stateRef.current)) {
            beginListeningRef.current?.();
          }
        },
      });
    },
    [clearTimers, destroyRecognition, resetDraftBuffers, setStateSynced],
  );

  const submitUtterance = React.useCallback(
    async (finalText: string) => {
      const cleaned = finalText.replace(/\s+/g, " ").trim();
      if (!cleaned || submittingRef.current) return;
      if (!isVoiceSessionActive(stateRef.current) || mutedRef.current) return;

      const sessionGen = sessionGenRef.current;
      const fingerprint = buildUtteranceFingerprint(sessionGen, cleaned);
      if (lastSubmittedFingerprintRef.current === fingerprint) {
        resetDraftBuffers();
        beginListeningRef.current?.();
        return;
      }
      lastSubmittedFingerprintRef.current = fingerprint;
      submittingRef.current = true;
      processingStartRef.current = true;

      clearTimers();
      destroyRecognition();
      resetDraftBuffers();
      setLastUserCaption(cleaned);
      setNotice(null);
      setErrorCode(null);
      setStateSynced("PROCESSING");

      const clientMessageId = makeVoiceClientMessageId();
      try {
        const result = await onSubmitRef.current(cleaned, clientMessageId);
        if (sessionGenRef.current !== sessionGen) return;

        // Allow same text on a future deliberate turn after this turn completes.
        lastSubmittedFingerprintRef.current = null;
        consecutiveNoSpeechRef.current = 0;

        if (!result.ok && !result.assistantMessage) {
          setErrorCode("error");
          setNotice(
            "I couldn't confirm that request finished. Please check your cart and Orders before trying again.",
          );
          setStateSynced("ERROR");
          return;
        }

        const spoken = buildSpokenSummary(
          result.assistantMessage ?? "",
          result.structured,
          langRef.current,
        );
        speakThenResume(sessionGen, result.turnId ?? clientMessageId, spoken);
      } catch {
        if (sessionGenRef.current !== sessionGen) return;
        lastSubmittedFingerprintRef.current = null;
        setErrorCode("error");
        setNotice(
          "Something went wrong while sending your message. Check your cart before retrying.",
        );
        setStateSynced("ERROR");
      } finally {
        submittingRef.current = false;
        processingStartRef.current = false;
      }
    },
    [
      clearTimers,
      destroyRecognition,
      resetDraftBuffers,
      setStateSynced,
      speakThenResume,
    ],
  );

  React.useEffect(() => {
    submitUtteranceRef.current = (t: string) => {
      void submitUtterance(t);
    };
  }, [submitUtterance]);

  const beginListening = React.useCallback(() => {
    if (mutedRef.current) return;
    if (
      stateRef.current === "ENDING" ||
      stateRef.current === "INACTIVE" ||
      stateRef.current === "PROCESSING" ||
      submittingRef.current
    ) {
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorCode("unsupported");
      setNotice(getVoiceErrorMessage("unsupported", langRef.current));
      setStateSynced("ERROR");
      return;
    }

    // Stop any playback and destroy any prior recognizer first (strict mutex).
    ttsRef.current.stop();
    clearTimers();
    destroyRecognition();
    resetDraftBuffers();
    setErrorCode(null);

    const sessionGen = sessionGenRef.current;
    const cycleId = listenCycleRef.current;
    setStateSynced("STARTING");

    let rec: BrowserSpeechRecognitionLike;
    try {
      rec = new Ctor();
    } catch {
      setErrorCode("error");
      setNotice(getVoiceErrorMessage("error", langRef.current));
      setStateSynced("ERROR");
      return;
    }

    rec.lang = langRef.current;
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (
        sessionGenRef.current !== sessionGen ||
        listenCycleRef.current !== cycleId
      ) {
        return;
      }
      if (stateRef.current === "STARTING") {
        setStateSynced("LISTENING");
        scheduleInactivityTimeout(sessionGen);
      }
    };

    rec.onresult = (event) => {
      if (
        sessionGenRef.current !== sessionGen ||
        listenCycleRef.current !== cycleId
      ) {
        return;
      }
      if (mutedRef.current || stateRef.current === "SPEAKING") return;

      consecutiveNoSpeechRef.current = 0;
      let interim = "";
      let gotFinal = false;

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const text = res?.[0]?.transcript?.trim() ?? "";
        if (!text) continue;
        if (res.isFinal) {
          const agg = appendFinalSegment(segmentsRef.current, i, text);
          if (agg.appended) {
            gotFinal = true;
            setPendingTranscript(agg.combined);
          }
        } else {
          interim += (interim ? " " : "") + text;
        }
      }

      setInterimTranscript(interim);

      if (interim) {
        // User is actively speaking — extend the completion grace window!
        if (finalizeTimerRef.current !== null) {
          clearTimeout(finalizeTimerRef.current);
          finalizeTimerRef.current = null;
          setFinalizeDeadlineMs(null);
          setStateSynced("LISTENING");
        }
        scheduleInactivityTimeout(sessionGen);
      }

      if (gotFinal && !interim) {
        const combined = segmentsRef.current.segments.join(" ").trim();
        if (combined) {
          scheduleAutoSubmit(sessionGen, combined);
        }
      }
    };

    rec.onerror = (event) => {
      if (
        sessionGenRef.current !== sessionGen ||
        listenCycleRef.current !== cycleId
      ) {
        return;
      }
      const mapped = mapVoiceRecognitionError(event.error);
      if (mapped === "aborted") {
        return;
      }
      if (mapped === "no_speech") {
        consecutiveNoSpeechRef.current += 1;
        if (consecutiveNoSpeechRef.current >= VOICE_MAX_CONSECUTIVE_NO_SPEECH) {
          pauseSession(getVoiceErrorMessage("no_speech", langRef.current));
        }
        return;
      }
      clearTimers();
      recognitionRef.current = null;
      resetDraftBuffers();
      setErrorCode(mapped);
      setNotice(getVoiceErrorMessage(mapped, langRef.current));
      setStateSynced("ERROR");
    };

    rec.onend = () => {
      if (
        sessionGenRef.current !== sessionGen ||
        listenCycleRef.current !== cycleId
      ) {
        return;
      }
      recognitionRef.current = null;

      // If finalized segments exist when the browser closed recognition naturally,
      // preserve and submit them cleanly instead of losing trailing restrictions.
      const pending = segmentsRef.current.segments.join(" ").trim();
      if (pending && !mutedRef.current && stateRef.current !== "PROCESSING") {
        if (finalizeTimerRef.current === null) {
          scheduleAutoSubmit(sessionGen, pending);
        }
        return;
      }

      // Otherwise restart only when still actively listening and unmuted.
      if (
        stateRef.current === "LISTENING" &&
        !mutedRef.current &&
        consecutiveNoSpeechRef.current < VOICE_MAX_CONSECUTIVE_NO_SPEECH
      ) {
        beginListeningRef.current?.();
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      clearTimers();
      recognitionRef.current = null;
      setErrorCode("error");
      setNotice(getVoiceErrorMessage("error", langRef.current));
      setStateSynced("ERROR");
    }
  }, [
    clearTimers,
    destroyRecognition,
    pauseSession,
    resetDraftBuffers,
    scheduleAutoSubmit,
    scheduleInactivityTimeout,
    setStateSynced,
  ]);

  React.useEffect(() => {
    beginListeningRef.current = beginListening;
  }, [beginListening]);

  const startSession = React.useCallback(
    (opts?: { speakWelcome?: boolean }) => {
      if (isVoiceSessionActive(stateRef.current) && stateRef.current !== "ERROR") {
        return;
      }
      onBeforeStartRef.current?.();
      sessionGenRef.current += 1;
      const gen = sessionGenRef.current;

      mutedRef.current = false;
      setMuted(false);
      consecutiveNoSpeechRef.current = 0;
      lastSubmittedFingerprintRef.current = null;
      setLastUserCaption("");
      setLastAssistantCaption("");
      setNotice(null);
      setErrorCode(null);
      resetDraftBuffers();

      if (!getSpeechRecognitionCtor()) {
        setErrorCode("unsupported");
        setNotice(getVoiceErrorMessage("unsupported", langRef.current));
        setStateSynced("ERROR");
        return;
      }

      const speakWelcome = opts?.speakWelcome ?? true;
      if (speakWelcome && ttsRef.current.supported) {
        const welcome = getVoiceWelcomePrompt(langRef.current);
        speakThenResume(gen, `voice-welcome-${gen}`, welcome);
      } else {
        beginListening();
      }
    },
    [beginListening, resetDraftBuffers, setStateSynced, speakThenResume],
  );

  const toggleMute = React.useCallback(() => {
    if (!isVoiceSessionActive(stateRef.current)) return;
    if (mutedRef.current || stateRef.current === "PAUSED") {
      mutedRef.current = false;
      setMuted(false);
      consecutiveNoSpeechRef.current = 0;
      setNotice(null);
      setErrorCode(null);
      sessionGenRef.current += 1;
      beginListening();
    } else {
      pauseSession();
    }
  }, [beginListening, pauseSession]);

  const cancelPendingUtterance = React.useCallback(() => {
    if (
      stateRef.current !== "FINALIZING" &&
      stateRef.current !== "LISTENING"
    ) {
      return;
    }
    clearTimers();
    resetDraftBuffers();
    if (!mutedRef.current) {
      setStateSynced("LISTENING");
      scheduleInactivityTimeout(sessionGenRef.current);
    }
  }, [clearTimers, resetDraftBuffers, scheduleInactivityTimeout, setStateSynced]);

  const keepSpeaking = React.useCallback(() => {
    if (finalizeTimerRef.current !== null) {
      clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = null;
    }
    setFinalizeDeadlineMs(null);
    if (stateRef.current === "FINALIZING" && !mutedRef.current) {
      setStateSynced("LISTENING");
      scheduleInactivityTimeout(sessionGenRef.current);
    }
  }, [scheduleInactivityTimeout, setStateSynced]);

  const interruptSpeaking = React.useCallback(() => {
    if (stateRef.current !== "SPEAKING") return;
    ttsRef.current.stop();
    sessionGenRef.current += 1;
    if (!mutedRef.current) {
      beginListening();
    } else {
      setStateSynced("PAUSED");
    }
  }, [beginListening, setStateSynced]);

  const retryFromError = React.useCallback(() => {
    if (!getSpeechRecognitionCtor()) {
      setErrorCode("unsupported");
      setNotice(getVoiceErrorMessage("unsupported", langRef.current));
      setStateSynced("ERROR");
      return;
    }
    sessionGenRef.current += 1;
    mutedRef.current = false;
    setMuted(false);
    consecutiveNoSpeechRef.current = 0;
    setErrorCode(null);
    setNotice(null);
    beginListening();
  }, [beginListening, setStateSynced]);

  // Stop cleanly when browser tab becomes hidden (never auto-resume on return!).
  React.useEffect(() => {
    const onVisibilityChange = () => {
      if (
        document.visibilityState === "hidden" &&
        isVoiceSessionActive(stateRef.current)
      ) {
        pauseSession("Voice mode paused because this tab moved to the background.");
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pauseSession]);

  // Stop Voice Mode cleanly when user switches between conversations.
  // Transitioning from the initial unsaved draft ("__new__") to its newly
  // created conversation ID is the SAME session, so never abort it!
  React.useEffect(() => {
    const prev = convKeyRef.current;
    convKeyRef.current = conversationKey;
    const isInitialDraftCreation =
      prev === "__new__" && conversationKey !== "__new__";
    if (
      prev !== conversationKey &&
      !isInitialDraftCreation &&
      isVoiceSessionActive(stateRef.current)
    ) {
      endSession();
    }
  }, [conversationKey, endSession]);

  // Full cleanup on unmount.
  React.useEffect(() => {
    return () => {
      sessionGenRef.current += 1;
      clearTimers();
      destroyRecognition();
      ttsRef.current.stop();
    };
  }, [clearTimers, destroyRecognition]);

  const active = isVoiceSessionActive(state);

  return {
    supported,
    active,
    state,
    stateLabel: getVoiceStateLabel(state, language),
    muted,
    interimTranscript,
    pendingTranscript,
    lastUserCaption,
    lastAssistantCaption,
    notice,
    errorCode,
    finalizeDeadlineMs,
    usingFallbackVoice: tts.usingFallbackVoice,
    hasPreferredVoice: tts.hasPreferredVoice,
    startSession,
    endSession,
    toggleMute,
    pauseSession,
    interruptSpeaking,
    cancelPendingUtterance,
    keepSpeaking,
    retryFromError,
  };
}
