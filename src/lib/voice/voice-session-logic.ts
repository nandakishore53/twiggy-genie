import type { SpeechLang } from "@/hooks/use-speech-recognition";

export type VoiceSessionState =
  | "INACTIVE"
  | "STARTING"
  | "LISTENING"
  | "FINALIZING"
  | "PROCESSING"
  | "SPEAKING"
  | "PAUSED"
  | "ERROR"
  | "ENDING";

export type VoiceSessionErrorCode =
  | "unsupported"
  | "permission_denied"
  | "no_microphone"
  | "network"
  | "no_speech"
  | "tts_error"
  | "aborted"
  | "error";

/** Delay after final recognized segment before auto-submit, letting users finish trailing restrictions. */
export const VOICE_FINALIZE_WINDOW_MS = 1600;
/** Prolonged silence cap before gently pausing listening (avoids endless loops or stray API calls). */
export const VOICE_INACTIVITY_TIMEOUT_MS = 25_000;
/** Maximum consecutive `no-speech` restarts allowed before pausing. */
export const VOICE_MAX_CONSECUTIVE_NO_SPEECH = 2;

export const VOICE_DISCLOSURE_STORAGE_KEY = "twiggy_genie_voice_disclosure_v1";

export function isVoiceSessionActive(state: VoiceSessionState): boolean {
  return state !== "INACTIVE" && state !== "ENDING";
}

export function isVoiceMicActive(state: VoiceSessionState): boolean {
  return state === "STARTING" || state === "LISTENING" || state === "FINALIZING";
}

export function getVoiceStateLabel(
  state: VoiceSessionState,
  lang: SpeechLang,
): string {
  const hi = lang === "hi-IN";
  switch (state) {
    case "INACTIVE":
      return hi ? "वॉइस मोड बंद है" : "Voice mode off";
    case "STARTING":
      return hi ? "माइक्रोफ़ोन शुरू हो रहा है…" : "Starting microphone…";
    case "LISTENING":
      return hi ? "सुन रहा हूँ…" : "Listening…";
    case "FINALIZING":
      return hi ? "आपकी बात पूरी हो रही है…" : "Finishing your thought…";
    case "PROCESSING":
      return hi ? "बेहतर विकल्प खोज रहा हूँ…" : "Finding the best options…";
    case "SPEAKING":
      return hi ? "जीनी बोल रहा है…" : "Genie is speaking…";
    case "PAUSED":
      return hi ? "माइक्रोफ़ोन रुका हुआ है" : "Microphone paused";
    case "ERROR":
      return hi ? "वॉइस में समस्या आई" : "Voice input needs attention";
    case "ENDING":
      return hi ? "वॉइस मोड बंद हो रहा है…" : "Ending voice mode…";
  }
}

export function getVoiceWelcomePrompt(lang: SpeechLang): string {
  if (lang === "hi-IN") {
    return "नमस्ते! वॉइस मोड चालू है। बताइए, आज आप क्या खाना चाहेंगे?";
  }
  return "Hi! Voice mode is on. Tell me what you're craving, and I'll ask before placing any order.";
}

export function getVoiceErrorMessage(
  code: VoiceSessionErrorCode,
  lang: SpeechLang,
): string {
  const hi = lang === "hi-IN";
  switch (code) {
    case "unsupported":
      return hi
        ? "इस ब्राउज़र में लगातार वॉइस मोड उपलब्ध नहीं है। आप नीचे टाइप या मैनुअल माइक उपयोग कर सकते हैं।"
        : "Hands-free voice mode isn't supported in this browser. You can keep using text chat or manual dictation below.";
    case "permission_denied":
      return hi
        ? "माइक्रोफ़ोन की अनुमति नहीं मिली। ब्राउज़र सेटिंग्स में अनुमति दें या टाइप करें।"
        : "Microphone access was denied. Enable mic permission in your browser settings or switch to typing.";
    case "no_microphone":
      return hi
        ? "कोई माइक्रोफ़ोन नहीं मिला। कृपया माइक जोड़ें या टाइप करें।"
        : "No microphone was detected on this device. You can continue using text chat.";
    case "network":
      return hi
        ? "ब्राउज़र की स्पीच सेवा से संपर्क नहीं हो सका। फिर कोशिश करें या टाइप करें।"
        : "Couldn't reach your browser's speech service. Check your connection, retry, or switch to typing.";
    case "no_speech":
      return hi
        ? "कुछ सुनाई नहीं दिया। बोलने के लिए अनम्यूट करें।"
        : "I didn't hear anything for a while, so I paused the microphone. Tap resume when you're ready.";
    case "tts_error":
      return hi
        ? "आवाज़ चलाने में समस्या आई। कृपया स्क्रीन पर कैप्शन देखें।"
        : "Audio playback hit a snag — your reply is shown in captions below.";
    case "aborted":
      return hi ? "वॉइस सत्र रोक दिया गया।" : "Listening stopped.";
    default:
      return hi
        ? "वॉइस इनपुट में समस्या आई। कृपया दोबारा कोशिश करें या टाइप करें।"
        : "Voice input hit an issue. Tap retry or switch to typing.";
  }
}

