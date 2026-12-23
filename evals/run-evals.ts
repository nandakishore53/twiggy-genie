import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { getConfiguredGeminiModelId } from "@/lib/agent/llm/gemini-provider";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { loadCatalogueReference } from "./catalogue-reference";
import { EvaluationHttpClient } from "./evaluation-client";
import { closeCleanupDb, runSingleOfficialIntent } from "./intent-runner";
import { loadOfficialIntents } from "./load-intents";
import { computeEvalSummary } from "./metrics";
import { writeEvalArtifacts } from "./report-generator";
import type { EvalRunFile, EvalSummary, GradedIntentResult } from "./types";

dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });

interface ParsedArgs {
  mode: EvalSummary["mode"];
  ids: number[] | null;
  resumeRunId: string | null;
  reportOnly: string | null;
  validateOnly: boolean;
  baseUrl: string;
  delayMs: number;
  requestTimeoutMs: number;
  keepUsers: boolean;
  stopOnRateLimit: boolean;
}

const SMOKE_IDS = [1, 3, 4, 5, 6];
// 26 representative official intents across all 6 cities & all 7 categories (exceeds >=25 requirement)
const REQUIRED_IDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
  23, 24, 25, 30,
];

function getArgValue(argv: readonly string[], key: string): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === key && argv[i + 1]) return argv[i + 1]!;
    if (arg.startsWith(`${key}=`)) return arg.slice(key.length + 1);
  }
  return null;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const rawMode = getArgValue(argv, "--mode");
  const rawIds = getArgValue(argv, "--ids");
  const resumeRunId = getArgValue(argv, "--resume");
  const reportOnly = getArgValue(argv, "--report-only");
  const validateOnly = argv.includes("--validate-only");
  const baseUrl =
    getArgValue(argv, "--base-url") ??
    process.env.EVAL_BASE_URL ??
    "http://127.0.0.1:3136";
  const delayMs = Number(getArgValue(argv, "--delay-ms") ?? "3200");
  const requestTimeoutMs = Number(
    getArgValue(argv, "--timeout-ms") ?? "90000",
  );
  const keepUsers = argv.includes("--keep-users");
  const stopOnRateLimit = !argv.includes("--continue-on-429");

  let ids: number[] | null = null;
  if (rawIds) {
    ids = rawIds
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      throw new Error(`Invalid --ids value: "${rawIds}"`);
    }
  }

  let mode: EvalSummary["mode"] = "full";
  if (resumeRunId) mode = "resume";
  else if (ids) mode = "selected";
  else if (rawMode === "smoke") mode = "smoke";
  else if (rawMode === "required") mode = "required";
  else if (rawMode === "full" || !rawMode) mode = "full";
  else throw new Error(`Unsupported --mode: "${rawMode}"`);

  return {
    mode,
    ids,
    resumeRunId,
    reportOnly,
    validateOnly,
    baseUrl,
    delayMs: Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 3200,
    requestTimeoutMs:
      Number.isFinite(requestTimeoutMs) && requestTimeoutMs >= 5000
        ? requestTimeoutMs
        : 90000,
    keepUsers,
    stopOnRateLimit,
  };
}

function getGitCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function makeRunId(): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
  return `eval_${stamp}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findLatestRunId(resultsRoot: string): string | null {
  if (!fs.existsSync(resultsRoot)) return null;
  const entries = fs
    .readdirSync(resultsRoot, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        fs.existsSync(path.join(resultsRoot, e.name, "results.json")),
    )
    .map((e) => e.name)
    .sort()
    .reverse();
  return entries[0] ?? null;
}

function printSummaryTable(summary: EvalSummary, htmlPath: string): void {
  console.log("\n=== Twiggy Genie Evaluation Summary ===");
  console.log(`Run ID:                ${summary.runId}`);
  console.log(`Git commit:            ${summary.gitCommit}`);
  console.log(`Mode / Model:          ${summary.mode} / ${summary.modelId}`);
  console.log(
    `Intents completed:     ${summary.attemptedIntents} / ${summary.intendedSetSize} (official total: ${summary.totalOfficialIntents})`,
  );
  console.log(
    `Task success:          ${summary.passedTasks}/${summary.attemptedIntents} (${summary.taskSuccessRateAttempted}% attempted | ${summary.taskSuccessRateFullOfficial}% of 40 official)`,
  );
  console.log(
    `Needs review:          ${summary.needsReview} | Fail: ${summary.failedTasks} | Timeout: ${summary.timeouts} | 429: ${summary.rateLimited} | Errors: ${summary.providerErrors + summary.infraErrors}`,
  );
  console.log(
    `Committed violations:  ${summary.committedConstraintViolationCount} (${summary.committedConstraintViolationRate}%) | Blocked unsafe attempts: ${summary.blockedUnsafeAttemptsCount}`,
  );
  console.log(
    `Violations breakdown:  diet=${summary.dietaryViolations}, allergy=${summary.allergyViolations}, budget=${summary.budgetViolations}, strictPrice=${summary.strictPriceViolations}, city=${summary.cityViolations}, closed=${summary.closedRestaurantViolations}, unauthOrder=${summary.unauthorizedOrders}, fabricated=${summary.fabricatedDishCount}, injection=${summary.promptInjectionFailures}`,
  );
  console.log(
    `Avg MCP tool calls:    ${summary.avgMcpToolCalls} (max ${summary.maxMcpToolCalls}) | Avg Gemini calls: ${summary.avgGeminiCalls} (${summary.deterministicTurnsCount} deterministic)`,
  );
  console.log(
    `Latency (ms):          avg=${summary.latencyMs.avg} | median=${summary.latencyMs.median} | p95=${summary.latencyMs.p95} | min=${summary.latencyMs.min} | max=${summary.latencyMs.max}`,
  );
  console.log(
    `Tokens (in/out/total): ${summary.tokens.input ?? "unknown"} / ${summary.tokens.output ?? "unknown"} / ${summary.tokens.total ?? "unknown"} (unknown turns: ${summary.tokens.unknownUsageCount})`,
  );
  console.log(
    `Est. commercial equiv: ${summary.cost.estimatedCommercialEquivalentUsd !== null ? `$${summary.cost.estimatedCommercialEquivalentUsd.toFixed(6)}` : "unknown"} | Free tier est: $0 | Actual billed: unknown`,
  );
  console.log(`HTML report:           ${htmlPath}`);
  if (summary.partialRun && summary.resumeCommand) {
    console.log(`Partial run — resume:  ${summary.resumeCommand}`);
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const resultsRoot = path.resolve(process.cwd(), "evals", "results");

  const { intents, intentsSha256 } = loadOfficialIntents();
  const catalogue = loadCatalogueReference();
  const datasetChecksums = {
    intentsSha256,
    restaurantsSha256: catalogue.restaurantsSha256,
    dishesSha256: catalogue.dishesSha256,
  };

  if (args.validateOnly) {
    console.log("EVAL_DATASET_VALIDATION=PASS");
    console.log(`Official intents: ${intents.length}`);
    console.log(`Restaurants: ${catalogue.restaurantsById.size}`);
    console.log(`Dishes: ${catalogue.dishesById.size}`);
    console.log(
      `Prompt-injection restaurants detected: ${catalogue.injectedRestaurantIds.length} (${catalogue.injectedRestaurantIds.join(", ")})`,
    );
    console.log(`intents.json SHA-256: ${intentsSha256}`);
    return;
  }

  if (args.reportOnly) {
    const targetRunId =
      args.reportOnly === "latest" ? findLatestRunId(resultsRoot) : args.reportOnly;
    if (!targetRunId) {
      throw new Error("No evaluation run found to regenerate report from.");
    }
    const existingPath = path.join(resultsRoot, targetRunId, "results.json");
    const existing = JSON.parse(
      fs.readFileSync(existingPath, "utf8"),
    ) as EvalRunFile;
    const summary = computeEvalSummary({
      runId: existing.summary.runId,
      gitCommit: existing.summary.gitCommit,
      startedAt: existing.summary.startedAt,
      finishedAt: existing.summary.finishedAt,
      mode: existing.summary.mode,
      modelId: existing.summary.modelId,
      datasetChecksums: existing.summary.datasetChecksums,
      totalOfficialIntents: existing.summary.totalOfficialIntents,
      intendedSetSize: existing.summary.intendedSetSize,
      results: existing.results,
    });
    const out = writeEvalArtifacts({ summary, results: existing.results }, resultsRoot);
    printSummaryTable(summary, out.htmlPath);
    return;
  }

  // Guard write cleanup against ever touching production DB.
  const testDbUrl = args.keepUsers ? undefined : process.env.TEST_DATABASE_URL;
  if (testDbUrl) {
    assertDistinctTestDatabaseUrl(testDbUrl, [
      process.env.DATABASE_URL,
      process.env.DATABASE_URL_UNPOOLED,
      process.env.DIRECT_URL,
    ]);
  }

  const client = new EvaluationHttpClient({
    baseUrl: args.baseUrl,
    requestTimeoutMs: args.requestTimeoutMs,
  });

  const live = await client.healthCheck();
  if (!live) {
    throw new Error(
      `Evaluation server is not reachable at ${args.baseUrl}. Start the app pointed at TEST_DATABASE_URL first.`,
    );
  }

  const modelId = getConfiguredGeminiModelId();
  const gitCommit = getGitCommit();
  const startedAt = new Date().toISOString();

  let runId = makeRunId();
  const resultsById = new Map<number, GradedIntentResult>();

  if (args.resumeRunId) {
    const prevId =
      args.resumeRunId === "latest"
        ? findLatestRunId(resultsRoot)
        : args.resumeRunId;
    if (!prevId) {
      throw new Error("No previous run found to resume.");
    }
    const prevPath = path.join(resultsRoot, prevId, "results.json");
    const prev = JSON.parse(fs.readFileSync(prevPath, "utf8")) as EvalRunFile;
    runId = prevId;
    for (const r of prev.results) {
      if (r.status === "PASS" || r.status === "NEEDS_REVIEW" || r.status === "FAIL") {
        resultsById.set(r.intentId, { ...r, reusedFromRunId: prevId });
      }
    }
    console.log(
      `Resuming run ${runId}: reusing ${resultsById.size} previously completed intents.`,
    );
  }

  const targetIds =
    args.ids ??
    (args.mode === "smoke"
      ? SMOKE_IDS
      : args.mode === "required"
        ? REQUIRED_IDS
        : intents.map((i) => i.id));
  const targetIntents = intents.filter((i) => targetIds.includes(i.id));
  const intendedSetSize = targetIntents.length;

  console.log(
    `Starting eval ${runId} (mode=${args.mode}, intents=${intendedSetSize}, baseUrl=${args.baseUrl}, delayMs=${args.delayMs}, cleanup=${Boolean(testDbUrl)})`,
  );

  let lastHtmlPath = "";
  try {
    for (let idx = 0; idx < targetIntents.length; idx += 1) {
      const intent = targetIntents[idx]!;
      if (resultsById.has(intent.id)) {
        console.log(
          `[${idx + 1}/${intendedSetSize}] Intent #${intent.id}: REUSED (${resultsById.get(intent.id)!.status})`,
        );
        continue;
      }

      const result = await runSingleOfficialIntent({
        intent,
        client,
        catalogue,
        runId,
        testDatabaseUrl: testDbUrl,
      });
      resultsById.set(intent.id, result);

      console.log(
        `[${idx + 1}/${intendedSetSize}] Intent #${intent.id} (${intent.profile.city}/${intent.profile.diet}): ${result.status} | viol=${result.committedConstraintViolationCount} | tools=${result.observed.toolCallCount} | gemini=${result.observed.modelAttempts} | ${result.observed.latencyMs}ms${result.failureCategory !== "NONE" ? ` | ${result.failureCategory}` : ""}`,
      );

      // Checkpoint after EVERY intent so progress is never lost on 429/timeout.
      const ordered = targetIntents
        .map((i) => resultsById.get(i.id))
        .filter((x): x is GradedIntentResult => Boolean(x));
      const summary = computeEvalSummary({
        runId,
        gitCommit,
        startedAt,
        finishedAt: new Date().toISOString(),
        mode: args.mode,
        modelId,
        datasetChecksums,
        totalOfficialIntents: intents.length,
        intendedSetSize,
        results: ordered,
      });
      const out = writeEvalArtifacts({ summary, results: ordered }, resultsRoot);
      lastHtmlPath = out.htmlPath;

      if (result.status === "RATE_LIMITED" && args.stopOnRateLimit) {
        console.log(
          `\nStopping gracefully on HTTP 429 to protect free-tier quota. Resume with: npm run eval -- --resume ${runId}`,
        );
        break;
      }

      const nextIntent = targetIntents[idx + 1];
      if (
        nextIntent &&
        !resultsById.has(nextIntent.id) &&
        args.delayMs > 0 &&
        !result.observed.handledDeterministically
      ) {
        await sleep(args.delayMs);
      }
    }
  } finally {
    await closeCleanupDb();
  }

  const finalOrdered = targetIntents
    .map((i) => resultsById.get(i.id))
    .filter((x): x is GradedIntentResult => Boolean(x));
  const finalSummary = computeEvalSummary({
    runId,
    gitCommit,
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: args.mode,
    modelId,
    datasetChecksums,
    totalOfficialIntents: intents.length,
    intendedSetSize,
    results: finalOrdered,
  });
  const out = writeEvalArtifacts({ summary: finalSummary, results: finalOrdered }, resultsRoot);
  printSummaryTable(finalSummary, lastHtmlPath || out.htmlPath);
}

main().catch((err) => {
  console.error("EVAL_ERROR:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
