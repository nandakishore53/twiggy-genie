# Development Guide — Twiggy Genie

For production Vercel deployment, live URLs, environment variable tables, and rollback instructions, see [DEPLOYMENT.md](./DEPLOYMENT.md).

## 1. Environment Variables & Neon Setup

Create `.env.local` in the project root by copying `.env.example`:

```powershell
Copy-Item .env.example .env.local
```

### Setting up Neon PostgreSQL (Free Tier)

1. Sign up or log in to [Neon Console](https://console.neon.tech/) (free tier — no billing required).
2. Create a new project (e.g., `twiggy-genie`), choose a nearby region (such as AWS Singapore `ap-southeast-1` for low latency from India).
3. Copy **two** connection strings from the project's **Connection Details** panel:
   - **Pooled connection string** (hostname contains `-pooler`) → paste into `DATABASE_URL` in `.env.local`.
   - **Direct connection string** (no `-pooler`) → paste into `DIRECT_URL` in `.env.local`.
4. Ensure both strings include `?sslmode=require`.
5. Generate local cryptographic secrets (`JWT_SECRET` and a distinct `PENDING_ACTION_ENCRYPTION_KEY`):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
6. `GEMINI_MODEL=gemini-3.5-flash-lite` (optional non-secret override) and `GEMINI_API_KEY` (required only for live Genie chat, `npm run check:gemini`, and `npm run test:genie`; never required for builds, lint, typecheck, or unit tests). `GROQ_API_KEY` remains optional/unused.

### Environment Precedence

- If using the Neon CLI (`neon init` / `neon deploy`), it creates `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct unpooled) inside `.env.local` automatically, along with `NEON_BRANCH`, `NEON_BRANCH_ID`, and `NEON_FUNCTION_HOST_SUFFIX`.
- `prisma.config.ts` and `src/lib/env/index.ts` prefer `DIRECT_URL` if set, otherwise `DATABASE_URL_UNPOOLED`, and finally `DATABASE_URL` for CLI operations. Runtime queries always use pooled `DATABASE_URL`.
- Never commit `.env.local` or `.neon` (both are excluded by `.gitignore`).

### Applying the Existing Initial Migration

Migration `prisma/migrations/20261221000000_init/migration.sql` already includes all PostgreSQL `CHECK` constraints listed below. To deploy against a fresh database without running `migrate dev` on production:

```powershell
npx prisma migrate deploy
npm run db:seed
npm run db:verify
```
- `prisma.config.ts` and `src/lib/env/load-env.ts` mirror that exact precedence (`.env.local` first, then `.env`, never overriding shell env vars).
- Never prefix server secrets with `NEXT_PUBLIC_`.

## 2. Database Constraints Requiring Raw SQL in Migrations

Prisma models express foreign keys, indexes, and unique constraints. When creating the initial SQL migration (`npm run db:migrate -- --create-only --name init`), append these PostgreSQL `CHECK` constraints before applying:

```sql
ALTER TABLE "Restaurant"
  ADD CONSTRAINT "restaurant_rating_range" CHECK ("rating" >= 0 AND "rating" <= 5),
  ADD CONSTRAINT "restaurant_price_band_range" CHECK ("priceBand" BETWEEN 1 AND 4),
  ADD CONSTRAINT "restaurant_lat_range" CHECK ("lat" BETWEEN -90 AND 90),
  ADD CONSTRAINT "restaurant_lng_range" CHECK ("lng" BETWEEN -180 AND 180);

ALTER TABLE "Dish"
  ADD CONSTRAINT "dish_spice_level_range" CHECK ("spiceLevel" BETWEEN 0 AND 5),
  ADD CONSTRAINT "dish_price_positive" CHECK ("priceInr" > 0),
  ADD CONSTRAINT "dish_prep_positive" CHECK ("prepMinutes" > 0),
  ADD CONSTRAINT "dish_rating_range" CHECK ("rating" >= 0 AND "rating" <= 5),
  ADD CONSTRAINT "dish_jain_must_be_veg" CHECK (NOT "jainFriendly" OR "vegType" = 'veg');

ALTER TABLE "CartItem"
  ADD CONSTRAINT "cart_item_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "order_item_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "order_item_unit_price_positive" CHECK ("unitPriceInr" > 0),
  ADD CONSTRAINT "order_item_line_total_nonnegative" CHECK ("lineTotalInr" >= 0);

ALTER TABLE "Order"
  ADD CONSTRAINT "order_totals_nonnegative" CHECK ("subtotalInr" >= 0 AND "deliveryFeeInr" >= 0 AND "taxInr" >= 0 AND "totalInr" >= 0),
  ADD CONSTRAINT "order_eta_positive" CHECK ("etaMinutes" > 0);

ALTER TABLE "User"
  ADD CONSTRAINT "user_default_budget_positive" CHECK ("defaultBudgetInr" IS NULL OR "defaultBudgetInr" > 0);
```

Application-level validation (Zod + deterministic guardrails) will enforce the same invariants before writing to the database.

## 3. Windows PowerShell Notes

- PowerShell 5.1 does not support `&&` / `||` chaining. Run commands separately or use `; if ($LASTEXITCODE -eq 0) { ... }`.
- If `ComSpec` is missing in an automated shell environment, `prisma`'s `preinstall` script requires `$env:ComSpec = "C:\WINDOWS\system32\cmd.exe"`.
- Running `npm run db:seed` against Neon uses batched parameterized `INSERT ... ON CONFLICT DO UPDATE` statements (~13 database round trips total for all 3,120 official records). It never deletes existing users, carts, or orders.

## 4. Test Strategy & Verification Checklist

Tests are intentionally split so default runs never touch or reseed production:

| Command | Scope | Requires DB? | May Reseed DB? |
|---|---|---|---|
| `npm run test` | Unit tests (`tests/unit/**`) | No | No |
| `npm run test:integration` | Read-only live Neon checks always run; write-based tests (`auth-profile-eval.test.ts`) strictly require `TEST_DATABASE_URL` | Yes | **Never** |
| `npm run test:seed` | Opt-in seed idempotency (`tests/seed/**`) | Yes | Only if `ALLOW_SEED_TEST=1` |

```powershell
npm run lint
npm run typecheck
npm run test
npm run test:integration
npm run db:validate
npm run build
```

Note on rate limiting: `src/lib/auth/rate-limit.ts` provides proportionate best-effort sliding-window limits per serverless isolate (no paid Redis dependency). Evaluation token issuance allows generous bursts (120/min/IP) so automated 40-intent suites run uninterrupted.

### Discovery API Filters & Boundaries

- Supported query params on `GET /api/restaurants` & `GET /api/dishes/search`: `query`, `city`, `cuisine`, `veg_only`, `jain_only`, `min_price`, `max_price`, `min_rating`, `min_spice`, `max_spice`, `max_eta_minutes`, `exclude_allergens` (comma-separated, alias-normalized), `include_closed`, `sort_by`, `page`, `limit`.
- Menu endpoint (`GET /api/restaurants/[id]/menu`) supports the same dish filters plus `include_ineligible` (default `false`).
- Booleans are strictly `"true"` or `"false"`. Price filters are inclusive (`"under ₹300"` → `max_price=299`). Unknown parameters return HTTP `400`.
- Haversine ETA constants (`roadDistanceFactor: 1.3`, `deliverySpeedKmh: 20`, `minTravelMinutes: 5`) are simulation assumptions, not live map traffic.

### Write-Based Integration Tests (`TEST_DATABASE_URL`)

Set `TEST_DATABASE_URL` in `.env.local` pointing to a **dedicated non-production PostgreSQL database or free Neon branch** to execute write-based integration tests (`tests/integration/auth-profile-eval.test.ts` and `tests/integration/cart-service.test.ts`).

### Isolated Neon `test` Branch Lifecycle

- Branch name: **`test`** (`br-calm-tree-bnusppls`, parent `production`, `default: false`, `primary: false`, free tier).
- **Important:** `neon branches create` returned `expires_at: undefined` — automatic 7-day expiration is **not** enabled on this branch unless configured explicitly. Delete or reset manually when finished if desired.
- `.env.local` stores `TEST_DATABASE_URL` (pooled) and `TEST_DATABASE_URL_UNPOOLED` (direct unpooled) without modifying `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, or `JWT_SECRET`.
- All 4 additive migrations are deployed to both **`test`** and **`production`**:
  1. `20261221000000_init`
  2. `20261221000001_cart_approval_challenges`
  3. `20261222000002_order_restaurant_snapshot`
  4. `20261222000003_agent_conversations_pending_actions`

### Phase 4B Gemini AI Environment Variables & Diagnostics

- `GEMINI_API_KEY`: server-only Google AI Studio free-tier API key (never prefixed with `NEXT_PUBLIC_`, never logged or committed).
- `GEMINI_MODEL`: defaults to `gemini-3.5-flash-lite` (verified free-tier model with native structured output via Vercel AI SDK `generateText` + `Output.object`).
- `npm run check:gemini`: verifies model discovery, text generation, and function calling.
- `npm run test:genie`: runs 10 paced live Gemini + real `/mcp` scenarios against `TEST_DATABASE_URL` (`3s` pacing, graceful stop on `429`, cleans synthetic users in `finally`).
- Authenticated chat route: `POST /api/chat` (`{ conversationId, message, clientMessageId? }`), returns `Cache-Control: no-store`, structured payload, sanitized tool trace, usage metrics, and pending approval state.

### Phase 4A Agent Environment Variables

- `PENDING_ACTION_ENCRYPTION_KEY`: required 32-byte base64url key for AES-256-GCM encryption of `PendingAction.encryptedSecret`. Must be **distinct** from `JWT_SECRET`.
- `MCP_INTERNAL_BASE_URL` (optional): explicit trusted base URL for server-side `GenieMcpClient` requests to `/mcp`.
- `VERCEL_AUTOMATION_BYPASS_SECRET` (optional): sent as `x-vercel-protection-bypass` header for protected Vercel preview deployments.
- `AGENT_TEST_MCP_URL` (test-only): enables live TCP `/mcp` runs in `tests/integration/agent-mcp.test.ts` and `tests/integration/agent-approval.test.ts`.

### Evaluation Harness & Voice Architecture

- See [docs/EVALUATIONS.md](./EVALUATIONS.md) for `npm run eval:validate`, `npm run eval:smoke`, `npm run eval:required`, `npm run eval:adversarial`, `npm run eval:conversations`, `npm run eval`, `--resume`, and exact recorded metrics.
- Generated evaluation artifacts are written to `/evals/results/<run-id>/` (gitignored).
- **Unit tests:** `npm run test` runs `25` test files (`171` tests) with zero database or LLM credentials required, including hands-free voice session state machine, explicit voice approval safety, and conversational order cancellation/resolution regressions.
- **Voice input/output (zero paid APIs):** Uses browser-native `SpeechRecognition` / `webkitSpeechRecognition` (`en-IN`, `hi-IN`) and `window.speechSynthesis`. Raw audio is never stored in PostgreSQL, `localStorage`, or logs. Two modes coexist:
  1. **Manual dictation** in text chat — editable transcript, never auto-sends.
  2. **Hands-free Voice Mode** — explicit first-time consent modal, `1600ms` completion grace window, pause-on-hidden-tab privacy, TTS→STT feedback mutex, and explicit context-specific spoken confirmation phrases (bare `"yes"`/`"ok"`/`"haan"` never authorize sensitive actions in hands-free mode).
- Note on SSE streaming accuracy: `POST /api/chat/stream` emits real-time tool/card/cart/approval/order events; `assistant_text_delta` currently chunks the finalized safe assistant response rather than native Gemini token streaming.

### Order Checkout & Lifecycle Notes

- Confirmation TTL: `300s` (5 min). High-value threshold: strictly `total_inr > 2000` (`₹1999`/`₹2000` normal, `₹2001`+ requires second-stage challenge returning HTTP `428 HIGH_VALUE_CONFIRMATION_REQUIRED`).
- Simulator timing (`ORDER_SIMULATION_SCALE = 1`): `PLACED` 0–29s, `ACCEPTED` 30–89s, `PREPARING` 90–179s, `OUT_FOR_DELIVERY` 180–299s, `DELIVERED` 300s+. Simulated progression is distinct from checkout delivery ETA (`prep + travel`).
- Cancellation policy: allowed during `PLACED` and `ACCEPTED`; rejected in `PREPARING`/`OUT_FOR_DELIVERY`/`DELIVERED`. Refund status is explicitly labeled `SIMULATED_FULL_REFUND` (no real payment processing).

### Cart Mutation Rules & Error Codes

- Endpoints: `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/[dishId]`, `DELETE /api/cart/items/[dishId]`, `POST /api/cart/replace`, `DELETE /api/cart`.
- Maximum quantity: `50` per dish (`CART_LIMIT_EXCEEDED`). Strict JSON integers only (`INVALID_QUANTITY`).
- Deterministic precedence: `RESTAURANT_CLOSED` → `DELIVERY_LOCATION_UNSUPPORTED` → `MIXED_RESTAURANT_CART` → `DIET_VIOLATION` → `ALLERGEN_CONFLICT` → `SPICE_CONSTRAINT_VIOLATION` → `ETA_EXCEEDED` → `BUDGET_EXCEEDED`.
- High-value boundary: `total_inr > 2000` sets `requires_high_value_confirmation = true` (`1999`/`2000` = `false`, `2001` = `true`).

### MCP Server & Inspector Testing

- Endpoint: `http://127.0.0.1:<PORT>/mcp` (stateless Streamable HTTP via `@modelcontextprotocol/sdk@1.32.3`).
- Complete 8-tool contract: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- `GET`, `DELETE`, `PUT`, `PATCH` intentionally return `405 Method Not Allowed` (`Allow: POST, OPTIONS`).
- Run `npm run test:mcp` against a local server started with `TEST_DATABASE_URL` (never production).
- Note on approval tokens: `BUDGET_EXCEEDED`, `MIXED_RESTAURANT_CART`, and `HIGH_VALUE_CONFIRMATION_REQUIRED` require explicit human approval in the client before re-submitting issued tokens.
- Frontend design system: **professional light-blue and white theme**.

### Dependency Audit Note

`npm audit` currently reports 3 high-severity transitive findings tied to `effect <= 3.22.0` (`GHSA-7589-6fvf-x4pw`, ReDoS in `Schema.TemplateLiteral`), pulled in **only** as a dev-time dependency of `prisma@7.10.1` → `@prisma/config`. It is not bundled into `@prisma/client` or the Next.js production runtime. Do **not** run `npm audit fix --force` (which would downgrade Prisma to `6.12.0`). Monitor future Prisma 7.x patch releases for an updated `effect` dependency.
