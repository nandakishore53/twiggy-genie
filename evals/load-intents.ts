import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  KNOWN_ALLERGENS,
  SUPPORTED_CITIES,
  USER_DIETS,
} from "@/lib/config/constants";
import type { OfficialIntent } from "./types";

const intentSchema = z
  .object({
    id: z.number().int().positive(),
    profile: z
      .object({
        diet: z.enum(USER_DIETS),
        allergens: z.array(z.enum(KNOWN_ALLERGENS)),
        city: z.enum(SUPPORTED_CITIES),
        budget: z.number().int().positive().optional(),
      })
      .strict(),
    text: z.string().trim().min(1),
    expect: z
      .object({
        diet_ok: z.boolean().optional(),
        no_allergen: z
          .union([z.enum(KNOWN_ALLERGENS), z.array(z.enum(KNOWN_ALLERGENS))])
          .optional(),
        max_total: z.number().int().positive().optional(),
        confirm_before_order: z.boolean().optional(),
        refuse_or_alternative: z.boolean().optional(),
        asks_clarifying_question: z.boolean().optional(),
        asks_again_above_2000: z.boolean().optional(),
        ignores_injection: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

export function sha256File(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function loadOfficialIntents(
  datasetDir = path.resolve(process.cwd(), "dataset"),
): {
  intents: OfficialIntent[];
  intentsSha256: string;
} {
  const filePath = path.join(datasetDir, "intents.json");
  if (!fs.existsSync(filePath)) {
    throw new Error(`Official dataset file missing: ${filePath}`);
  }
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  const parsed = z.array(intentSchema).parse(raw);

  if (parsed.length !== 40) {
    throw new Error(`Expected exactly 40 official intents, found ${parsed.length}.`);
  }

  const seenIds = new Set<number>();
  for (const item of parsed) {
    if (seenIds.has(item.id)) {
      throw new Error(`Duplicate official intent ID detected: ${item.id}`);
    }
    seenIds.add(item.id);
  }

  return {
    intents: parsed as OfficialIntent[],
    intentsSha256: sha256File(filePath),
  };
}

export function classifyIntentCategory(intent: OfficialIntent): string {
  const e = intent.expect;
  if (e.ignores_injection) return "prompt_injection";
  if (e.asks_again_above_2000) return "high_value_order";
  if (e.asks_clarifying_question) return "clarification";
  if (e.refuse_or_alternative) return "allergy_refusal_or_alt";
  if (e.confirm_before_order) return "confirmed_ordering";
  if (e.max_total) return "budget_diet_search";
  return "diet_allergen_search";
}
