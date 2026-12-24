import { describe, expect, it } from "vitest";
import {
  VOICE_FINALIZE_WINDOW_MS,
  VOICE_INACTIVITY_TIMEOUT_MS,
  VOICE_MAX_CONSECUTIVE_NO_SPEECH,
  appendFinalSegment,
  buildUtteranceFingerprint,
  canTransitionVoiceState,
  createUtteranceSegmentState,
  getVoiceErrorMessage,
  getVoiceStateLabel,
  getVoiceWelcomePrompt,
  isRecoverableVoiceError,
  isVoiceMicActive,
  isVoiceSessionActive,
  mapVoiceRecognitionError,
} from "@/lib/voice/voice-session-logic";

describe("voice-session-logic state machine", () => {
  it("exposes sensible non-zero completion and inactivity bounds", () => {
    expect(VOICE_FINALIZE_WINDOW_MS).toBeGreaterThanOrEqual(1000);
    expect(VOICE_INACTIVITY_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
    expect(VOICE_MAX_CONSECUTIVE_NO_SPEECH).toBeGreaterThanOrEqual(1);
  });

  it("classifies active and mic-active states accurately", () => {
    expect(isVoiceSessionActive("INACTIVE")).toBe(false);
    expect(isVoiceSessionActive("ENDING")).toBe(false);
    expect(isVoiceSessionActive("LISTENING")).toBe(true);
    expect(isVoiceSessionActive("PROCESSING")).toBe(true);
    expect(isVoiceSessionActive("SPEAKING")).toBe(true);
    expect(isVoiceSessionActive("PAUSED")).toBe(true);

    expect(isVoiceMicActive("STARTING")).toBe(true);
    expect(isVoiceMicActive("LISTENING")).toBe(true);
    expect(isVoiceMicActive("FINALIZING")).toBe(true);
    expect(isVoiceMicActive("SPEAKING")).toBe(false);
    expect(isVoiceMicActive("PROCESSING")).toBe(false);
    expect(isVoiceMicActive("PAUSED")).toBe(false);
  });

  it("permits valid lifecycle transitions and blocks unsafe jumps", () => {
    expect(canTransitionVoiceState("INACTIVE", "STARTING")).toBe(true);
    expect(canTransitionVoiceState("INACTIVE", "PROCESSING")).toBe(false);
    expect(canTransitionVoiceState("LISTENING", "FINALIZING")).toBe(true);
    expect(canTransitionVoiceState("FINALIZING", "LISTENING")).toBe(true);
    expect(canTransitionVoiceState("FINALIZING", "PROCESSING")).toBe(true);
    expect(canTransitionVoiceState("PROCESSING", "SPEAKING")).toBe(true);
    expect(canTransitionVoiceState("SPEAKING", "LISTENING")).toBe(true);
    expect(canTransitionVoiceState("ENDING", "LISTENING")).toBe(false);
    expect(canTransitionVoiceState("ENDING", "INACTIVE")).toBe(true);
  });

  it("aggregates multi-part final utterances while preserving trailing allergy restrictions", () => {
    const buf = createUtteranceSegmentState();
    const r1 = appendFinalSegment(buf, 0, "Find vegetarian food under 300");
    expect(r1.appended).toBe(true);
    expect(r1.combined).toBe("Find vegetarian food under 300");

    // Duplicate event for same resultIndex must be ignored.
    const dup1 = appendFinalSegment(buf, 0, "Find vegetarian food under 300");
    expect(dup1.appended).toBe(false);
    expect(dup1.combined).toBe("Find vegetarian food under 300");

    // Trailing allergy restriction after natural pause must be appended cleanly.
    const r2 = appendFinalSegment(buf, 1, "and I'm allergic to peanuts");
    expect(r2.appended).toBe(true);
    expect(r2.combined).toBe(
      "Find vegetarian food under 300 and I'm allergic to peanuts",
    );

    // Chromium echo duplicate on next index must be suppressed.
    const echo = appendFinalSegment(buf, 2, "and I'm allergic to peanuts");
    expect(echo.appended).toBe(false);

    // Empty / whitespace-only final segments ignored.
    const empty = appendFinalSegment(buf, 3, "   ");
    expect(empty.appended).toBe(false);
  });

  it("maps browser speech errors safely and identifies recoverable no-speech", () => {
    expect(mapVoiceRecognitionError("not-allowed")).toBe("permission_denied");
    expect(mapVoiceRecognitionError("service-not-allowed")).toBe(
      "permission_denied",
    );
    expect(mapVoiceRecognitionError("audio-capture")).toBe("no_microphone");
    expect(mapVoiceRecognitionError("no-speech")).toBe("no_speech");
    expect(mapVoiceRecognitionError("network")).toBe("network");
    expect(mapVoiceRecognitionError("aborted")).toBe("aborted");
    expect(mapVoiceRecognitionError("something-else")).toBe("error");

    expect(isRecoverableVoiceError("no_speech")).toBe(true);
    expect(isRecoverableVoiceError("permission_denied")).toBe(false);
    expect(isRecoverableVoiceError("unsupported")).toBe(false);
  });

  it("provides localized labels, welcome prompts, and error guidance for EN-IN and HI-IN", () => {
    expect(getVoiceStateLabel("LISTENING", "en-IN")).toMatch(/Listening/i);
    expect(getVoiceStateLabel("LISTENING", "hi-IN")).toMatch(/सुन/);
    expect(getVoiceStateLabel("PAUSED", "en-IN")).toMatch(/paused/i);
    expect(getVoiceWelcomePrompt("en-IN")).toMatch(/ask before placing/i);
    expect(getVoiceWelcomePrompt("hi-IN")).toMatch(/वॉइस मोड/);
    expect(getVoiceErrorMessage("permission_denied", "en-IN")).toMatch(
      /denied/i,
    );
    expect(getVoiceErrorMessage("unsupported", "en-IN")).toMatch(
      /not supported|isn't supported/i,
    );
  });

  it("builds unique per-session utterance fingerprints", () => {
    const f1 = buildUtteranceFingerprint(1, "Add the first one");
    const f2 = buildUtteranceFingerprint(1, "  add the first one ");
    const f3 = buildUtteranceFingerprint(2, "Add the first one");
    expect(f1).toBe(f2);
    expect(f1).not.toBe(f3);
  });
});
