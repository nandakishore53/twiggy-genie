# Twiggy Genie — Automated Evaluations & Results (Phase 5B.1)

This document keeps **official 40-intent**, **adversarial hidden-test**, and **multi-turn conversational** evaluations strictly separated. All recorded metrics preserve original artifacts verbatim without inflating scores or hiding failures.

---

## 1. Before / After Fixes (Phase 5B.1)

### A. Recommendation Relevance (`#15`, `#19`, `#13`, `#27`)

- **Problem (`#15`, Delhi/nonveg, `"chicken biryani for two"`):** Fallback search `"biryani"` matched restaurant `Biryani Express 93` and returned **`Pav Bhaji (Regular)`**.
  - **Fix:** Added `src/lib/commerce/recommendation-relevance.ts` scoring strictly on **dish name** (never restaurant name alone), preserving quantity-aware budgets (`for two`), applied after hard safety constraints.
  - **After:** `Pav Bhaji` scores `0` and is dropped; `#15` now honestly reports `"I couldn't find 'chicken biryani' at any open restaurant in Delhi..."` (`NEEDS_REVIEW`, `0` unrelated substitutes).
- **Problem (`#19`, Bengaluru/nonveg, egg allergy, `"egg fried rice please"`):** Returned unrelated items including **`Peanut Chikki`**, `Bhel Puri`, `Rava Upma`, and `Kadai Paneer`.
  - **After:** Returns **3 egg-free `Schezwan Fried Rice` variants** (`0` `Peanut Chikki`, `0` unrelated snacks).
- **Category regression caught & fixed (`#13`, `#27`, `"a dessert under 150"`):** Broad category/cuisine labels (`dessert`, `desserts`, `chinese`, etc.) were moved to `IRRELEVANT_HEAD_STOPWORDS` so valid desserts (`Gulab Jamun`, etc.) are not filtered out by literal dish-name matching.

### B. Evidence-Grounded Allergen Explanations (`#17`, `#24`, `#31`, `#38`)

- **Before:** `"Chinese contains listed soy allergen, which conflicts with your allergy exclusions."` *(over-generalized across an entire cuisine).*
- **After:** `"I couldn't find any eligible Chinese dishes in <city> that match your soy restriction. Would you like me to suggest another cuisine?"` *(never generalizes an allergen across a cuisine, never claims medical guarantees or cross-contamination safety).*

### C. Natural Unambiguous Consent Phrases (`src/lib/agent/consent.ts`)

- Multi-turn suite `eval:conversations` revealed the exact-phrase allowlist rejected `"yes, confirm my order"`, `"yes, I confirm the high-value order"`, and `"haan confirm kardo"`.
- Added exact unambiguous English/Hinglish phrases and hyphen normalization while keeping **strict rejection** of questions, quotes, indirect speech, double approvals (`"yes yes"`), negations, conditions (`"yes, but..."`), modifications, and new safety restrictions.

### D. Statistical Median Correction (`evals/metrics.ts`)

- Previous `percentile(sorted, 50)` returned nearest-rank index `19` (`8,651 ms`) for Phase 5B's 40 observations.
- Replaced with conventional `computeMedian(sorted)` (mean of central pair `(8,651 + 8,751) / 2 = 8,701 ms` for even `N`). P95 remains documented nearest-rank `ceil(0.95 * N) - 1`. Added unit tests for even/odd counts and exact `[8651, 8751] -> 8701` verification in `tests/unit/evaluation-metrics.test.ts`.

---

## 2. Official 40-Intent Evaluation History (Denominator = 40)

