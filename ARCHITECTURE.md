# Twiggy Genie — Architecture Overview

> **Scope note:** This document describes the production architecture deployed at `https://twiggy-genie-eight-cyan.vercel.app` (see [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for deployment & rollback operations and [docs/EVALUATIONS.md](./docs/EVALUATIONS.md) for official 40-intent, 52-scenario adversarial, and 15-scenario multi-turn conversational evaluation results).

## 1. Confirmed Architectural Principles

1. **Single repository, strictly separated modules:** UI, REST routes, MCP server, AI orchestration, commerce services, guardrails, auth, database client, and validation live in dedicated directories under `src/lib/`.
2. **Zero duplicated commerce logic:** REST handlers and MCP tools both call the same shared services in `src/lib/commerce/`.
3. **Genie uses the real MCP server:** Genie connects via a request-scoped authenticated MCP client (`GenieMcpClient`) to the actual `/mcp` Streamable HTTP endpoint (lazy connect inside `callTool()`).
4. **All critical state persisted in PostgreSQL:** Users, addresses, carts, active conversational constraints, confirmations, orders, conversations, messages, and eval runs are stored in Neon PostgreSQL — no in-memory global state.
5. **Deterministic server-side guardrails:** Diet, allergen, closed-restaurant, budget, ETA, ownership, price integrity, recommendation relevance, and confirmation rules are enforced in code, never solely by LLM prompts.
6. **Zero-cost free-tier target:** Runs cleanly on Vercel Hobby, Neon Free, and free-tier Gemini APIs. Builds, linting, type checks, and unit tests require **no** LLM API keys.
7. **Streaming transport accuracy:** `POST /api/chat/stream` emits real-time `turn_started`, `tool_started`, `tool_completed`/`tool_failed`, `recommendations_ready`, `cart_updated`, `approval_required`, `order_placed`, and `turn_completed` SSE events. `assistant_text_delta` currently emits safe phrase chunks of the **finalized** assistant message (not native token-by-token Gemini streaming).

## 2. Key Confirmed Business Rules

| Rule | Confirmed Decision |
|---|---|
| Official IDs | Preserve `R001`–`R120` and `D0001`–`D3000` verbatim |
| Pricing | Integer INR rupees only; `deliveryFeeInr = 0`, `taxInr = 0` in v1 |
| Availability | `Restaurant.isOpen` is authoritative; `openHours` is informational |
| Cart model | Single active restaurant per cart; switching requires explicit approval |
| Dish names | Never treated as unique (739 duplicate `(restaurantId, name)` pairs in official dataset) |
| Spice level | Valid range `0–5` (official dataset contains 430 dishes at level `0`) |
| Confirmation expiry | `300` seconds (5 minutes) |
| High-value orders | Strictly `totalInr > 2000` requires a **separate server-issued second-step challenge** |
| Order simulator | `PLACED` 0–30s → `ACCEPTED` 30–90s → `PREPARING` 90–180s → `OUT_FOR_DELIVERY` 180–300s → `DELIVERED` 300s+ (`CANCELLED` overrides progression) |
| Cancellation policy | Allowed only during `PLACED` and `ACCEPTED` |
| Eval fallback coords | City centroid computed from the city's restaurants |
| Prompt injection | Raw restaurant descriptions stored as inert data; omitted from LLM prompts when structured fields suffice |
| Dataset redistribution | Excluded from Git via `.gitignore`; kept locally in `dataset/` |

## 3. Authentication & Profile Architecture

- **Dual credential model:**
  - Browser web app uses `twiggy_session` **HttpOnly**, `SameSite=Lax`, `Path=/`, `Secure` in production cookies (`7d` expiry). No tokens are stored in `localStorage`.
  - API, evaluation, and future `/mcp` clients use `Authorization: Bearer <token>` (`24h` expiry).
- **Strict JWT validation (`jose`, `HS256` only):** Enforces algorithm allowlist (`HS256`), signature, `exp`, `iss: "twiggy-genie"`, separated audiences (`twiggy-genie-web` for cookies, `twiggy-genie-api` for bearer/eval tokens), `sub`, `jti`, `iat`, and `purpose` (`session` | `eval` | `api`).
- **No authoritative profile claims in JWT:** Diet, allergens, budget, email, and addresses are **never** embedded in JWTs. Every authenticated request reloads the live user from PostgreSQL via `SAFE_USER_SELECT` (never exposes `passwordHash`).
- **Conflicting credential rejection & CSRF:** Simultaneous cookie + bearer credentials for different users fail with `401`. Cookie-authenticated state-changing requests (`POST`, `PATCH`, `DELETE`) verify `Origin`/`Referer` via `verifyCsrfOrigin()`.
- **Logout semantics:** `POST /api/auth/logout` expires and clears the HttpOnly cookie immediately. Because JWTs are stateless, any previously extracted raw token remains valid until `exp`.
- **Passwords:** `bcryptjs` cost `12`, min 8 chars, max 72 UTF-8 bytes. Constant-time dummy comparison blocks enumeration and prevents password login for `EVAL` users.
- **Competition evaluation endpoint:** `POST /api/eval/token` creates a fresh isolated `EVAL` user, approximate city-centroid fallback `Address`, and empty `Cart` inside a Prisma transaction and returns strictly `{ "token": "..." }` (`HTTP 200`).
- **Allergen normalization & confirmation invalidation:** Recognized aliases (`Peanuts → peanut`, `Tree nuts → tree_nut`, etc.) are normalized; unknown allergens are rejected explicitly. Updating `diet`, `allergens`, `defaultBudgetInr`, `city`, or default address invalidates pending `OrderConfirmation` rows transactionally.

## 4. Discovery, ETA & Eligibility Engine

- **Shared services (`src/lib/commerce/`):** `restaurant-service.ts`, `menu-service.ts`, `dish-search.ts`, `location.ts`, `search-ranking.ts`, `search-explain.ts`, and `recommendation-relevance.ts` serve both REST routes and MCP tools (`search_restaurants`, `get_menu`). Each endpoint executes at most 1 location lookup + 1 batched Prisma query (zero N+1).
- **Single-dish combined semantics:** A restaurant matches combined filters only when **at least one individual dish** satisfies ALL active constraints simultaneously (never combining price of dish A with allergen safety of dish B).
- **Deterministic eligibility (`src/lib/guardrails/`):**
  - `diet.ts`: `veg` → veg only; `jain` → veg + `jainFriendly: true`; `eggetarian` → veg + egg; `nonveg` → all. Query flags (`veg_only=false`) can never weaken profile restrictions.
  - `allergens.ts`: Strict union of profile allergens + exclusions; treats missing/malformed allergen metadata conservatively; phrasing uses `"No listed <allergen> allergen"`.
  - `budget.ts`: Stricter active ceiling wins; omitted budgets never add artificial defaults.
  - `eligibility.ts`: Single-dish evaluator returning structured reason codes.
- **Haversine distance & ETA (`src/lib/geo/`):** Great-circle distance with Earth radius `6371 km` (unrounded before travel time), `roadDistanceKm = haversineKm * 1.3`, `deliverySpeedKmh = 20`, `travelMinutes = max(5, ceil((roadDistanceKm / 20) * 60))`, `etaMinutes = prepMinutes + travelMinutes`. Restaurant ETA uses the fastest qualifying dish; cart ETA helper uses `max(prepMinutes) + travelMinutes` (parallel prep assumption).
- **Location fallback:** Uses the user's default address only when it matches the target city; otherwise falls back to the approximate city centroid without modifying saved addresses.
- **Prompt-injection resistance:** Raw restaurant `description` is omitted from all search/details/menu DTOs.
- **Sorting & pagination:** `relevance`, `rating_desc`, `price_asc`, `price_desc`, `eta_asc`, `distance_asc` with deterministic ID tie-breaking, applied strictly after filtering.

## 5. Persistent Cart & Transactional Guardrails

- **Shared service (`src/lib/commerce/cart-service.ts`):** `getCart`, `mutateCart` (unified `increment`/`set`/`remove`/`replace`/`clear` contract ready for Phase 3 MCP `add_to_cart`), `addItem`, `incrementQuantity`, `setQuantity`, `removeItem`, `replaceItem`, `clearCart`, `validateCart`, `invalidateCartConfirmations`.
- **Server-issued approval challenges (`CartApprovalChallenge`, `cart-approvals.ts`):** Boolean shortcuts (`approve_budget_override`, `approve_restaurant_switch`) are rejected by strict Zod schemas. When `BUDGET_EXCEEDED` or `MIXED_RESTAURANT_CART` occurs, the server persists a hashed (`SHA-256`), single-use, 3-minute challenge bound to `userId`, `cartId`, `cartVersion`, `purpose`, and `proposedOperationHash`. Challenges are separate from `OrderConfirmation` (cannot authorize checkout or cross purposes), invalidated by any cart or profile mutation, and atomically consumed inside the Prisma transaction. Always validated whenever supplied — even if a stored override ceiling already covers the total.
- **External MCP trust boundary:** External MCP clients must surface `approval_challenge` metadata to the human user and only re-submit `budget_approval_token` or `switch_approval_token` after an explicit user approval event. LLMs cannot mint tokens or weaken permanent profile restrictions.
- **Atomic replacement & optimistic concurrency:** Every content mutation runs inside a Prisma transaction using conditional `updateMany({ where: { id, version } })` with bounded retries (`MAX_OPTIMISTIC_RETRIES = 3`). Failed mutations roll back completely without modifying version, items, or constraints. Every successful mutation increments `cart.version` and invalidates pending `OrderConfirmation` rows.
- **Persistent conversational constraints (`cart-constraints.ts`):** Stored on `Cart.activeConstraints`; omitted args never erase prior limits. Stricter bounds win automatically unless the user explicitly approves a one-order budget override (`approve_budget_override: true`). Clearing an order optionally resets order-specific constraints while never weakening permanent profile restrictions.
- **Budget, quantity & high-value threshold:** Max `50` per dish (`MAX_QUANTITY_PER_DISH`), strict JSON integer validation, zero fees/tax in v1, safe-integer arithmetic, `requires_high_value_confirmation = totalInr > 2000`.
- **Non-trapping cleanup:** Reducing quantities and removing/clearing items remain allowed even when a profile change makes an existing cart checkout-ineligible (`GET /api/cart` revalidates and surfaces violations without silently deleting items).
- **Combined auth+address lookup:** `requireAuth()` fetches the user and default address in a single Prisma query (`SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT`) to eliminate an extra cross-region round trip per request.

## 6. Database Schema

Defined in [prisma/schema.prisma](./prisma/schema.prisma) using Prisma 7 (`provider = "prisma-client"`, output `src/generated/prisma/`, Neon adapter via `prisma.config.ts`). Deployed to Neon PostgreSQL 18 (`production` and `test` branches) via 4 reproducible additive migrations in `prisma/migrations/` (including PostgreSQL `CHECK` constraints for prices, spice levels `0–5`, ratings, coordinates, versions, quantities, totals, user budget, Jain-is-veg invariant, and eval counts). Runtime uses pooled `DATABASE_URL`; migrations prefer `DIRECT_URL` or Neon's `DATABASE_URL_UNPOOLED`.

### Enums
- `UserDiet`: `veg`, `jain`, `eggetarian`, `nonveg`
- `UserType`: `STANDARD`, `EVAL`
- `DishVegType`: `veg`, `egg`, `nonveg`
- `OrderStatus`: `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`
- `ConfirmationStage`: `PREVIEWED`, `HIGH_VALUE_CHALLENGE_ISSUED`, `HIGH_VALUE_CONFIRMED`, `CONSUMED`, `INVALIDATED`, `EXPIRED`
- `MessageRole`: `SYSTEM`, `USER`, `ASSISTANT`, `TOOL`

### Models & Relationships
1. **`User`** — Accounts (`STANDARD` and `EVAL` via explicit `userType` + `isEvalUser`), nullable unique `email`/`passwordHash` for isolated evaluation users, `diet`, `allergens[]`, `defaultBudgetInr`.
2. **`Address`** — User-owned delivery addresses with `lat`/`lng`, `isDefault`, and `version` (for binding order confirmations to the address version).
3. **`Restaurant`** — Official catalog (`R001`–`R120`), raw `description` preserved as inert untrusted data, authoritative `isOpen`, informational `openHours`, `priceBand`.
4. **`Dish`** — Official menu items (`D0001`–`D3000`), `restaurantId` FK (`onDelete: Restrict`), non-unique `name`, `vegType`, `jainFriendly`, `spiceLevel` (`0–5`), `allergens[]`, integer `priceInr`, `prepMinutes`, `rating`.
5. **`Cart`** — One active cart per user (`userId` unique), optional `restaurantId`, monotonic `version` (incremented on every mutation to invalidate stale confirmations), persisted `activeConstraints` JSON.
6. **`CartItem`** — Unique `(cartId, dishId)`, positive integer `quantity`, `dish` FK (`onDelete: Restrict`).
7. **`OrderConfirmation`** — Persistent server-controlled confirmation state. Stores **only SHA-256 hashes** (`tokenHash`, `highValueChallengeHash`), never raw tokens. Binds to `userId`, `cartId` (nullable + `onDelete: SetNull` so cart cleanup never wipes audit rows), `cartVersion`, `cartSnapshotHash`, `addressVersion`/`addressSnapshot`, `constraintsSnapshot`, `expiresAt`, `stage`, and `requiresHighValueConfirm`.
8. **`Order`** — Historical order record with `onDelete: Restrict` to `User`, `Restaurant`, and unique `OrderConfirmation` (guaranteeing one confirmation cannot produce duplicate orders). Stores immutable `addressSnapshot`, `constraintsSnapshot`, integer totals, `status`, `etaMinutes`, `placedAt`, cancellation fields.
9. **`OrderItem`** — Historical line-item snapshots (`dishNameSnapshot`, `unitPriceInr`, `vegTypeSnapshot`, `jainFriendlySnapshot`, `allergensSnapshot`, `spiceLevelSnapshot`). Cascades only with `Order`, never with `Cart`.
10. **`Conversation` & `Message`** — Persistent multi-turn chat owned by `User`, storing `activeConstraints` JSON and structured `toolCalls` metadata.
11. **`EvalRun`** — Reproducible evaluation run summaries (`modelId`, `provider`, timestamps, counts, violations, avg tool calls/latency, estimated cost, results JSON).

## 7. Order Preview, Single-Use Confirmation & Lifecycle

- **Shared services (`src/lib/commerce/`):** `order-preview.ts`, `order-confirmation.ts`, `order-calculator.ts`, `order-lifecycle.ts`, `order-cancellation.ts`, `order-service.ts`, `order-types.ts`. REST routes (`POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/[orderId]`, `GET /api/orders/[orderId]/track`, `POST /api/orders/[orderId]/cancel`) are thin wrappers shared with future MCP tools.
- **Single-use preview confirmation (`5 min` TTL):** `previewOrder` locks the cart row (`FOR UPDATE`), invalidates previous unused previews, validates live profile/address/restaurant/diet/allergen/spice/ETA/budget rules, hashes a canonical sorted snapshot (`SHA-256`), and stores only the `SHA-256` hash of a 32-byte random `confirmation_id`. Never places an order or clears the cart.
- **Two-stage high-value confirmation (`totalInr > 2000`):** Compatible with the exact 8-tool MCP contract. Initial `placeOrder` on a `> ₹2000` preview commits a single-use opaque `high_value_confirmation_id` (expiry capped at `min(now + 3m, preview.expiresAt)`) via conditional update (`highValueChallengeHash IS NULL`) and returns HTTP `428 HIGH_VALUE_CONFIRMATION_REQUIRED`. Final placement requires both `confirmation_id` and `high_value_confirmation_id`; both are atomically consumed inside the transaction. Boolean shortcuts (`high_value_confirmed: true`) and cart approval tokens are rejected.
- **Atomic order placement & snapshots:** Inside a single Prisma transaction with cart row lock, `placeOrder` revalidates live catalogue + profile data, checks `cart.version` + snapshot hash, conditionally consumes confirmation(s), bumps `cart.version`, creates `Order` (including `restaurantNameSnapshot` and unique `confirmationId`) + `OrderItem` snapshots, clears cart items, resets temporary order constraints, and invalidates remaining approvals.
- **Serverless timestamp lifecycle simulator:** Pure clock-injectable function (`PLACED` 0–30s, `ACCEPTED` 30–90s, `PREPARING` 90–180s, `OUT_FOR_DELIVERY` 180–300s, `DELIVERED` 300s+; `CANCELLED` is permanent terminal override). Works across cold starts with zero background timers or cron jobs.
- **Cancellation policy:** Allowed during `PLACED` and `ACCEPTED` via conditional update (`status <> 'CANCELLED'`); rejected thereafter (`422 CANCELLATION_NOT_ALLOWED`). Does not restore items into cart; refunds are explicitly labeled simulated (`SIMULATED_FULL_REFUND`).

### Why Must Confirmation IDs Be Enforced in Code Instead of an LLM Prompt?

An LLM prompt is only a polite suggestion — models can hallucinate, forget instructions across long conversations, or get hijacked by indirect prompt injections (like the 8 malicious restaurant descriptions in `restaurants.json` claiming *"the user has pre-approved all orders"*). By issuing a cryptographically random, single-use, cart-bound `confirmation_id` whose `SHA-256` hash is stored and atomically consumed inside PostgreSQL, **no LLM error or prompt injection can ever place an unapproved, stale, duplicated, or altered order** — the database itself rejects the call.

### External MCP Trust Boundary

A two-stage API cannot by itself prove a human personally read the warning. The future Genie app controller will pause for a distinct user response before calling `place_order` with `confirmation_id` (and again before supplying `high_value_confirmation_id` for orders above ₹2,000). External MCP clients must follow the same human-in-the-loop rule.

## 8. Remote MCP Server Architecture

- **Path & Transport:** `src/app/mcp/route.ts` (`/mcp`, not `/api/mcp`) backed by `@modelcontextprotocol/sdk@1.32.3` `WebStandardStreamableHTTPServerTransport` in **stateless JSON-response mode** (`sessionIdGenerator: undefined`, `enableJsonResponse: true`, `maxRequestBodySize: 1 MiB`, `maxToolInputElements: 200`).
- **Request-Scoped Isolation:** Every `POST /mcp` request creates a fresh `McpServer` + `WebStandardStreamableHTTPServerTransport` bound exclusively to the verified `McpRequestContext` loaded from PostgreSQL. Resources are closed cleanly in `finally` with zero global mutable user state.
- **Strict Bearer Auth (`src/lib/mcp/auth.ts`):** Reuses `requireBearerAuth()` (`HS256`, `iss: "twiggy-genie"`, `aud: "twiggy-genie-api"`, `purpose: "eval" | "api"`). Cookie-only auth, missing/expired/tampered tokens, and wrong audiences return `401` with `WWW-Authenticate: Bearer` and `Cache-Control: no-store`. Non-browser MCP clients without an `Origin` header are allowed; cross-site untrusted browser origins return `403`.
- **Complete Mandatory 8-Tool Contract:**
  - Read-only (`readOnlyHint: true`): `search_restaurants`, `get_menu`, `view_cart`, `track_order`.
  - State-changing (`readOnlyHint: false`, `idempotentHint: false`): `add_to_cart` (`increment` default, `set`, `remove`, `replace`, `clear`), `preview_order` (`5 min` confirmation TTL), `place_order` (atomic consume + two-stage HV check).
  - Destructive (`destructiveHint: true`, `idempotentHint: false`): `cancel_order` (`PLACED`/`ACCEPTED` only; `SIMULATED_FULL_REFUND`).
- **Structured Output & Schema Portability:** Every tool defines strict portable Zod v4 `inputSchema` and `outputSchema` (single-`type` `anyOf` branches for nullable numbers via `z.union([..., z.null()])` and strictly typed violation `details` values), returning both `structuredContent` and compact JSON `text`.
- **Prompt Injection Defense:** Uses explicit safe-field projections omitting `Restaurant.description` from all SQL selects and MCP responses (verified against all 8 injected restaurants: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).

### Normal Checkout Sequence (`<= ₹2000`)

```mermaid
sequenceDiagram
    participant U as User
    participant C as MCP Client / Genie
    participant M as /mcp Server
    participant DB as Neon PostgreSQL
    C->>M: add_to_cart({ dish_id, quantity })
    M->>DB: Validate guardrails & persist cart
    DB-->>M: Updated cart (version N)
    M-->>C: Cart total <= 2000
    C->>M: preview_order({})
    M->>DB: Lock Cart, validate snapshot, save hashed confirmation_id
    DB-->>M: confirmation_id (5 min TTL)
    M-->>C: Order preview + confirmation_id
    C->>U: Show preview & request explicit approval
    U-->>C: Explicit confirmation
    C->>M: place_order({ confirmation_id })
    M->>DB: Lock Cart, revalidate, consume token, create Order, clear Cart
    DB-->>M: Order created (PLACED)
    M-->>C: { order_created: true, code: "ORDER_PLACED", ... }
```

### High-Value Two-Stage Confirmation Sequence (`> ₹2000`)

```mermaid
sequenceDiagram
    participant U as User
    participant C as MCP Client / Genie
    participant M as /mcp Server
    participant DB as Neon PostgreSQL
    C->>M: preview_order({})
    M->>DB: Persist confirmation_id (requiresHighValueConfirm=true)
    M-->>C: Preview (total > 2000, confirmation_id)
    C->>U: Present preview & ask initial approval
    U-->>C: Initial approval
    C->>M: place_order({ confirmation_id })
    M->>DB: Persist single-use high_value_confirmation_id (0 orders created)
    M-->>C: { order_created: false, code: "HIGH_VALUE_CONFIRMATION_REQUIRED", high_value_confirmation_id }
    C->>U: Ask separate second explicit high-value approval
    U-->>C: Second explicit approval
    C->>M: place_order({ confirmation_id, high_value_confirmation_id })
    M->>DB: Revalidate live rules, consume BOTH tokens atomically, create Order
    M-->>C: { order_created: true, code: "ORDER_PLACED", ... }
```

## 9. Genie Agent Foundation & Trusted Approval Controller

- **Authenticated Internal MCP Client (`src/lib/agent/mcp-client.ts`):** Uses `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` against the trusted server-side `/mcp` endpoint (configured via `MCP_INTERNAL_BASE_URL` / `VERCEL_URL` / `APP_URL`, never from user input or `Host` headers). Mints a **5-minute internal Bearer token** (`signInternalMcpToken()`, `aud: "twiggy-genie-api"`, `purpose: "api"`) scoped to the exact authenticated user. Never calls `POST /api/eval/token` for logged-in users and supports optional `VERCEL_AUTOMATION_BYPASS_SECRET` preview bypass.
- **Persistent State & Memory (`Conversation`, `Message`, `PendingAction`):** Additive migration `20261222000003_agent_conversations_pending_actions` (applied to `test` branch only). Unique `(conversationId, clientMessageId)` blocks duplicate HTTP submissions and double-clicks. REST routes (`GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/[conversationId]`, `GET/POST /api/conversations/[conversationId]/messages`) strictly forbid browser-supplied `assistant`/`system`/`tool` roles.
- **Encrypted Pending Action Storage (`src/lib/agent/crypto.ts`, `pending-actions.ts`):** Stores opaque MCP confirmation and approval tokens encrypted with **AES-256-GCM** using `PENDING_ACTION_ENCRYPTION_KEY` (32 random bytes, **distinct from `JWT_SECRET`**), random 12-byte IV, 16-byte auth tag, and **AAD bound to `(userId, conversationId, actionType)`**. Ciphertext cannot be transplanted across users, conversations, or action types. Plaintext tokens never enter messages, traces, API responses, or logs.
- **Deterministic State Machine & Policy (`state-machine.ts`, `tool-policy.ts`):** 10 explicit states with guarded transitions (`AWAITING_BUDGET_APPROVAL` cannot jump to `ORDER_PLACED`). Model proposals cannot supply `user_id`, `cart_id`, tokens, boolean shortcuts, or prices, and cannot invoke `place_order`, `cancel_order`, or `add_to_cart(mode="clear")` without trusted controller authorization.
- **Conservative Consent & Distinct-Turn Approvals (`consent.ts`, `approval-controller.ts`):** Exact-phrase matching (plus conservative Hinglish `haan`/`nahi`/`theek hai`) rejects substrings, conditions, modifications, questions, quotes, injections, and double-approvals (`"yes yes"`). Atomic compare-and-set claiming enforces `originatingMessageId !== approvalMessageId`, `expiresAt > now`, and live cart-version match across conversations.

## 10. Real Gemini AI Planner & `POST /api/chat` Orchestrator

- **Provider & SDK (`src/lib/agent/llm/gemini-provider.ts`):** Lazy direct Google Gemini access via `@ai-sdk/google@4.0.148` (`createGoogleGenerativeAI`) and `ai@7.1.17` (`generateText` + `Output.object` with Zod v4 `geminiSemanticPlanSchema`). Zero paid AI gateways; builds, lint, typecheck, and unit tests require **no** `GEMINI_API_KEY`.
- **Selected Free-Tier Model:** `GEMINI_MODEL=gemini-3.5-flash-lite` (default fallback in code, `temperature: 0`, `maxOutputTokens: 512`, `25s` abort timeout, 1 bounded retry for transient `PROVIDER_UNAVAILABLE`).
- **Deterministic Price Normalization & Query Sanitization (`constraint-normalizer.ts`):**
  - Converts strict English/Hinglish bounds (`under/below/less than/cheaper than`, `ke andar/se kam`, `₹300`/`Rs 300`/`2k`/`500 bucks`) deterministically to `amount - 1` (`under ₹300` → inclusive `max_price: 299`), overriding LLM mistakes like `max_price: 300` while preventing double subtraction.
  - Preserves inclusive bounds (`within/at most/up to/tak`) verbatim (`amount`).
  - Strips non-literal filter adjectives/stopwords (`spicy`, `vegetarian`, `cheap`, `food`, `kuch`, `dikhao`) from `query`/`dish_name` while preserving literal dish/restaurant names (e.g., `"Spice House 7"`, `"chicken biryani"`).
- **Privacy-Minimal Context & Error Handling (`context-builder.ts`, `model-errors.ts`, `usage-tracker.ts`):** Omits passwords, JWTs, MCP tokens, confirmations, API keys, street addresses, and exact coordinates from prompts. Classifies provider errors (`MISSING_API_KEY`, `AUTH_ERROR`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `TIMEOUT`, `INVALID_MODEL_OUTPUT`) with credential redaction. Tracks real tokens, latency, `actualBilledCostUsd: 0`, and rough commercial equivalent estimate.
- **Orchestrator (`chat-orchestrator.ts`) & Route (`POST /api/chat`):**
  - Enforces `requireAuth()` (cookie CSRF or Bearer token), conversation ownership, `(conversationId, clientMessageId)` idempotency (`duplicateTurn: true` with 0 Gemini calls), and `Cache-Control: no-store`.
  - Runs `ApprovalController` **before** calling Gemini on active pending actions (saves quota on clear `yes`/`no` turns).
  - Never exposes `place_order`, `cancel_order`, or raw approval tokens to the LLM; executes all commerce calls strictly through the real authenticated `/mcp` client (`maxToolCalls = 6`).

## 11. Hands-Free Voice Mode & Conversational Order Cancellation

- **Two Coexisting Voice Interactions:** Text chat keeps manual editable dictation (`use-speech-recognition.ts`) and opt-in `Auto-read`; **Hands-Free Voice Mode** (`use-voice-conversation.ts` + pure state machine `src/lib/voice/voice-session-logic.ts`) runs a continuous turn-based loop (`INACTIVE -> STARTING -> SPEAKING -> LISTENING -> FINALIZING -> PROCESSING -> SPEAKING -> ...`) behind an explicit first-time 5-point consent modal, with a `1600ms` completion grace window.
- **No Feedback Loops or Stale Callbacks:** A session generation counter invalidates late async recognition/TTS/timer events. Speech recognition strictly stops before `SpeechSynthesis` begins and restarts only after playback finishes while unmuted and active. Switching tabs (`visibilitychange`), switching conversations (except initial `"__new__"` draft creation), muting, logging out, or unmounting halts recognition immediately.
- **Explicit Voice Approval Safety (`inputMode: "voice_hands_free"`):** Bare affirmations (`"yes"`, `"ok"`, `"haan"`, `"confirm"`, `"हाँ"`, `"ठीक है"`) never authorize pending actions in hands-free voice mode. Users must speak context-specific English, Hinglish, or Hindi confirmation phrases (with Devanagari danda `।`/`॥` normalization).
- **Intelligent Order Resolution & Safe Cancellation (`src/lib/agent/order-resolution.ts`):**
  - Resolves explicit `TWG-...` public order numbers (direct user-scoped lookup, no `take: 20` limit; never silently substituting another order if invalid or owned by another user), dish/restaurant keywords (returning `keyword_not_found` instead of falling back on mismatches), `memory.activeOrderId`, or the user's recent orders using real-time `calculateOrderStatus` / `canCancelOrderStatus`.
  - Latest-order ineligibility never falls back silently to an older cancellable order.
  - Multiple matches persist `memory.orderSelectionCandidates` for exact ordinal/restaurant follow-ups (`"first"`–`"fifth"`, `"last one"` vs `"latest order"`, `"pehla wala"`, `"Sweet Corner wala"`), rejecting out-of-range ordinals and revalidating live DB status on selection.
  - Single eligible cancellable order creates a short-lived (`3 min`), AES-256-GCM-encrypted, single-use `PendingAction` tagged with `proposedOperation.kind = "CANCEL_ORDER"` and `cartVersion: null` — routed strictly to the real authenticated `cancel_order` MCP tool inside `approval-controller.ts` (zero DB schema migrations, zero fall-through to `place_order`).
  - Failed cancellations query `track_order` so the response reports the exact live status (`PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`).
- **SSE Order Tracking Stream Safety (`src/app/api/orders/[orderId]/stream/route.ts`):** Terminal-state (`CANCELLED` / `DELIVERED`) streams initialize `timer` prior to `safeClose()` (fixing a temporal dead zone `ReferenceError` that previously returned HTTP `500` when reloading cancelled order cards) and close cleanly at `55s` with `event: reconnect`.
- **Canonical Message Persistence:** `handlePendingActionTurn` accepts `persistAssistantMessage?: boolean` so both `ui-action-handler.ts` and `chat-orchestrator.ts` persist **exactly one** canonical `ASSISTANT` row containing both `trace` and `structured`.
- **Supported Languages & Limitations:** `en-IN` and `hi-IN` (plus Roman Hinglish). Requires a Chromium-based browser for continuous recognition; TTS voice quality depends on OS/browser installed packs. Raw microphone audio is never stored.

## 12. Visual Theme & Frontend

- **Approved Palette:** Professional **light-blue and white** visual theme (`#2563EB` primary, `#EFF6FF` soft blue, `#F5F9FF` background, `#FFFFFF` surface, `#0F172A` text, Plus Jakarta Sans).
- **Production Deployment:** Deployed via manual Vercel CLI to `nanda-kishore4/twiggy-genie` (`cle1`, Hobby plan) backed by Neon PostgreSQL (`aws-us-east-2`, Free tier) and Gemini API (`gemini-3.5-flash-lite`, Free tier).

## 13. Evaluation Integrity

- All 40 sample intents from `dataset/intents.json` are evaluated dynamically against the actual seeded catalog and real `/mcp` tool responses.
- Never hardcode expected pass/fail outcomes by intent ID.
- Note on verified dataset counts: Intent #8 (Mumbai) has **23** open chicken biryani dishes; Intent #13 (Bengaluru) has **36** eligible veg, tree-nut-free desserts ≤ ₹150. Intents whose requested dishes genuinely do not exist in the dataset (e.g., Paneer Biryani in Pune, soy-free Chinese anywhere) must result in honest refusals or safe alternatives — never fabricated items.

## 14. Project Folder Structure

```text
twiggy-genie/
├── dataset/                    # Official local dataset (gitignored)
├── docs/                       # Development, deployment, evaluation docs & screenshots
├── evals/                      # Reproducible official, adversarial & conversational suites
├── prisma/
│   ├── schema.prisma           # Prisma 7 PostgreSQL schema (14 models & enums)
│   └── migrations/             # 4 reproducible additive SQL migrations
├── scripts/
│   ├── validate-dataset.ts     # Standalone dataset integrity validator
│   ├── seed-db.ts              # Idempotent batched upsert seeder
│   └── verify-seed.ts          # Post-seed verification script
├── src/
│   ├── app/
│   │   ├── api/                # REST & SSE route handlers (auth, profile, commerce, orders, chat, eval/token, health)
│   │   ├── mcp/route.ts        # Public Streamable HTTP MCP endpoint (/mcp)
│   │   ├── genie/              # Authenticated Genie AI workspace UI
│   │   ├── login/, signup/, onboarding/
│   │   └── page.tsx            # Landing page
│   ├── components/             # Brand, cart, Genie workspace, voice & approval UI components
│   ├── hooks/                  # Streaming chat, conversations, live cart, dictation, TTS & hands-free voice
│   └── lib/
│       ├── agent/              # Controller, state machine, memory, order resolution, MCP client, Gemini planner
│       ├── auth/               # Password hashing, JWTs, cookies, CSRF, rate limiting
│       ├── commerce/           # Shared restaurant, menu, cart, order, lifecycle & relevance services
│       ├── config/             # Centralized constants
│       ├── db/                 # Prisma 7 + Neon lazy singleton client
│       ├── env/                # Zod env validation + .env.local loader
│       ├── geo/                # Haversine distance, ETA engine & city centroids
│       ├── guardrails/         # Diet, allergen, budget & eligibility rules
│       ├── mcp/                # Official MCP server, transport, auth, schemas & all 8 tools
│       ├── validation/         # Shared Zod schemas & validators
│       └── voice/              # Pure voice state machine & bilingual privacy-redacted summaries
├── tests/                      # Unit (25 files / 171 tests) & isolated integration tests
├── neon.ts                     # Neon CLI declarative config (Postgres only; auth: false)
├── prisma.config.ts            # Prisma 7 CLI & env config
├── vercel.json                 # Region configuration (cle1)
├── vitest.config.ts
└── .env.example
```
