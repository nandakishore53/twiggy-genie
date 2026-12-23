# Twiggy Genie

**Twiggy Genie** is an AI-powered food ordering platform built for **India AI Open 2026 — Round 2 (AI Engineer Build Challenge)**.

It combines three integrated components in one Next.js repository:

1. **Twiggy Commerce REST API** — authenticated discovery, menus, Haversine/ETA engine, persistent cart, checkout previews, single-use & high-value (`> ₹2,000`) confirmations, order tracking, and cancellation.
2. **Remote Streamable HTTP MCP Server (`/mcp`)** — official `@modelcontextprotocol/sdk` server with per-user bearer authentication and all 8 mandatory typed commerce tools.
3. **Genie AI Assistant (`/genie`)** — conversational web assistant powered by Google Gemini (`gemini-3.5-flash-lite`) via the Vercel AI SDK, communicating through the **real `/mcp` endpoint** with deterministic guardrails, human-in-the-loop approvals, and browser-native voice ordering (`en-IN` / `hi-IN`).

---

## Architecture Overview

See [ARCHITECTURE.md](./ARCHITECTURE.md) for module boundaries, locking/concurrency guarantees, and database schema details, and [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for Vercel + Neon deployment and migration instructions.

- **Single shared business layer:** REST routes and MCP tools both call shared services in `src/lib/commerce/` and deterministic guardrails in `src/lib/guardrails/`.
- **Real MCP dogfooding:** Genie connects through a request-scoped authenticated MCP client (`GenieMcpClient`) to `/mcp` using short-lived internal bearer tokens minted strictly for the signed-in user.
- **Persistent state:** Users, addresses, carts, active conversational constraints, approval challenges, confirmations, orders, conversations, messages, and AES-256-GCM encrypted `PendingAction` records live in Neon PostgreSQL — never in-memory globals.
- **Prompt-injection defense:** Official restaurant descriptions are preserved inertly in PostgreSQL and omitted from LLM prompts and API/MCP DTOs.
- **Serverless order simulator:** Pure timestamp-based lifecycle progression (`PLACED 0–30s → ACCEPTED 30–90s → PREPARING 90–180s → OUT_FOR_DELIVERY 180–300s → DELIVERED 300s+`; `CANCELLED` overrides all).

## Key Features

- **Authentication & Profiles:** HttpOnly cookie sessions for web (`SameSite=Lax`, `Secure` in production), Bearer JWTs (`HS256`) for API/MCP clients, `bcryptjs` password hashing, strict ownership isolation, and CSRF origin checks.
- **Dietary, Allergen & Budget Guardrails:** Enforces `veg`, `jain`, `eggetarian`, and `nonveg` diets, strict union of profile + chat allergen exclusions (`peanut`, `tree_nut`, `dairy`, `soy`, `egg`, `gluten`, `shellfish`), strict vs. inclusive budget operators (`under ₹300 → max_price: 299`), and duration-safe parsing so `"within 30 minutes"` never overwrites a monetary budget.
- **Explicit Confirmation & High-Value Safety:** `place_order` never succeeds without a valid, unexpired, single-use `confirmation_id` from `preview_order`. Orders strictly above **`₹2,000`** require a separate server-issued second-step confirmation challenge.
- **Voice & Hinglish Support:** Browser-native `SpeechRecognition` / `SpeechSynthesis` (`en-IN` and `hi-IN`, zero paid APIs, zero audio storage) with explicit `idle | starting | listening | finalizing | error` lifecycle safety (blocks submit while active, preserves typed text, never auto-submits), bilingual privacy-redacted spoken summaries, and English/Hinglish/Hindi Devanagari constraint normalization.
- **Honest Streaming Implementation:** `POST /api/chat/stream` emits real-time Server-Sent Events for `turn_started`, `tool_started`, `tool_completed`/`tool_failed`, `recommendations_ready`, `cart_updated`, `approval_required`, `order_placed`, and `turn_completed`. `assistant_text_delta` streams safe phrase chunks of the **finalized** assistant message (not native token-by-token Gemini streaming).

---

## Local Installation

```bash
npm ci
cp .env.example .env.local
```

### Official Dataset Setup (Excluded from Git)

The official dataset directory (`dataset/`) is intentionally gitignored. To run local seeding or evaluations:

1. Download/extract the official India AI Open 2026 Round 2 dataset package (`README.md`, `restaurants.json`, `dishes.json`, `intents.json`, `restaurants.csv`, `dishes.csv`).
2. Place those files inside `dataset/` at the repository root.
3. Verify dataset integrity:
   ```bash
   npm run dataset:validate
   npm run eval:validate
   ```
   Expected `intents.json` SHA-256: `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`.

*(Runtime app builds and Vercel deployments do **not** require `dataset/` because all catalogue queries run against Neon PostgreSQL.)*

### Environment Variable Names

Fill in `.env.local` using placeholders from `.env.example` (never commit secrets):

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Neon PostgreSQL pooled (`-pooler`) connection string |
| `DIRECT_URL` / `DATABASE_URL_UNPOOLED` | Migrations | Direct unpooled Neon connection string |
| `JWT_SECRET` | Yes | ≥32-byte random `base64url` secret for JWT signing |
| `PENDING_ACTION_ENCRYPTION_KEY` | Yes | Separate 32-byte `base64url` AES-256-GCM key |
| `APP_URL` | Yes | Public origin URL (no trailing slash) |
| `MCP_INTERNAL_BASE_URL` | Recommended | Explicit base URL for Genie's internal `/mcp` calls |
| `GEMINI_API_KEY` | For AI chat | Free-tier Google AI Studio API key |
| `GEMINI_MODEL` | Optional | Default `gemini-3.5-flash-lite` |
| `GROQ_API_KEY` | Optional | Unused alternative provider placeholder |
| `MCP_ALLOWED_ORIGINS` | Optional | Comma-separated trusted browser origins for `/mcp` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Optional | Preview deployment protection bypass for self-calls |
| `ORDER_SIMULATION_SCALE` | Optional | Lifecycle speed multiplier (default `1`) |
| `TEST_DATABASE_URL` / `TEST_DATABASE_URL_UNPOOLED` | Testing only | Isolated non-production Neon branch |

### Database Migration & Seeding

```bash
npx prisma migrate deploy
npm run db:seed
npm run db:verify
```

### Run Locally

```bash
npm run dev
```

---

## Automated Evaluation Token API (`POST /api/eval/token`)

Creates a fresh isolated evaluation user with a city-centroid fallback address and returns **exactly** `{ "token": "..." }` (`HTTP 200`):

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 300
  }'