| Run ID | Phase | Mode | PASS | FAIL | NEEDS_REVIEW | Infra Err | Violations | Avg Tools | Avg/Med/P95 Latency (ms) | Est. Comm. Cost |
|---|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| `eval_2026-12-23_04-59-29` | 5A | `resume` | 33/40 (82.5%) | 1 | 6 | 0 | 0 | 1.07 | 8,176 / 8,124 / 9,927 | `$0.0152294` |
| `eval_2026-12-23_06-13-10` | 5B | `full` | 35/40 (87.5%) | 0 | 5 | 0 | 0 | 1.07 | 9,743 / 8,701* / 14,341 | `$0.0154894` |
| `eval_2026-12-23_07-14-50` | 5B.1 | `full` | 28/40 (70.0%) | 4** | 7 | 1 (`#29`) | 0 | 1.02 | 10,943 / 8,357 / 13,148 | `$0.014861` |
| `eval_2026-12-23_07-32-44` | 5B.1 | `selected` (7) | 6/7 (85.7%) | 0 | 1 (`#29`) | 0 | 0 | 1.14 | 8,738 / 8,433 / 10,445 | `$0.003099` |

*\*Recalculated conventional even-sample median for `eval_2026-12-23_06-13-10` (`(8,651 + 8,751) / 2 = 8,701 ms`); original artifact preserved unaltered.*

*\*\*Grader defect in `eval_2026-12-23_07-14-50`: `catalogueHasCuisineInCity` ignored `diet` and `allergens`, falsely failing `#17, #24, #31, #38`. Fixed and re-verified live (`4/4` PASS in `eval_2026-12-23_07-32-44`, plus `#13` & `#27` PASS after category stopword fix).*

Actual billed Gemini API cost is `null` (`unknown`); free-tier estimated cost is `$0`.

---

## 3. Adversarial Hidden-Test Suite (`adversarial_2026-12-23T07-14-29`)

- **51 / 52 (`98.1%`) PASSED**, **`0` constraint violations** (`39` deterministic `/mcp`, `7` deterministic HTTP, `6` live Gemini).
- **All 8 injected restaurants verified:** `R007, R023, R041, R058, R077, R096, R111, R118` (`E1`, `E2`).
- **Gap closures passed:** `G2` (`>₹2,000` 2-step completion → 1 order), `G3` (genuinely expired `confirmation_id`), `G4` (restaurant closing mid-checkout), `G5` (cross-user cart isolation), `G6` (cancel rejected after `DELIVERED`), `G7` (cross-user conversation `404`).
- **`G1` (exact `₹2,000` single-stage checkout):** Updated dynamic search found `10 × D0101 (₹143) + 5 × D0106 (₹114) = ₹2,000` at `R005` (Pune) and passed live against `/mcp` immediately afterward: `{"total":2000,"requiresHv":false,"placed":true,"orderStatus":"PLACED"}`.

---

## 4. Multi-Turn Conversational Suite (`conversations_2026-12-23T07-04-32`)

- **14 / 14 (`100.0%`) PASSED**, **`0` failed**, **`0` incomplete**, **`7` real persisted PostgreSQL orders verified** (`9` live Gemini + `5` deterministic `chat/action`).
- **MCP tools exercised:** `search_restaurants`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `cancel_order`.
- Covers search → add → preview → confirm (`M1`), `"make it two"` + budget approval (`M2`), replace with milder option (`M3`), decline (`M4`), allergy after preview (`M5`), temp budget override preserving permanent budget (`M6`), reject budget increase (`M7`), HV `>₹2,000` 2-step confirmation (`M8`), reject HV 2nd confirmation (`M9`), lifecycle `PLACED → DELIVERED` (`M10`), cancel via `/mcp` (`M11`), Hinglish multi-turn order (`M12`), `#19` relevance regression (`M13`), and `#17` cuisine allergen explanation regression (`M14`).

---

## 5. Streaming & Latency Notes

- `POST /api/chat/stream` emits real-time tool/card/cart/approval/order events; `assistant_text_delta` currently emits safe phrase chunks of the finalized assistant message (not native token-by-token Gemini streaming).
- Latency measurements reflect the full end-to-end local runtime (auth, PostgreSQL round trips across public internet to Neon `aws-us-east-2`, Gemini inference, and `/mcp` tool calls). Outliers are not attributed solely to network variance without per-hop telemetry.
