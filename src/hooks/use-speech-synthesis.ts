"use client";

import * as React from "react";
import type { SpeechLang } from "@/hooks/use-speech-recognition";

function selectBestVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: SpeechLang,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const exact = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase());
  if (exact) return exact;

  const prefix = lang.split("-")[0]?.toLowerCase() ?? "en";
  const sameLang = voices.find((v) =>
    v.lang.toLowerCase().startsWith(prefix),
  );
  if (sameLang) return sameLang;

  // Fallback to Indian English or any English voice, then default.
  const enIn = voices.find((v) => v.lang.toLowerCase() === "en-in");
  if (enIn) return enIn;
  const enAny = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  return enAny ?? voices[0] ?? null;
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

  const stop = React.useCallback(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    setSpeakingId(null);
  }, []);

  const speak = React.useCallback(
    (id: string, text: string) => {
      if (
        typeof window === "undefined" ||
        !("speechSynthesis" in window) ||
        !text.trim()
      ) {
        return;
      }

      const synth = window.speechSynthesis;
      try {
        synth.cancel();
      } catch {
        // ignore
      }

      const utterance = new SpeechSynthesisUtterance(text.trim());
      utterance.lang = language;
      utterance.rate = 1;
      utterance.pitch = 1;
      const chosen = selectBestVoice(voices, language);
      if (chosen) utterance.voice = chosen;

      utterance.onstart = () => setSpeakingId(id);
      utterance.onend = () =>
        setSpeakingId((cur) => (cur === id ? null : cur));
      utterance.onerror = () =>
        setSpeakingId((cur) => (cur === id ? null : cur));

      setSpeakingId(id);
      try {
        synth.speak(utterance);
      } catch {
        setSpeakingId(null);
      }
    },
    [language, voices],
  );

  return {
    supported,
    speakingId,
    autoRead,
    setAutoRead,
    speak,
    stop,
    hasPreferredVoice: Boolean(selectBestVoice(voices, language)),
  };
}
