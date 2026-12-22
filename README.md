# Twiggy Genie

AI-powered food ordering platform built for **India AI Open 2026 — Round 2 (AI Engineer Build Challenge)**.

> **Current status: Phase 4B Complete (Real Gemini AI Integration, Deterministic Price Normalization & Authenticated `POST /api/chat`)**
>
> Next.js App Router foundation, Neon PostgreSQL (`production` + isolated `test` branch), authentication, profiles, addresses, `POST /api/eval/token`, Haversine/ETA discovery API, persistent transactional cart with server-issued approval challenges, order preview/confirmation/lifecycle/cancellation, the complete 8-tool remote `/mcp` server, the DB-backed Genie agent foundation (`GenieMcpClient`, state machine, persistent conversations/memory, AES-256-GCM encrypted `PendingAction`, conservative consent classifier, trusted `ApprovalController`, and `/api/conversations*` routes), and **real Gemini (`gemini-3.5-flash-lite`) semantic planning via Vercel AI SDK (`ai@7.1.17` + `@ai-sdk/google@4.0.148`), deterministic strict-vs-inclusive price normalization (`under ₹300` → `max_price: 299`), search-query adjective sanitization, and authenticated `POST /api/chat`** are implemented and verified. The **professional light-blue and white** streaming Web UI and 40-intent evaluation harness remain **planned for the next phase**.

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
| **4C** | **Professional light-blue and white** streaming Web UI | Planned |
| **5** | Dynamic automated eval harness (all 40 intents) & E2E tests | Planned |
| **6** | Polish, deployment verification, optional bonus features | Planned |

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
