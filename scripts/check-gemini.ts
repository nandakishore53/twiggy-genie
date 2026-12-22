import { loadLocalEnv } from "@/lib/env/load-env";

loadLocalEnv();

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiModelEntry {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        functionCall?: {
          name?: string;
          args?: Record<string, unknown>;
        };
      }>;
    };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function sanitizeErrorText(raw: string, apiKey: string): string {
  let clean = raw;
  if (apiKey) {
    clean = clean.split(apiKey).join("[REDACTED]");
  }
  return clean
    .replace(/key=[A-Za-z0-9._-]+/gi, "key=[REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED_KEY]")
    .slice(0, 500);
}

function pickPreferredFlashModel(models: GeminiModelEntry[]): string | null {
  const usable = models
    .filter(
      (m) =>
        m.name?.startsWith("models/gemini-") &&
        m.supportedGenerationMethods?.includes("generateContent"),
    )
    .map((m) => m.name!.replace(/^models\//, ""));

  // Prefer current non-deprecated Flash-class models suitable for low-latency tool calling + free tier.
  const preferenceOrder = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
  ];

  for (const candidate of preferenceOrder) {
    if (usable.includes(candidate)) return candidate;
  }

  const anyStableFlash = usable.find(
    (id) =>
      id.includes("flash") &&
      !id.includes("exp") &&
      !id.includes("preview") &&
      !id.includes("image") &&
      !id.includes("tts") &&
      !id.includes("audio") &&
      !id.includes("thinking"),
  );
  if (anyStableFlash) return anyStableFlash;

  const anyFlash = usable.find(
    (id) =>
      id.includes("flash") &&
      !id.includes("image") &&
      !id.includes("tts") &&
      !id.includes("audio"),
  );
  return anyFlash ?? usable[0] ?? null;
}

function diagnoseHttpError(status: number, message: string): string {
  const lower = message.toLowerCase();
  if (status === 400 && lower.includes("api key")) return "invalid_api_key";
  if (status === 401) return "authentication_failure";
  if (status === 403 && lower.includes("billing")) return "billing_requirement";
  if (status === 403) return "restricted_or_disabled_key_or_project";
  if (status === 404) return "model_not_found_or_unsupported";
  if (status === 429 && lower.includes("quota")) return "quota_exhausted";
  if (status === 429) return "rate_limited";
  return "api_error";
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  if (!apiKey) {
    console.log("GEMINI_API_KEY_CONFIGURED=NO");
    console.error("ERROR: GEMINI_API_KEY is missing or empty in .env.local.");
    process.exit(1);
  }
  console.log("GEMINI_API_KEY_CONFIGURED=YES");

  const headers = {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
  };

  // 1. Model Discovery
  console.log("\n=== 1. Model Discovery (GET /v1beta/models) ===");
  const listStart = performance.now();
  let listRes: Response;
  try {
    listRes = await fetch(`${GEMINI_BASE_URL}/models`, { headers });
  } catch (err) {
    console.log("API_AUTH_SUCCESS=NO");
    console.log("DIAGNOSIS=network_connectivity");
    console.error(
      "ERROR:",
      sanitizeErrorText(err instanceof Error ? err.message : String(err), apiKey),
    );
    process.exit(1);
  }
  const listMs = Math.round(performance.now() - listStart);
  const listText = await listRes.text();

  if (!listRes.ok) {
    const cleanMsg = sanitizeErrorText(listText, apiKey);
    console.log("API_AUTH_SUCCESS=NO");
    console.log(`HTTP_STATUS=${listRes.status}`);
    console.log(`DIAGNOSIS=${diagnoseHttpError(listRes.status, cleanMsg)}`);
    console.error("ERROR:", cleanMsg);
    process.exit(1);
  }

  console.log(`API_AUTH_SUCCESS=YES (${listMs}ms)`);
  const listJson = JSON.parse(listText) as { models?: GeminiModelEntry[] };
  const allModels = listJson.models ?? [];

  const relevantModels = allModels
    .filter(
      (m) =>
        m.name?.startsWith("models/gemini-") &&
        m.supportedGenerationMethods?.includes("generateContent") &&
        (m.name.includes("flash") || m.name.includes("pro")),
    )
    .map((m) => m.name!.replace(/^models\//, ""))
    .filter(
      (id) =>
        !id.includes("image") &&
        !id.includes("tts") &&
        !id.includes("audio") &&
        !id.includes("robotics") &&
        !id.includes("computer-use"),
    )
    .sort();

  console.log(`RELEVANT_MODEL_COUNT=${relevantModels.length}`);
  console.log("RELEVANT_MODELS=" + JSON.stringify(relevantModels));

  const selectedModel =
    process.env.GEMINI_CHECK_MODEL?.trim() || pickPreferredFlashModel(allModels);
  if (!selectedModel) {
    console.error("No eligible generateContent Gemini model found.");
    process.exit(1);
  }
  console.log(`SELECTED_MODEL=${selectedModel}`);

  // 2. Minimal Text Generation Test
  console.log("\n=== 2. Minimal Text Generation Test ===");
  const textStart = performance.now();
  const textRes = await fetch(
    `${GEMINI_BASE_URL}/models/${encodeURIComponent(selectedModel)}:generateContent`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: "Reply with exactly TWIGGY_GENIE_READY" }],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 32,
          ...(selectedModel.startsWith("gemini-2.5")
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : {}),
        },
      }),
    },
  );
  const textMs = Math.round(performance.now() - textStart);
  const textRaw = await textRes.text();

  if (!textRes.ok) {
    const cleanMsg = sanitizeErrorText(textRaw, apiKey);
    console.log(`TEXT_GEN_SUCCESS=NO (${textMs}ms)`);
    console.log(`TEXT_GEN_HTTP_STATUS=${textRes.status}`);
    console.log(`TEXT_GEN_DIAGNOSIS=${diagnoseHttpError(textRes.status, cleanMsg)}`);
    console.error("TEXT_GEN_ERROR:", cleanMsg);
    process.exit(1);
  }

  const textJson = JSON.parse(textRaw) as GeminiGenerateResponse;
  const replyText = (textJson.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();

  console.log(`TEXT_GEN_SUCCESS=YES (${textMs}ms)`);
  console.log(`TEXT_GEN_REPLY=${JSON.stringify(replyText)}`);
  console.log(`TEXT_GEN_EXACT_MATCH=${replyText === "TWIGGY_GENIE_READY"}`);
  console.log(
    `TEXT_GEN_USAGE=${JSON.stringify(textJson.usageMetadata ?? null)}`,
  );

  // 3. Minimal Function Calling Test (harmless schema, no real DB/tool execution)
  console.log("\n=== 3. Minimal Function Calling Test ===");
  const fcStart = performance.now();
  const fcRes = await fetch(
    `${GEMINI_BASE_URL}/models/${encodeURIComponent(selectedModel)}:generateContent`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: "Find vegetarian South Indian food under 300 rupees.",
              },
            ],
          },
        ],
        tools: [
          {
            functionDeclarations: [
              {
                name: "search_restaurants",
                description:
                  "Search restaurants matching cuisine, price ceiling, and vegetarian preference.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    cuisine: {
                      type: "STRING",
                      description: "Cuisine name such as South Indian.",
                    },
                    max_price: {
                      type: "INTEGER",
                      description: "Maximum dish price in INR.",
                    },
                    veg_only: {
                      type: "BOOLEAN",
                      description: "True to restrict to vegetarian dishes.",
                    },
                  },
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 128,
          ...(selectedModel.startsWith("gemini-2.5")
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : {}),
        },
      }),
    },
  );
  const fcMs = Math.round(performance.now() - fcStart);
  const fcRaw = await fcRes.text();

  if (!fcRes.ok) {
    const cleanMsg = sanitizeErrorText(fcRaw, apiKey);
    console.log(`FC_SUCCESS=NO (${fcMs}ms)`);
    console.log(`FC_HTTP_STATUS=${fcRes.status}`);
    console.log(`FC_DIAGNOSIS=${diagnoseHttpError(fcRes.status, cleanMsg)}`);
    console.error("FC_ERROR:", cleanMsg);
    process.exit(1);
  }

  const fcJson = JSON.parse(fcRaw) as GeminiGenerateResponse;
  const calls = (fcJson.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.functionCall)
    .filter((fc): fc is NonNullable<typeof fc> => Boolean(fc));

  console.log(`FC_SUCCESS=${calls.length > 0 ? "YES" : "NO"} (${fcMs}ms)`);
  console.log(`FC_CALLS=${JSON.stringify(calls)}`);
  console.log(`FC_USAGE=${JSON.stringify(fcJson.usageMetadata ?? null)}`);
}

main().catch((err) => {
  console.error(
    "Diagnostic failed:",
    sanitizeErrorText(err instanceof Error ? err.message : String(err), process.env.GEMINI_API_KEY ?? ""),
  );
  process.exit(1);
});
