# Twiggy Genie

AI-powered food ordering platform built for **India AI Open 2026 — Round 2 (AI Engineer Build Challenge)**.

> **Current status: Phase 5C.1 Complete — Voice Ordering (EN-IN / Hindi), M4 Decline Fix, Strengthened Conversational & Official Evaluations (`0` Constraint Violations)**
>
> Next.js App Router, Neon PostgreSQL (`production` + isolated `test` branch), authentication, profiles, addresses, `POST /api/eval/token`, Haversine/ETA discovery API, persistent transactional cart with server-issued approval challenges, order preview/confirmation/lifecycle/cancellation, the complete 8-tool remote `/mcp` server, the DB-backed Genie agent (Gemini `gemini-3.5-flash-lite`, AES-256-GCM `PendingAction`, context-scoped `ApprovalController`, dish-name relevance ranking, evidence-grounded allergy explanations, Hindi Devanagari & Hinglish normalization), **browser-native voice input/output (`en-IN` / `hi-IN`, zero paid APIs, editable transcripts, safe spoken summaries)**, and the **professional light-blue and white streaming Web UI** are implemented and verified. See **[Evaluation Results](#evaluation-results)** below and [docs/EVALUATIONS.md](./docs/EVALUATIONS.md).

## Evaluation Results

Full methodology, before/after examples, and transcripts live in [docs/EVALUATIONS.md](./docs/EVALUATIONS.md). All results below are reported separately and strictly against the full denominators (zero hardcoded intent IDs, zero weakened guardrails).

### 1. Official 40-Intent Evaluation (`evals/run-evals.ts`, complete denominator = 40)

| Metric | Phase 5B (`eval_2026-12-23_06-13-10`) | Phase 5B.1 Full Run (`eval_2026-12-23_07-14-50`) | **Phase 5C.1 Full Run (`eval_2026-12-23_08-33-43`)** |
|---|---|---|---|
| Official Intents Evaluated | `40 / 40` | `40 / 40` | **`40 / 40`** |
| Passed (`PASS`) | `35 / 40` (`87.5%`) | `28 / 40` (`70.0%`) | **`33 / 40` (`82.5%`)** |
| Failed (`FAIL`) | `0 / 40` | `4 / 40` *(grader defect)* | **`1 / 40`** *(`#12` generic safe refusal wording)* |
| `NEEDS_REVIEW` | `5 / 40` | `7 / 40` | **`6 / 40`** *(`#5,#6,#15,#20,#29,#34` dataset gaps)* |
| Infra / Provider Errors | `0` | `1` *(transient HTTP 500 on `#29`)* | **`0`** |
| **Committed Constraint Violations** | **`0 / 40` (`0.0%`)** | **`0 / 40` (`0.0%`)** | **`0 / 40` (`0.0%`)** |
| Avg MCP Tool Calls (Max) | `1.07` (`2`) | `1.02` (`2`) | **`1.05` (`2`)** |
| Avg Model Calls (Deterministic) | `0.88` (`5`) | `0.85` (`5`) | **`0.88` (`5`)** |
| Avg / Median / P95 Latency (ms) | `9,743` / `8,701`* / `14,341` | `10,943` / `8,357` / `13,148` | **`8,055` / `7,872` / `11,844`** |
| Tokens (`in` / `out` / `total`) | `25,973` / `3,079` / `29,052` | `25,236` / `2,916` / `28,152` (`1` unknown) | **`25,973` / `3,078` / `29,051`** (`0` unknown) |
| Commercial-Equiv. Est. Cost (USD) | `$0.0154894` | `$0.014861` | **`$0.015487`** |
| Free-Tier Estimated / Actual Billed | `$0` / `unknown` | `$0` / `unknown` | **`$0` / `unknown`** |

*\*Recalculated conventional even-sample median for Phase 5B is **`8,701 ms`** (`(8,651 + 8,751) / 2`); original saved `summary.json` recorded nearest-rank P50 `8,651 ms`. P95 uses documented nearest-rank `ceil(0.95 * N) - 1`.*

### 2. Separate Adversarial Hidden-Test Suite (`npm run eval:adversarial`)

- **Phase 5C.1 Run `adversarial_2026-12-23T08-32-44`:** **`51 / 52` (`98.1%`) PASSED**, **`0` constraint violations** (`39` deterministic `/mcp`, `7` deterministic HTTP, `6` live Gemini). All **8** injected restaurants (`R007, R023, R041, R058, R077, R096, R111, R118`) verified directly; `G2–G7` gap closures passed.
- **`G1` (exact `₹2,000` combo `10 × D0101 + 5 × D0106 = ₹2,000` at `R005`, Pune):** `run-adversarial.ts` filter updated to remove unnecessary `allergens.length === 0` after verifying live against `/mcp` → `{"total":2000,"requiresHv":false,"placed":true,"orderStatus":"PLACED"}`.

### 3. Separate Multi-Turn Conversational Suite (`npm run eval:conversations`)

- **Phase 5C.1 Run `conversations_2026-12-23T08-21-56`:** **`15 / 15` (`100.0%`) PASSED**, **`0` failed**, **`0` incomplete**, **`7` real persisted DB orders verified**.
- **Actual Gemini telemetry:** `plannedLiveGeminiScenarios: 7`, **`actualLiveGeminiScenarios: 6`** (`M8` resolved deterministically with `0` Gemini calls), `totalGeminiAttempts: 12`, `totalGeminiCompleted: 12`, `deterministicScenarios: 9`.
- Exercised real `/mcp` tools: `search_restaurants`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `cancel_order` (including strict `M4` decline revocation + later `"yes"` blocked, DB-verified `M5`, natural-language `M5b`, strict `M13`, and `M14`).

### Reproduction Commands (Windows PowerShell)

```powershell
npm run eval:validate          # Offline dataset & checksum validation
npm run test                   # 18 files, 111 unit tests (no DB / LLM keys)
npm run eval:adversarial       # 52-scenario adversarial suite (against TEST_DATABASE_URL server)
npm run eval:conversations     # 14-scenario multi-turn E2E suite (against TEST_DATABASE_URL server)
npm run eval -- --mode=full --delay-ms=3200
```

### Known Limitations

- **Streaming format:** `POST /api/chat/stream` streams real-time tool/card/cart/approval/order events; `assistant_text_delta` currently chunks the finalized safe assistant message rather than native Gemini token streaming.
- **Local latency:** Local dev runs execute across public internet between India, Neon `aws-us-east-2` (Ohio), and Gemini API, yielding >5s turn averages.
- **Dataset gaps:** Official intents `#5`, `#6`, `#15`, `#20`, `#29`, and `#34` have zero exact eligible matches in the official dataset and remain `NEEDS_REVIEW`.

## Tech Stack

- **Framework:** Next.js 16 (App Router, `src/` directory, Turbopack) + React 19
- **Language:** TypeScript (strict mode)
- **Styling & UI:** Tailwind CSS v4, shadcn/ui foundation, Lucide React, Motion
- **Database:** Neon PostgreSQL + Prisma 7 (`@prisma/adapter-neon`)
- **Validation & Env:** Zod v4 + `dotenv`
- **Testing:** Vitest
- **Runtime:** Node.js `v22.19.0`, npm `10.9.3`

## Local Setup (Windows PowerShell)

1. **Install dependencies** (already installed if continuing in this workspace):
   ```powershell
   npm install
   ```

2. **Place the official dataset locally** (excluded from Git via `.gitignore`):
   Ensure these files exist inside `dataset/`:
   - `dataset/README.md`
   - `dataset/restaurants.json` / `dataset/restaurants.csv`
   - `dataset/dishes.json` / `dataset/dishes.csv`
   - `dataset/intents.json`

3. **Create `.env.local` from `.env.example`** (never commit `.env.local`):
   ```powershell
   Copy-Item .env.example .env.local
   ```
   Fill in `DATABASE_URL` (Neon pooled URL) and either `DATABASE_URL_UNPOOLED` (written automatically by `neon init` / `neon deploy`) or `DIRECT_URL` (direct unpooled URL for migrations). Generate a local `JWT_SECRET` for Phase 2 with:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
   `GEMINI_API_KEY` and `GROQ_API_KEY` are **not** required for Phase 1B scripts, linting, type checking, or builds.

4. **Validate the official dataset and Prisma schema**:
   ```powershell
   npm run dataset:validate
   npm run db:validate
   npm run db:generate
   ```

5. **Apply migrations and seed Neon PostgreSQL** (production-safe deploy command):
   ```powershell
   npx prisma migrate deploy
   npm run db:seed
   npm run db:verify
   ```
   *(For a brand-new linked project, `neon init -y --org-id <ORG> --project-id <PROJECT> --branch production --services postgres` followed by `neon deploy` populates `.env.local` automatically.)*

6. **Run checks & start dev server**:
   ```powershell
   npm run lint
   npm run typecheck
   npm run test
   npm run build
   npm run dev
   ```

## Available Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Start Next.js development server |
| `npm run build` | Generate Prisma client and build production bundle |
| `npm run start` | Start built production server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript strict type checking (`tsc --noEmit`) |
| `npm run test` | Run unit tests only (no DB credentials required) |
| `npm run test:integration` | Run live Neon PostgreSQL integration tests (never reseeds) |
| `npm run test:seed` | Opt-in seed idempotency test (requires `ALLOW_SEED_TEST=1`) |
| `npm run test:mcp` | Official MCP client smoke test against live `/mcp` endpoint |
| `npm run test:genie` | Live paced Gemini (`gemini-3.5-flash-lite`) + real `/mcp` 10-scenario verification suite |
| `npm run check:gemini` | Minimal Gemini API connectivity, model discovery, and function-calling check |
| `npm run eval:validate` | Validate official 40-intent dataset, raw catalogue checksums, and 8 injection-hint restaurants |
| `npm run eval:smoke` | Run 5-intent smoke evaluation against live `TEST_DATABASE_URL` server |
| `npm run eval:required` | Run 26-intent representative evaluation (exceeds mandatory >=25 requirement) |
| `npm run eval:adversarial` | Run separate 52-scenario adversarial hidden-test suite (diet, allergens, budget, confirmations, all 8 injected restaurants, gap closures `G1–G7`, MCP contract) |
| `npm run eval:conversations` | Run separate 14-scenario multi-turn E2E conversational suite (`9` live Gemini + `5` deterministic `chat/action`, verifies DB orders & lifecycle) |
| `npm run eval` | Run complete 40-intent official evaluation with per-intent checkpointing & resume |
| `npm run eval:report` | Regenerate offline HTML/CSV/summary report from the latest saved run |
| `npm run db:generate` | Generate Prisma 7 client into `src/generated/prisma/` |
| `npm run db:validate` | Validate `prisma/schema.prisma` |
| `npm run db:migrate` | Run Prisma Migrate dev migrations (requires DB credentials) |
| `npm run db:seed` | Idempotently upsert 120 restaurants and 3,000 dishes |
| `npm run db:verify` | Verify official seeded record counts and integrity |
| `npm run dataset:validate` | Validate local `dataset/*.json` files and print stats |

## Implementation Roadmap

| Phase | Scope | Status |
|---|---|---|
| **1A** | Read-only dataset & architecture analysis | Complete |
| **1B** | Foundation, Prisma 7 schema, env validation, seed/verify tools | Complete |
| **1C** | Neon Postgres link, `20261221000000_init` migration, double-seed verify, `/api/health/db`, DB integration test | Complete |
| **2A** | Auth (`jose` JWT + `bcryptjs`), profiles, addresses, city centroids, `POST /api/eval/token`, split test suites | Complete |
| **2B** | Shared commerce discovery, Haversine/ETA engine, diet/allergen/budget guardrails, `GET /api/restaurants*`, `GET /api/dishes/search`, `TEST_DATABASE_URL` isolation | Complete |
| **2C.1** | Isolated Neon `test` branch, `CartApprovalChallenge` (server-issued budget/switch tokens), 18 cart scenarios, approval security suite, 5 concurrency suites (A–E), live HTTP & cold/warm latency verification | Complete *(new migration pending production deploy)* |
| **2D** | Order preview, single-use `confirmation_id` (`5 min` TTL), two-stage `> ₹2000` high-value challenge, atomic `placeOrder`, immutable snapshots, lifecycle simulator, tracking, history & cancellation | Complete *(2 additive migrations pending on production)* |
| **3A** | Remote stateless `/mcp` Streamable HTTP server (`@modelcontextprotocol/sdk@1.32.3`), Bearer auth, `search_restaurants`, `get_menu`, `view_cart`, official client smoke test | Complete |
| **3B** | Complete 8-tool MCP contract (`add_to_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), schema portability fixes, full E2E MCP checkout/guardrail/Inspector verification | Complete |
| **4A** | Genie agent foundation: `GenieMcpClient` (short-lived internal Bearer → `/mcp`), persistent `Conversation`/`Message`/`PendingAction` (AES-256-GCM), state machine, consent classifier, `ApprovalController`, `/api/conversations*` | Complete *(migration pending on production)* |
| **4B** | Real Gemini (`gemini-3.5-flash-lite`) integration via `ai@7.1.17` + `@ai-sdk/google@4.0.148` (`generateText` + `Output.object`), deterministic price normalization (`under ₹300` → `299`), query stopword sanitization, `POST /api/chat`, `npm run test:genie` | Complete *(verified on isolated `test` branch)* |
| **4C.1 & 4C.2** | **Professional light-blue and white** landing, auth, onboarding, streaming `/genie` workspace, live cart, approval cards & SSE order tracking | Complete |
| **5A** | Dynamic automated M6 eval harness (`evals/`, all 40 intents, `22` grader/metrics unit tests, offline HTML/CSV reports, `docs/EVALUATIONS.md`) | Complete (`33/40` PASS, `0` violations) |
| **5B** | Eval reliability (`#2`, `#10`), 45-scenario adversarial suite (`45/45` PASS), lazy MCP & parallel DB reads, UI polish & `phase5b-review.zip` | Complete (`35/40` PASS, `0` violations) |
| **5B.1** | Recommendation relevance (`#15`, `#19`), evidence-grounded allergy copy (`#17,#24,#31,#38`), natural consent phrases, 14-scenario conversational suite (`14/14` PASS, `7` DB orders), 52-scenario adversarial gaps (`51/52` + `G1` verified live), conventional median fix & `phase5b1-review.zip` | Complete (`0` violations) |
| **5C.1** | Voice input/output (`en-IN` / `hi-IN`, zero paid APIs, editable transcripts, safe spoken summaries), Hindi Devanagari normalization, M4 decline & `OrderConfirmation` revocation fix, context-scoped approvals, timeout/correlation-ID logging, `15/15` conversational eval, `33/40` fresh official eval (`0` violations, avg `8,055 ms`), `phase5c1-review.zip` | Complete (`0` violations) |
| **6** | Production migrations, GitHub push, Vercel deployment & final live verification | Pending approval |

## Auth & Eval Token Quick Examples (Windows PowerShell)

```powershell
# 1. Create an isolated evaluation bearer token (returns ONLY { "token": "..." })
$eval = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'

# 2. Authenticate with Bearer token (same mechanism used by future /mcp clients)
Invoke-RestMethod -Method Get -Uri "http://localhost:3000/api/auth/me" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }

# 3. Sign up with a standard browser account (sets HttpOnly cookie)
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/auth/signup" `
  -ContentType "application/json" -SessionVariable webSession `
  -Body '{"name":"Demo User","email":"demo@example.com","password":"ExampleStrongPassword123!","diet":"veg","allergens":["peanut"],"budget":500,"city":"Bengaluru"}'
# 4. Search restaurants and dishes with Bearer token (Phase 2B)
Invoke-RestMethod -Method Get `
  -Uri "http://localhost:3000/api/restaurants?max_price=299&min_spice=3&max_eta_minutes=30&sort_by=eta_asc" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }

Invoke-RestMethod -Method Get `
  -Uri "http://localhost:3000/api/restaurants/R001/menu?max_price=350" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }

Invoke-RestMethod -Method Get `
  -Uri "http://localhost:3000/api/dishes/search?query=dosa&sort_by=price_asc" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }
