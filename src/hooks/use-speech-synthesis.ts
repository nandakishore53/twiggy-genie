"use client";

import * as React from "react";
import type { SpeechLang } from "@/hooks/use-speech-recognition";

export interface SelectedVoiceInfo {
  voice: SpeechSynthesisVoice | null;
  /** True only when a voice matches the requested language (e.g. `hi*` for `hi-IN`). */
  matchesLanguage: boolean;
  /** True when speaking in a fallback voice because the requested language isn't installed. */
  isFallback: boolean;
}

export function selectBestVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: SpeechLang,
): SelectedVoiceInfo {
  if (voices.length === 0) {
    return { voice: null, matchesLanguage: false, isFallback: false };
  }
  const exact = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase());
  if (exact) return { voice: exact, matchesLanguage: true, isFallback: false };

  const prefix = lang.split("-")[0]?.toLowerCase() ?? "en";
  const sameLang = voices.find((v) =>
    v.lang.toLowerCase().startsWith(prefix),
  );
  if (sameLang) {
    return { voice: sameLang, matchesLanguage: true, isFallback: false };
  }

  // Fallback to Indian English or any English voice, then default.
  const enIn = voices.find((v) => v.lang.toLowerCase() === "en-in");
  if (enIn) return { voice: enIn, matchesLanguage: false, isFallback: true };
  const enAny = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  if (enAny) return { voice: enAny, matchesLanguage: false, isFallback: true };
  return { voice: voices[0] ?? null, matchesLanguage: false, isFallback: true };
}

/**
 * Browser-native SpeechSynthesis playback hook.
 * Auto read-aloud defaults strictly to OFF and cancels cleanly on unmount,
 * conversation switches, logout, or when microphone listening begins.
 */
export function useSpeechSynthesis(language: SpeechLang) {
  const supported = React.useSyncExternalStore(
    () => () => {},
    () => typeof window !== "undefined" && "speechSynthesis" in window,
    () => false,
  );
  const [speakingId, setSpeakingId] = React.useState<string | null>(null);
  const [autoRead, setAutoRead] = React.useState(false);
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }
    const synth = window.speechSynthesis;

    const loadVoices = () => {
      try {
        setVoices(synth.getVoices());
      } catch {
        setVoices([]);
      }
    };

    loadVoices();
    synth.addEventListener?.("voiceschanged", loadVoices);

    return () => {
      synth.removeEventListener?.("voiceschanged", loadVoices);
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const speakGenerationRef = React.useRef(0);
  const onDoneRef = React.useRef<((reason: "ended" | "error") => void) | null>(
    null,
  );

  const stop = React.useCallback(() => {
    speakGenerationRef.current += 1;
    onDoneRef.current = null;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setSpeakingId(null);
      return;
    }
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    setSpeakingId(null);
  }, []);

  const selectedVoice = React.useMemo(
    () => selectBestVoice(voices, language),
    [voices, language],
  );

  const speak = React.useCallback(
    (
      id: string,
      text: string,
      options?: { onDone?: (reason: "ended" | "error") => void },
    ) => {
      const gen = speakGenerationRef.current + 1;
      speakGenerationRef.current = gen;
      onDoneRef.current = options?.onDone ?? null;

      if (
        typeof window === "undefined" ||
        !("speechSynthesis" in window) ||
        !text.trim()
      ) {
        const cb = onDoneRef.current;
        onDoneRef.current = null;
        setSpeakingId(null);
        cb?.("error");
        return;
      }

      const synth = window.speechSynthesis;
      try {
        synth.cancel();
      } catch {
        // ignore
      }

      const finish = (reason: "ended" | "error") => {
        if (speakGenerationRef.current !== gen) return;
        setSpeakingId((cur) => (cur === id ? null : cur));
        const cb = onDoneRef.current;
        onDoneRef.current = null;
        cb?.(reason);
      };

      const utterance = new SpeechSynthesisUtterance(text.trim());
      utterance.lang = selectedVoice.matchesLanguage
        ? language
        : (selectedVoice.voice?.lang ?? language);
      utterance.rate = 1;
      utterance.pitch = 1;
      if (selectedVoice.voice) utterance.voice = selectedVoice.voice;

      utterance.onstart = () => {
        if (speakGenerationRef.current !== gen) return;
        setSpeakingId(id);
      };
      utterance.onend = () => finish("ended");
      utterance.onerror = () => finish("error");

      setSpeakingId(id);
      try {
        synth.speak(utterance);
      } catch {
        finish("error");
      }
    },
    [language, selectedVoice],
  );

  return {
    supported,
    speakingId,
    speaking: speakingId !== null,
    autoRead,
    setAutoRead,
    speak,
    stop,
    hasPreferredVoice: selectedVoice.matchesLanguage,
    usingFallbackVoice: selectedVoice.isFallback,
  };
}