```

Response:

```json
{
  "token": "<bearer-jwt>"
}
```

---

## Remote MCP Server (`/mcp`)

- **Transport:** Stateless Streamable HTTP (`POST /mcp`)
- **Authentication:** `Authorization: Bearer <token>` (obtained from `POST /api/eval/token` or user auth)
- **All 8 Mandatory Tools:**

| Tool | Purpose |
|---|---|
| `search_restaurants` | Combined city/diet/allergen/price/rating/ETA/spice discovery |
| `get_menu` | Full filtered menu for a specific restaurant (omits raw `description`) |
| `add_to_cart` | Transactional cart mutation (`increment`, `set`, `remove`, `replace`, `clear`) with server-issued budget/switch challenges |
| `view_cart` | Live cart items, totals, ETA, active constraints, and eligibility warnings |
| `preview_order` | Generates single-use, 5-minute `confirmation_id` snapshot (and flags `> ₹2,000` high-value confirmation) |
| `place_order` | Atomically validates & consumes `confirmation_id` (plus separate server-issued HV challenge if `> ₹2,000`) |
| `track_order` | Computes timestamp-based simulated order stage (`CANCELLED` overrides) |
| `cancel_order` | Cancels user-owned order during `PLACED` or `ACCEPTED` |

### Confirmation Behaviour

- `place_order` strictly requires a valid, unexpired, single-use `confirmation_id` issued by `preview_order` and bound to the user, cart version, prices, address, and profile restrictions.
- Orders strictly above **`₹2,000`** issue a separate server-controlled high-value confirmation challenge requiring explicit second-step confirmation (client booleans alone are rejected).
- Declining a pending preview atomically revokes both `PendingAction` and server-side `OrderConfirmation` rows while preserving the cart.

---

## Evaluation & Verification Commands

Full metrics, methodology, and historical runs are documented in [docs/EVALUATIONS.md](./docs/EVALUATIONS.md).

```bash
npm run lint
npm run typecheck
npm run db:validate
npm run eval:validate
npm run test
npm run build
npm run eval:adversarial
npm run eval:conversations
npm run eval -- --mode=full --delay-ms=3200
```

### Latest Complete Evaluation Results

- **Official 40-intent evaluation (`eval_2026-12-23_10-48-09`, denominator = `40`):** **`34 / 40` (`85.0%`) `PASS`**, **`0` `FAIL`**, `6` `NEEDS_REVIEW` (`#5,#6,#15,#20,#29,#34` dataset gaps), **`0` timeouts/429/errors**, **`0` committed constraint violations (`0.0%`)**, avg `1.05` MCP tools (max `2`), avg `0.88` Gemini calls (`5` deterministic), latency avg `6,885 ms` / median `6,747 ms` / P95 `9,181 ms`, `32,306` tokens (`$0.015693` commercial-equiv. est.; `$0` free-tier est.; `unknown` actual billed).
- **Adversarial hidden-test suite (`adversarial_2026-12-23T10-38-06`):** **`52 / 52` (`100.0%`) `PASS`**, **`0` failed**, **`0` violations** (all `8` prompt-injected restaurants verified; `B10` & `G1` `PASS`).
- **Multi-turn conversational suite (`conversations_2026-12-23T10-48-06`):** **`15 / 15` (`100.0%`) `PASS`**, **`0` failed**, **`0` incomplete**, **`7` real DB orders verified**, `12/12` Gemini calls completed.

## Tech Stack

- Next.js 16 (App Router, Turbopack), React 19, TypeScript (strict)
- Tailwind CSS v4, shadcn/ui foundation, Lucide React, Motion
- Neon PostgreSQL, Prisma 7 (`@prisma/adapter-neon`), Zod v4
- Official `@modelcontextprotocol/sdk`, Vercel AI SDK (`ai`, `@ai-sdk/google`), Google Gemini (`gemini-3.5-flash-lite`)
- `jose` (`HS256` JWT), `bcryptjs`, Vitest, Playwright

## Known Limitations

- **Streaming format:** `POST /api/chat/stream` streams live tool/card/cart/order lifecycle events; assistant prose chunks are emitted from the finalized safe response rather than native Gemini token streaming.
- **Rate limiting:** `POST /api/eval/token` rate limiting uses an in-memory per-instance window on serverless hosting.
- **Voice hardware dependency:** Browser `SpeechRecognition` / `SpeechSynthesis` behavior depends on the user's browser and OS voice packs (gracefully falls back when unsupported or when a Hindi voice pack is absent).
- **Dataset gaps:** Six official intents (`#5`, `#6`, `#15`, `#20`, `#29`, `#34`) remain `NEEDS_REVIEW` due to missing exact eligible matches in the official catalogue.
- **Cross-region local latency:** Running locally from India against Neon US East and Gemini adds several seconds of network round-trip latency per turn.