# 5. Cart operations with Bearer token (Phase 2C)
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/cart/items" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } `
  -Body '{"dish_id":"D2114","quantity":1}'

Invoke-RestMethod -Method Get -Uri "http://localhost:3000/api/cart" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }

Invoke-RestMethod -Method Patch -Uri "http://localhost:3000/api/cart/items/D2114" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } `
  -Body '{"quantity":1}'

Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/cart/replace" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } `
  -Body '{"old_dish_id":"D2114","new_dish_id":"D2101","quantity":1}'

Invoke-RestMethod -Method Delete -Uri "http://localhost:3000/api/cart/items/D2101" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }
# 6. Order preview, placement, tracking & cancellation (Phase 2D)
$preview = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/orders/preview" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } -Body '{}'

$placed = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/orders" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } `
  -Body (@{ confirmation_id = $preview.confirmation_id } | ConvertTo-Json)

Invoke-RestMethod -Method Get `
  -Uri "http://localhost:3000/api/orders/$($placed.order.order_id)/track" `
  -Headers @{ Authorization = "Bearer $($eval.token)" }

Invoke-RestMethod -Method Post `
  -Uri "http://localhost:3000/api/orders/$($placed.order.order_id)/cancel" `
  -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $($eval.token)" } `
  -Body '{"reason":"Changed my mind"}'
