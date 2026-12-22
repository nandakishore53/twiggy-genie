import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getAiEnv } from "@/lib/env";
import { GenieModelError } from "@/lib/agent/llm/model-errors";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export function getConfiguredGeminiModelId(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  return configured && configured.length > 0
    ? configured
    : DEFAULT_GEMINI_MODEL;
}

/**
 * Lazily instantiates the direct Google Gemini language model using server-side
 * GEMINI_API_KEY (zero paid AI gateways). Never requires a key at build time or
 * module import time.
 */
export function getGeminiLanguageModel(modelId?: string) {
  const { GEMINI_API_KEY } = getAiEnv();
  if (!GEMINI_API_KEY) {
    throw new GenieModelError(
      "MISSING_API_KEY",
      "GEMINI_API_KEY is not configured. Your cart and conversation are safe.",
      503,
    );
  }

  const google = createGoogleGenerativeAI({ apiKey: GEMINI_API_KEY });
  return {
    modelId: modelId ?? getConfiguredGeminiModelId(),
    model: google(modelId ?? getConfiguredGeminiModelId()),
  };
}