export interface UtteranceSegmentState {
  segments: string[];
  seenKeys: Set<string>;
}

export function createUtteranceSegmentState(): UtteranceSegmentState {
  return { segments: [], seenKeys: new Set<string>() };
}

/**
 * Aggregates finalized SpeechRecognition segments without duplicates while
 * preserving the full natural sentence (including trailing allergy restrictions).
 */
export function appendFinalSegment(
  state: UtteranceSegmentState,
  resultIndex: number,
  rawTranscript: string,
): { appended: boolean; combined: string } {
  const cleaned = rawTranscript.replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return { appended: false, combined: state.segments.join(" ").trim() };
  }
  const key = `${resultIndex}:${cleaned.toLowerCase()}`;
  if (state.seenKeys.has(key)) {
    return { appended: false, combined: state.segments.join(" ").trim() };
  }
  // Also skip exact back-to-back echo duplicates fired by some Chromium builds.
  const prev = state.segments[state.segments.length - 1];
  if (prev && prev.toLowerCase() === cleaned.toLowerCase()) {
    state.seenKeys.add(key);
    return { appended: false, combined: state.segments.join(" ").trim() };
  }
  state.seenKeys.add(key);
  state.segments.push(cleaned);
  return { appended: true, combined: state.segments.join(" ").trim() };
}

export function mapVoiceRecognitionError(code: string): VoiceSessionErrorCode {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "permission_denied";
  }
  if (code === "audio-capture") return "no_microphone";
  if (code === "no-speech") return "no_speech";
  if (code === "network") return "network";
  if (code === "aborted") return "aborted";
  return "error";
}

export function isRecoverableVoiceError(code: VoiceSessionErrorCode): boolean {
  return code === "no_speech";
}

/**
 * Explicit allowed transitions for the voice conversation state machine.
 */
export const ALLOWED_VOICE_TRANSITIONS: Record<
  VoiceSessionState,
  ReadonlyArray<VoiceSessionState>
> = {
  INACTIVE: ["STARTING", "ERROR"],
  STARTING: ["LISTENING", "SPEAKING", "PAUSED", "ERROR", "ENDING"],
  LISTENING: ["FINALIZING", "PROCESSING", "SPEAKING", "PAUSED", "ERROR", "ENDING"],
  FINALIZING: ["LISTENING", "PROCESSING", "PAUSED", "ERROR", "ENDING"],
  PROCESSING: ["SPEAKING", "LISTENING", "PAUSED", "ERROR", "ENDING"],
  SPEAKING: ["LISTENING", "PAUSED", "ERROR", "ENDING"],
  PAUSED: ["STARTING", "LISTENING", "SPEAKING", "ERROR", "ENDING"],
  ERROR: ["STARTING", "LISTENING", "PAUSED", "ENDING", "INACTIVE"],
  ENDING: ["INACTIVE"],
};

export function canTransitionVoiceState(
  from: VoiceSessionState,
  to: VoiceSessionState,
): boolean {
  if (from === to) return true;
  return ALLOWED_VOICE_TRANSITIONS[from].includes(to);
}

/**
 * Formats an utterance submission fingerprint to prevent identical rapid double-sends
 * within the same voice turn while allowing legitimate repeated requests on new turns.
 */
export function buildUtteranceFingerprint(
  sessionId: number,
  transcript: string,
): string {
  return `${sessionId}:${transcript.trim().toLowerCase()}`;
}