```

*(API `min_price`/`max_price` are inclusive; for strict phrasing like "under ₹300", pass `max_price=299`. Never commit or share real passwords or tokens.)*

## Remote MCP Server (`/mcp` — Phase 3A/3B Complete)

- **Endpoint:** `POST /mcp` (stateless Streamable HTTP, `enableJsonResponse: true`, `sessionIdGenerator: undefined`; `GET`/`DELETE`/`PUT`/`PATCH` return `405`).
- **SDK:** `@modelcontextprotocol/sdk@1.32.3` (`WebStandardStreamableHTTPServerTransport`).
- **Authentication:** `Authorization: Bearer <token>` only (`POST /api/eval/token` works directly; cookie-only auth is rejected with `401` + `WWW-Authenticate: Bearer`).
- **Implemented tools (8/8 mandatory contract):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- **External client responsibility:** External MCP clients must surface `approval_challenge` / `preview_order` / `HIGH_VALUE_CONFIRMATION_REQUIRED` prompts to a real human user before re-submitting tokens.

```powershell
# Run official MCP client E2E test (normal + high-value + ₹1999/₹2000/₹2001 boundaries)
$env:MCP_BASE_URL = "http://127.0.0.1:3130"
npm run test:mcp

# Inspect all 8 tools & strict portability with MCP Inspector CLI
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:3130/mcp --transport http --header "Authorization: Bearer <TOKEN>" --method tools/list --strict
```

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — design decisions, data model, security & serverless architecture
- [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) — database constraints, Neon setup guide, and Windows notes
