import { describe, expect, it } from "vitest";
import { buildMinimalModelContext } from "@/lib/agent/llm/context-builder";
import {
  classifyModelError,
  sanitizeProviderError,
} from "@/lib/agent/llm/model-errors";
import {
  addModelUsage,
  calculateCommercialCostUsd,
  createEmptyUsage,
  recordModelAttemptFailure,
} from "@/lib/agent/llm/usage-tracker";
import type { AuthenticatedUser } from "@/lib/auth/types";

describe("Gemini privacy context, usage tracker & error handling (unit)", () => {
  it("strips passwords, JWTs, exact street addresses, and coordinates from model context", () => {
    const user: AuthenticatedUser = {
      id: "user_secret_id",
      name: "Secret Name",
      email: "private@example.com",
      userType: "STANDARD",
      isEvalUser: false,
      diet: "veg",
      allergens: ["peanut"],
      defaultBudgetInr: 300,
      city: "Bengaluru",
      createdAt: new Date(),
      updatedAt: new Date(),
      defaultAddress: {
        id: "addr_1",
        label: "Home",
        street: "42 Private Secret Lane",
        city: "Bengaluru",
        lat: 12.9716,
        lng: 77.5946,
        isDefault: true,
        version: 1,
      },
    };

    const ctx = buildMinimalModelContext({
      user,
      state: "IDLE",
      memory: {},
      recentMessages: [
        { role: "USER", content: "hi" },
        { role: "TOOL", content: "internal secret" },
        { role: "ASSISTANT", content: "hello" },
      ],
    });
    const dump = JSON.stringify(ctx);
    expect(dump).not.toContain("42 Private Secret Lane");
    expect(dump).not.toContain("12.9716");
    expect(dump).not.toContain("private@example.com");
    expect(dump).not.toContain("user_secret_id");
    expect(dump).not.toContain("internal secret");
    expect(ctx.userProfile.city).toBe("Bengaluru");
    expect(ctx.userProfile.allergens).toEqual(["peanut"]);
  });

  it("classifies rate limits, auth errors, timeouts & redacts API keys", () => {
    expect(sanitizeProviderError("bad key AIzaSyFAKEKEY1234567890")).not.toContain(
      "AIzaSyFAKEKEY",
    );
    expect(classifyModelError({ statusCode: 429, message: "quota exceeded" }).code).toBe(
      "RATE_LIMITED",
    );
    expect(classifyModelError({ statusCode: 401, message: "Invalid API key" }).code).toBe(
      "AUTH_ERROR",
    );
    expect(classifyModelError(new Error("Request aborted due to timeout")).code).toBe(
      "TIMEOUT",
    );
  });

  it("calculates verified Gemini 3.5 Flash-Lite pricing ($0.30 in / $2.50 out per 1M) and honest attempt tracking", () => {
    expect(
      calculateCommercialCostUsd({
        model: "gemini-3.5-flash-lite",
        inputTokens: 687,
        outputTokens: 84,
      }),
    ).toBeCloseTo(0.0004161, 7);

    let usage = createEmptyUsage("gemini-3.5-flash-lite");
    usage = addModelUsage(usage, {
      inputTokens: 687,
      outputTokens: 84,
      latencyMs: 1200,
    });
    expect(usage.actualBilledCostUsd).toBeNull();
    expect(usage.freeTierEstimatedCostUsd).toBe(0);
    expect(usage.estimatedCommercialCostUsd).toBeCloseTo(0.0004161, 7);
    expect(usage.totalTokens).toBe(771);
    expect(usage.modelAttempts).toBe(1);
    expect(usage.modelCompleted).toBe(1);
    expect(usage.modelCallCount).toBe(1);
    expect(usage.modelFailed).toBe(0);
    expect(usage.modelLatencyMs).toBe(1200);

    // Timeout attempt MUST count as attempted & failed with unknown tokens/cost.
    const timedOut = recordModelAttemptFailure(
      createEmptyUsage("gemini-3.5-flash-lite"),
      { code: "TIMEOUT", latencyMs: 25_000 },
    );
    expect(timedOut.modelAttempts).toBe(1);
    expect(timedOut.modelCompleted).toBe(0);
    expect(timedOut.modelFailed).toBe(1);
    expect(timedOut.modelTimeouts).toBe(1);
    expect(timedOut.inputTokens).toBeNull();
    expect(timedOut.outputTokens).toBeNull();
    expect(timedOut.estimatedCommercialCostUsd).toBeNull();
  });
});
