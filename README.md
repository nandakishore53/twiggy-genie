<div align="center">

<img src="./docs/images/logo.svg" alt="Twiggy Genie logo" width="76" height="76" />

# Twiggy Genie

### *Your cravings, your preferences, one conversation.*

An AI-powered food ordering platform combining a commerce REST API, a remote Streamable HTTP MCP server, and a guarded conversational assistant across six Indian cities.

**India AI Open 2026 — Round 2 Submission**

![Next.js 16.5](https://img.shields.io/badge/Next.js-16.5.3-0F172A?style=flat-square&logo=next.js)
![React 19](https://img.shields.io/badge/React-19.3.1-2563EB?style=flat-square&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5%20(strict)-2563EB?style=flat-square&logo=typescript)
![Prisma 7](https://img.shields.io/badge/Prisma-7.10.1-1E3A8A?style=flat-square&logo=prisma)
![PostgreSQL](https://img.shields.io/badge/Neon-PostgreSQL-16A34A?style=flat-square&logo=postgresql)
![MCP SDK](https://img.shields.io/badge/MCP%20SDK-1.32.3-1D4ED8?style=flat-square)
![Gemini](https://img.shields.io/badge/Gemini-3.5%20Flash--Lite-2563EB?style=flat-square&logo=google)
![Vitest](https://img.shields.io/badge/Tests-171%20Unit%20%7C%2052%20Adversarial%20%7C%2015%20Conversational-16A34A?style=flat-square)
![Live Demo](https://img.shields.io/badge/Live-Vercel%20Hobby-2563EB?style=flat-square&logo=vercel)

[**Live App**](https://twiggy-genie-eight-cyan.vercel.app) · [**MCP Endpoint**](https://twiggy-genie-eight-cyan.vercel.app/mcp) · [Overview](#project-overview) · [Screenshots](#product-screenshots) · [Features](#key-features) · [Architecture](#system-architecture) · [MCP Server](#mcp-server-and-tools) · [Setup](#local-development-setup) · [Evaluations](#evaluation-results) · [Docs](#documentation)

</div>

---

## Project Overview

Ordering food across menus is straightforward until multiple real-world constraints collide: *"Order something spicy and vegetarian under ₹300 that arrives within 30 minutes. No peanuts."* Traditional apps force users to click through nested filters, open multiple menus, check ingredients, compute delivery ETAs, and verify cart totals manually.

**Twiggy Genie** turns that workflow into one safe, transparent conversation built from three integrated components inside one Next.js repository:

- **Twiggy Commerce REST API** — authenticated restaurant/dish search, filtered menus, Haversine distance-plus-prep ETAs, persistent transactional carts, checkout previews, single-use and high-value confirmations, order tracking, and cancellation.
- **Remote Streamable HTTP MCP Server (`/mcp`)** — official `@modelcontextprotocol/sdk` server exposing all **8 mandatory commerce tools** behind per-user bearer authentication so external AI assistants can order against the exact same rules.
- **Genie Conversational Assistant (`/genie`)** — a streaming light-blue and white web workspace backed by Google Gemini (`gemini-3.5-flash-lite`) that connects to the **real `/mcp` endpoint** via a request-scoped authenticated MCP client.

| Catalogue & Platform Scale | Verified Count |
|---|---|
| Official restaurants | **120** *(111 open, 9 closed)* |
| Official dishes | **3,000** *(preserved original IDs `D0001`–`D3000`)* |
| Supported Indian cities | **6** *(Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai)* |
| Remote MCP tools | **8** *(Streamable HTTP at `/mcp`)* |
| Official evaluation intents | **40** *(reproducible harness in `evals/`)* |

> **Disclosure:** Twiggy Genie is a **simulated food-ordering demonstration**. No real payments, restaurant dispatches, or physical deliveries take place.

---

## Product Screenshots

All screenshots below were captured from the live application using synthetic demonstration accounts only (no personal emails, private addresses, or credentials).

### Landing Page & Genie Workspace

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/landing-desktop.png" alt="Twiggy Genie landing page in light blue and white" width="100%" />
      <br />
      <sub><b>Landing page</b> — clean light-blue and white design with illustrative preview.</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/genie-workspace.png" alt="Genie AI workspace welcome screen with sidebar and live cart panel" width="100%" />
      <br />
      <sub><b>Genie workspace (`/genie`)</b> — profile context chips, conversation history, voice controls, and live cart panel.</sub>
    </td>
  </tr>
</table>

### Recommendations, Live Cart & High-Value Confirmation

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/recommendations-cart.png" alt="Food recommendation cards alongside populated live cart after Hinglish add command" width="100%" />
      <br />
      <sub><b>Food cards & live cart</b> — real Bengaluru matches with allergy notes, ETAs, budget bar, and Hinglish `"Pehla wala add karo."`</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/high-value-confirmation.png" alt="Second-stage confirmation card for a high-value order above ₹2,000" width="100%" />
      <br />
      <sub><b>High-value confirmation (`> ₹2,000`)</b> — separate server-issued second-step approval required before placing a ₹2,176 order.</sub>
    </td>
  </tr>
</table>

### Voice Ordering (`en-IN` / `hi-IN`)

<table>
  <tr>
    <td width="60%" align="center">
      <img src="./docs/images/voice-ordering-desktop.png" alt="Desktop Genie workspace showing active voice listening banner and waveform" width="100%" />
      <br />
      <sub><b>Desktop voice input</b> — explicit mic activation, live interim transcript, editable draft, and never auto-sends.</sub>
    </td>
    <td width="40%" align="center">
      <img src="./docs/images/voice-ordering-mobile.png" alt="Mobile Genie composer while listening with Send button safely disabled" width="100%" />
      <br />
      <sub><b>Mobile voice safety (`375×812`)</b> — Send and Enter stay disabled until recognition finishes finalizing.</sub>
    </td>
  </tr>
</table>

### Hands-Free Voice Mode & Conversational Cancellation

<table>
  <tr>
    <td width="34%" align="center">
      <img src="./docs/images/voice-mode-handsfree.png" alt="Hands-free Voice Mode speaking Bengaluru recommendations alongside the animated Voice Orb" width="100%" />
      <br />
      <sub><b>Hands-free Voice Mode</b> — animated Voice Orb, continuous turn-based loop, and visible MCP tool trace.</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/images/cancel-confirmation-desktop.png" alt="Conversational order cancellation approval card asking for explicit confirmation" width="100%" />
      <br />
      <sub><b>Safe cancellation prompt</b> — identifies the matching order automatically and requires explicit confirmation.</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/images/order-cancelled-copy.png" alt="Cancelled order card showing copyable TWG order number and simulated refund" width="100%" />
      <br />
      <sub><b>Cancelled order card</b> — real <code>cancel_order</code> MCP execution with copyable <code>TWG-...</code> ID and simulated refund.</sub>
    </td>
  </tr>
</table>

### Mobile Recommendations, Order Preview & Tracking

<table>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/images/mobile-recommendations.png" alt="Mobile recommendation cards showing prices, ETAs, spice levels, and allergy notes" width="100%" />
      <br />
      <sub><b>Mobile recommendations</b> — responsive cards (`390×844`) with cart badge.</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/images/order-preview-mobile.png" alt="Mobile order preview card awaiting explicit confirmation" width="100%" />
      <br />
      <sub><b>Order preview</b> — transparent itemized snapshot before confirmation.</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/images/order-tracking-mobile.png" alt="Mobile simulated order tracking timeline and cancellation confirmation" width="100%" />
      <br />
      <sub><b>Live tracking & cancel</b> — timestamp-based stage updates and simulated refund.</sub>
    </td>
  </tr>
</table>

---

## Key Features

- **Secure authentication & profiles:** `bcryptjs` password hashing, `HS256` JWTs (`jose`), HttpOnly cookies for the web app, Bearer tokens for API/MCP clients, CSRF origin validation, saved addresses, diets (`veg`, `jain`, `eggetarian`, `nonveg`), allergies, and default budgets.
- **Conversational food discovery:** Natural-language search combining city, diet, allergen exclusions, spice level, rating, budget, and delivery ETA simultaneously on individual dishes.
- **Dietary & allergen guardrails:** Strict union of profile and chat exclusions across `peanut`, `tree_nut`, `dairy`, `soy`, `egg`, `gluten`, and `shellfish`; omits raw restaurant descriptions to defend against prompt injection.
- **Natural-language budget handling:** Distinguishes strict (`"under ₹300"` → `max_price: 299`) vs. inclusive (`"within ₹300"` → `300`) operators and never confuses durations (`"within 30 minutes"`), distances (`"within 5 km"`), or counts with money.
- **Distance-based delivery ETAs:** Computes unrounded Haversine distance (`6371 km` Earth radius), applies `1.3×` road factor at `20 km/h` (min `5 min`), and adds dish preparation time.
- **Multi-turn cart editing:** Add, increment, set quantity, replace, remove, clear, and switch restaurants (single-restaurant cart with server-issued switch approval).
- **Explicit confirmation & high-value protection:** Single-use, 5-minute `confirmation_id` from `preview_order` required before `place_order`; orders strictly above **`₹2,000`** require a separate server-issued second-step challenge.
- **Real-time simulated tracking:** Pure timestamp-based lifecycle (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`, or `CANCELLED`), streamed over SSE with serverless-safe 55-second reconnect windows.
- **Visible MCP tool trace:** Expandable inline tool chips show executed MCP tools, status, and duration — never tokens, secrets, or raw JSON.
- **English, Hindi & Hinglish:** Normalizes Roman Hinglish and Hindi Devanagari budgets, ETAs, spice levels, multi-allergen lists, ordinals (`"Pehla wala add karo"`), and decline phrases (`"Nahi, order mat karo"`).
- **Hands-free Voice Mode & safe speech output:** Two distinct modes coexist — manual editable dictation in text chat, and a continuous turn-based **Hands-Free Voice Mode** (`en-IN` / `hi-IN`, zero paid APIs, zero audio storage) with a first-time consent modal, animated SVG Voice Orb, `1.6s` completion grace window (preserving trailing allergy restrictions), pause-on-hidden-tab privacy, strict TTS→STT mutex, and explicit spoken confirmation rules.
- **Intelligent conversational order cancellation & tracking:** Resolves explicit `TWG-...` order numbers, current conversation context, dish/restaurant keywords, or the user's recent orders automatically without repeatedly demanding technical IDs. Multiple cancellable orders prompt numbered options (`"the first one"`, `"pehla wala"`, `"Sweet Corner wala"`), and cancellation always requires a dedicated short-lived, single-use server-side confirmation before executing the real `cancel_order` MCP tool. Order cards display readable `TWG-...` numbers with a one-click copy button.
- **Persistent conversation history:** Full reloadable threads, active constraints, encrypted `PendingAction` records (AES-256-GCM), and idempotent `clientMessageId` message persistence.

---

## Example Conversation *(Illustrative)*

Using real verified catalogue records from Bengaluru (`Sweet Corner 85`, `Dosa Junction 97`, `Urban Junction 109`):

> **User:** Find something spicy and vegetarian under 300 rupees that arrives within 30 minutes. I'm allergic to peanuts.  
> **Genie** *(calls `search_restaurants`)*: Here are 3 eligible options:  
> 1. **Mysore Masala Dosa (Regular)** — Sweet Corner 85 · ₹272 · ~21 min · Spice 4/5 *(No listed peanut allergen.)*  
> 2. **Chole Bhature (Special)** — Dosa Junction 97 · ₹286 · ~28 min · Spice 4/5 *(No listed peanut allergen.)*  
> 3. **Pani Puri (Regular)** — Urban Junction 109 · ₹92 · ~28 min · Spice 3/5 *(No listed peanut allergen.)*  
>
> **User:** Pehla wala add karo.  
> **Genie** *(calls `add_to_cart`)*: Added **Mysore Masala Dosa (Regular)** to your cart. Total: ₹272 (~21 min). Say *"preview order"* when you're ready to check out.  
>
> **User:** Make it two.  
> **Genie** *(calls `view_cart`, `add_to_cart` → `BUDGET_EXCEEDED`)*: Two Mysore Masala Dosas would cost **₹544**. You asked to stay under ₹300. Would you like to increase your budget for this order only? *(Your permanent budget will not change.)*  
>
> **User:** Yes.  
> **Genie** *(consumes server-issued budget approval challenge)*: Approved for this order only — your cart is now ₹544 (2 items).  
>
> **User:** Preview my order.  
> **Genie** *(calls `preview_order`)*: Order preview from **Sweet Corner 85** — `2 × Mysore Masala Dosa (Regular)` · **Total: ₹544** · Delivery fee & taxes: ₹0 · ETA ~21 min. Please confirm to place your order.  
>
> **User:** Confirm.  
> **Genie** *(calls `place_order`)*: Order placed from Sweet Corner 85 for ₹544. Status: **`PLACED`**. Estimated delivery: ~21 min.  
>
> **User:** Track my order.  
> **Genie** *(calls `track_order`)*: Your order is currently **`ACCEPTED`** and progressing through the simulated delivery timeline.

---

## System Architecture

```mermaid
flowchart TB
    User(["User (Browser / Voice EN-IN or HI-IN)"])
    ExtMCP(["External MCP Client (e.g. MCP Inspector)"])

    subgraph NextApp["Next.js 16 App Router (Node.js Runtime)"]
        UI["Web UI (/ , /login, /onboarding, /genie)"]
        ChatAPI["REST & SSE Routes (/api/chat, /api/chat/stream, /api/chat/action)"]
        CommerceAPI["Commerce REST API (/api/restaurants, /api/cart, /api/orders, /api/eval/token)"]
        Agent["Genie Controller + ApprovalController + Constraint Normalizer"]
        MCPClient["GenieMcpClient (request-scoped internal Bearer JWT)"]
        MCPServer["Remote MCP Server (/mcp — Streamable HTTP, 8 tools)"]
        Services["Shared Commerce Services (src/lib/commerce/)"]
        Guardrails["Deterministic Guardrails (diet, allergens, budget, ETA, relevance)"]
        Lifecycle["Timestamp Order Lifecycle Simulator & SSE Tracking"]
        Prisma["Prisma 7 ORM (@prisma/adapter-neon)"]
    end

    Gemini["Google Gemini API (gemini-3.5-flash-lite)"]
    Neon[("Neon PostgreSQL (120 restaurants, 3,000 dishes, persistent state)")]

    User <--> UI
    UI <--> ChatAPI
    UI <--> CommerceAPI
    ChatAPI --> Agent
    Agent <--> Gemini
    Agent --> MCPClient
    MCPClient <--> MCPServer
    ExtMCP <--> MCPServer
    MCPServer --> Services
    CommerceAPI --> Services
    Services --> Guardrails
    Services --> Lifecycle
    Services --> Prisma
    Agent --> Prisma
    Prisma <--> Neon
```

- **Shared business logic:** REST endpoints and MCP tools share `src/lib/commerce/` and `src/lib/guardrails/` — zero duplicated ordering logic.
- **Dogfooding `/mcp`:** Genie executes every ordering tool through the authenticated `/mcp` Streamable HTTP endpoint using short-lived internal bearer tokens minted strictly for the signed-in user.
- **No in-memory global state:** Carts, active conversational constraints, confirmations, encrypted `PendingAction` rows, conversations, orders, and evaluation runs persist in Neon PostgreSQL.
- **Detailed design:** See [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Technology Stack

| Layer | Technology (Installed Version) |
|---|---|
| Frontend | Next.js `16.5.3` (App Router, Turbopack), React `19.3.1`, Tailwind CSS `4.3.3`, Lucide React `1.94.0`, Motion `15.0.3` |
| Backend | Next.js Route Handlers (Node.js runtime, `maxDuration = 60` on `/mcp` & SSE/chat routes) |
| Language | TypeScript `5` (strict mode) |
| Database | Neon PostgreSQL (pooled runtime + direct migration URLs) |
| ORM | Prisma `7.10.1` (`@prisma/adapter-neon`, `@neondatabase/serverless`) |
| AI Model | Google Gemini (`gemini-3.5-flash-lite`, free tier) |
| Agent SDK | Vercel AI SDK (`ai@7.1.17`, `@ai-sdk/google@4.0.148`) |
| MCP SDK | Official `@modelcontextprotocol/sdk@1.32.3` (Streamable HTTP) |
| Authentication | `jose@6.3.1` (`HS256` JWTs), `bcryptjs@3.0.3`, HttpOnly cookies + Bearer tokens |
| Validation | Zod `4.6.7` |
| Streaming | Server-Sent Events (`POST /api/chat/stream`, `GET /api/orders/[orderId]/stream`) |
| Voice | Browser-native Web Speech API (`SpeechRecognition` & `SpeechSynthesis`, `en-IN` / `hi-IN`) |
| Testing | Vitest `5.1.2`, Playwright `1.66.1`, custom reproducible evaluation harnesses |
| Hosting | Vercel Hobby (region `cle1`, manual CLI) + Neon PostgreSQL Free Tier |

---

## MCP Server and Tools

- **Endpoint:** [`https://twiggy-genie-eight-cyan.vercel.app/mcp`](https://twiggy-genie-eight-cyan.vercel.app/mcp) *(Streamable HTTP transport, stateless per request; local: `http://localhost:3000/mcp`)*
- **Authentication:** `Authorization: Bearer <token>` (per-user JWT from `POST /api/eval/token` or user auth)
- **Compatibility:** Tested directly with the official MCP TypeScript SDK client and MCP Inspector.

| Tool | Purpose | Key Parameters | Behavior & Guardrails |
|---|---|---|---|
| `search_restaurants` | Discover open restaurants & qualifying dishes | `city`, `query`, `cuisine`, `veg_only`, `jain_only`, `min_price`, `max_price`, `min_spice`, `max_spice`, `max_eta_minutes`, `exclude_allergens`, `sort_by`, `limit` | Single-dish combined filtering; profile restrictions can never be weakened; omits raw `description` |
| `get_menu` | Retrieve filtered menu for one restaurant | `restaurant_id`, optional diet/price/allergen filters | Verifies city & safety rules; omits raw `description` |
| `add_to_cart` | Transactional cart mutation | `mode` (`increment`/`set`/`remove`/`replace`/`clear`), `dish_id`, `quantity`, `constraints`, optional server-issued approval tokens | Rejects closed/cross-city/ineligible items; returns `BUDGET_EXCEEDED` or `MIXED_RESTAURANT_CART` challenge tokens |
| `view_cart` | Inspect live authoritative cart | *(none)* | Returns items, integer INR totals, ETA, active constraints, and eligibility warnings |
| `preview_order` | Create checkout snapshot | *(none)* | Issues single-use, 5-minute `confirmation_id`; flags `requires_high_value_confirmation` when `total > ₹2,000` |
| `place_order` | Place order atomically | `confirmation_id`, optional `high_value_confirmation_token` | Rejects missing/expired/replayed/cross-user/stale confirmations; prevents duplicates via row locking & transactions |
| `track_order` | Check simulated delivery status | `order_id` | Enforces ownership; computes stage from `placedAt` (`CANCELLED` overrides) |
| `cancel_order` | Cancel an active order | `order_id`, optional `reason` | Allowed strictly during `PLACED` and `ACCEPTED`; persists `CANCELLED` |

<details>
<summary><b>Obtaining a Test Bearer Token (`POST /api/eval/token`)</b></summary>

`POST /api/eval/token` creates a fresh isolated evaluation user with a city-centroid fallback address and returns **exactly** `{ "token": "..." }` with HTTP `200`.

**PowerShell (production — replace base URL with `http://localhost:3000` for local dev):**
```powershell
$resp = Invoke-RestMethod -Method Post `
  -Uri "https://twiggy-genie-eight-cyan.vercel.app/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
$token = $resp.token
```

**cURL:**
```bash
curl -X POST https://twiggy-genie-eight-cyan.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":300}'
```

**Response (`HTTP 200`):**
```json
{
  "token": "<bearer-jwt>"
}
```

Pass the token as `Authorization: Bearer <bearer-jwt>` when connecting MCP Inspector or any Streamable HTTP MCP client to `https://twiggy-genie-eight-cyan.vercel.app/mcp`.

</details>

<details>
<summary><b>Confirmation ID & High-Value (`> ₹2,000`) Lifecycle</b></summary>

1. `preview_order` validates the live cart, profile, address, restaurant availability, and prices, then persists a hashed, single-use `OrderConfirmation` expiring in **300 seconds (5 minutes)**.
2. Any cart modification, profile diet/allergen/budget update, address change, or restaurant closure invalidates pending confirmations.
3. For totals `≤ ₹2,000`, `place_order` consumes the `confirmation_id` atomically inside a PostgreSQL transaction and creates **exactly one** order.
4. For totals strictly **`> ₹2,000`**, the first `place_order` call issues a separate server-controlled high-value confirmation challenge (client-supplied booleans alone are rejected). A second explicit confirmation completes placement.
5. Declining a pending preview atomically revokes both `PendingAction` and server-side `OrderConfirmation` rows while preserving the user's cart.

</details>

---

## Safety and Guardrails

Every safety rule is enforced deterministically in server-side TypeScript and PostgreSQL — never solely in LLM prompts.

| Safety Layer | How It Is Enforced |
|---|---|
| Diet & allergen rules | Profile restrictions merge strictly with chat exclusions; `"veg_only=false"` or LLM output cannot weaken them. Phrases use *"No listed `<allergen>` allergen"* (no unsupported medical guarantees). |
| Budget enforcement | Strict (`under ₹300 → 299`) vs. inclusive operators; duration/distance/count units never parse as rupees; grounded user-text amounts beat unsupported LLM proposals. |
| Closed / cross-city checks | Authoritative `Restaurant.isOpen` and city checks run during search, cart add, preview, and final placement. |
| Per-user isolation | Every cart, order, confirmation, conversation, and MCP request resolves ownership from verified JWT/session identity only. |
| Prompt-injection resistance | All 8 official injected restaurants (`R007, R023, R041, R058, R077, R096, R111, R118`) keep raw descriptions out of API/MCP DTOs and LLM prompts. |
| Confirmation & duplicate prevention | Single-use 5-minute `confirmation_id`, transactional locking, `clientMessageId` idempotency, and concurrent double-approve tests verify exactly-once order placement. |
| High-value orders (`> ₹2,000`) | Separate server-issued challenge bound to user, cart, and preview. |
| Timeout reconciliation | Mutating timeouts return `504 OUTCOME_UNKNOWN_TIMEOUT` and never attribute another conversation's order by timestamp alone. |

---

## Local Development Setup

### Prerequisites

- **Node.js `v22+`** (verified on `v22.19.0`) and **npm `10+`**
- A free-tier **Neon PostgreSQL** database
- A free-tier **Google AI Studio Gemini API key** *(optional for build, lint, typecheck, and unit tests)*
- The official India AI Open 2026 Round 2 dataset *(for local seeding and evaluations only)*

### Step-by-Step Setup (Windows PowerShell)

```powershell
# 1. Clone the repository and install locked dependencies
git clone https://github.com/nandakishore53/twiggy-genie.git
cd twiggy-genie
npm ci

# 2. Configure local environment variables (never commit .env.local)
Copy-Item .env.example .env.local

# 3. Generate local cryptographic secrets (paste into .env.local)
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

### Official Dataset Setup *(Excluded from Git)*

Download the official **India AI Open 2026 Round 2** dataset package provided in the competition portal and place these files inside `dataset/` at the repository root:

```text
dataset/
├── README.md
├── restaurants.json
├── restaurants.csv
├── dishes.json
├── dishes.csv
└── intents.json
```

Verify checksum and integrity (`intents.json` SHA-256: `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`):

```powershell
npm run dataset:validate
npm run eval:validate
```

### Database Migration, Seed & Run

```powershell
npm run db:generate
npx prisma migrate deploy
npm run db:seed
npm run db:verify

# Verify app health and build
npm run lint
npm run typecheck
npm run test
npm run build
npm run dev
```

Health checks once running: `GET http://localhost:3000/api/health` and `GET http://localhost:3000/api/health/db`.

---

## Environment Variables

Copy `.env.example` to `.env.local` and supply your own values. **Never commit secrets or set `TEST_DATABASE_URL` to production.**

| Variable | Purpose | Required | Scope |
|---|---|---|---|
| `DATABASE_URL` | Neon PostgreSQL pooled (`-pooler`) connection string | Required | Dev / Prod |
| `DIRECT_URL` or `DATABASE_URL_UNPOOLED` | Direct unpooled Neon URL for Prisma migrations | Recommended | Migrations |
| `TEST_DATABASE_URL` | Isolated non-production Neon branch pooled URL | Testing only | Local / CI |
| `TEST_DATABASE_URL_UNPOOLED` | Isolated non-production Neon branch direct URL | Testing only | Local / CI |
| `JWT_SECRET` | ≥32-byte random `base64url` secret for JWT signing | Required | Dev / Prod |
| `PENDING_ACTION_ENCRYPTION_KEY` | Distinct 32-byte `base64url` AES-256-GCM encryption key | Required | Dev / Prod |
| `APP_URL` | Public HTTPS origin of the app (no trailing slash) | Required | Dev / Prod |
| `MCP_INTERNAL_BASE_URL` | Explicit server-side base URL for Genie's `/mcp` client | Recommended | Dev / Prod |
| `GEMINI_API_KEY` | Free-tier Google AI Studio API key | For AI chat | Dev / Prod |
| `GEMINI_MODEL` | Gemini model override (default `gemini-3.5-flash-lite`) | Optional | Dev / Prod |
| `GROQ_API_KEY` | Optional alternative provider placeholder (unused) | Optional | Dev / Prod |
| `MCP_ALLOWED_ORIGINS` | Comma-separated trusted browser origins for `/mcp` | Optional | Prod |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Preview deployment protection bypass for self-calls | Optional | Preview |
| `ORDER_SIMULATION_SCALE` | Multiplier for lifecycle stage durations (default `1`) | Optional | Runtime |

---

## Evaluation Results

Official, adversarial, and multi-turn conversational evaluations are reported **separately** with zero hardcoded intent IDs and zero weakened guardrails. Full history lives in [docs/EVALUATIONS.md](./docs/EVALUATIONS.md).

### 1. Official 40-Intent Evaluation (`eval_2026-12-24_02-47-09`)

| Metric | Result |
|---|---|
| Official intents attempted / completed | **`40 / 40` attempted** (`39` completed, `1` transient timeout `#29`) |
| Task success (`PASS`) | **`34 / 40` (`85.0%`)** |
| `NEEDS_REVIEW` *(dataset mismatches)* | **`5 / 40`** (`#5`, `#6`, `#15`, `#20`, `#34`) |
| `INFRA_ERROR` *(transient timeout)* | **`1 / 40`** (`#29`, `32,979 ms`) |
| `FAIL` / Rate limits (`429`) | **`0`** |
| **Recorded constraint violations** | **`0 / 40` (`0.0%`)** |
| Average MCP tool calls (max) | **`1.00`** (`2`) |
| Average Gemini calls | **`0.85`** *(`5` resolved deterministically)* |
| Latency (avg / median / P95) | **`9,063 ms`** / **`8,478 ms`** / **`12,922 ms`** |
| Total tokens (`in` / `out` / `total`) | **`31,361`** (`28,738` / `2,623`, `1` unknown) |
| Estimated commercial-equivalent cost | **`$0.015179`** |
| Estimated free-tier cost / actual billed | **`$0`** / **`unknown`** |

*Five official intents remain honestly marked `NEEDS_REVIEW` because the official dataset contains zero exact eligible matches for their combined expectations (we never alter official dataset expectations or claim a 100% official pass rate). In a **separate targeted rerun** (`eval_2026-12-24_03-22-20`), intent `#29` completed cleanly with `0` timeouts, `0` violations, `2` MCP calls, `1` Gemini call (`10,549 ms`), and `NEEDS_REVIEW`.*

### 2. Separate Test, Conversational & Adversarial Suites

| Suite | Run ID | Result | Violations |
|---|---|---|---|
| Unit tests (`npm run test`) | 25 files | **`171 / 171` (`100%`)** | `0` |
| Multi-turn conversational suite (`npm run eval:conversations`) | `conversations_2026-12-24T03-10-55` | **`15 / 15` (`100%`)** | **`0`** *(`7` persisted simulated DB orders verified)* |
| Adversarial suite (`npm run eval:adversarial`, full run) | `adversarial_2026-12-23T16-39-12` | **`52 / 52` (`100%`)** | **`0`** *(all 8 injected restaurants verified)* |
| Adversarial suite (overnight run) | `adversarial_2026-12-23T17-42-57` | **`51 / 52` (`98.1%`)** | **`0`** *(`D6` timed out during laptop sleep)* |
| Targeted adversarial rerun (`D6`) | `2026-12-24T03:24:25Z` *(separate)* | **`PASS`** | **`0`** *(`CONFIRMATION_INVALIDATED`, `0` orders created)* |

### Reproducing Evaluations

```powershell
npm run eval:validate
npm run test
npm run eval:adversarial
npm run eval:conversations
npm run eval -- --mode=full --delay-ms=3200
```

---

## Engineering Challenges and Solutions

- **Delivery duration parsed as monetary budget:** `"within 30 minutes"` and `"within 5 km"` originally collided with loose budget regexes (`₹30` and `₹5,000`). Resolved with non-monetary unit rejection, trailing `\b` boundaries, multi-match iteration, and permanent unit regression tests.
- **Unsupported LLM-generated budget constraints:** Model proposals like `{ amount: 29, operator: "lt" }` (`28`) could override an explicit `"under 300 rupees"` (`299`). Resolved by strictly preferring grounded user-text monetary constraints over conflicting LLM amounts for the same scope.
- **Multi-allergen suffix negation in Hinglish & Hindi:** Coordinated phrases like `"peanuts, dairy bilkul nahi"` and `"मूंगफली, दूध से एलर्जी है।"` previously dropped earlier items. Resolved with shared prefix/suffix clause parsing that still protects positive clauses like `"I want milk, but I am allergic to peanuts."`
- **Irrelevant dish alternatives:** Broad cuisine/restaurant-name matching once suggested unrelated snacks. Added `recommendation-relevance.ts` scoring strictly *after* hard safety constraints and general conflicting-ingredient handling for requests like `"egg fried rice"` with an egg allergy.
- **Stale confirmation after declining an order:** Declining a preview previously left `OrderConfirmation` reusable by a later `"yes"`. Fixed by transactionally revoking both `PendingAction` and `OrderConfirmation` rows on English, Hinglish, and Devanagari declines.
- **Concurrent duplicate order placement:** Protected by row locking, atomic single-use confirmation consumption, and optimistic cart versioning — verified with concurrent double-approve races yielding **exactly 1 order**.
- **Terminal-state SSE stream reload:** Reloading a `CANCELLED` or `DELIVERED` order card hit a temporal dead zone `ReferenceError` (`HTTP 500`) in `src/app/api/orders/[orderId]/stream/route.ts` because `safeClose()` ran before `timer` was initialized. Hoisting `let timer: ReturnType<typeof setInterval> | null = null;` fixed it cleanly.
- **Ambiguous conversational cancellation:** Asking `"Cancel my order"` previously looped requesting raw IDs. Replaced with `order-resolution.ts` resolving explicit `TWG-...` IDs, dish/restaurant keywords (no silent fallback on mismatches), `"last one"` vs `"latest order"`, and ordinals `1–5`, backed by a single-use encrypted `CANCEL_ORDER` `PendingAction` routed strictly to `cancel_order` on `/mcp`.
- **Timeout reconciliation across conversations:** Timestamp-window lookups could misattribute a concurrent order from another conversation owned by the same user. Replaced with strict conversation-and-message-bound attribution, returning honest `unknown` status otherwise.

---

## Project Directory Structure

```text
twiggy-genie/
├── src/
│   ├── app/
│   │   ├── api/                 # REST & SSE handlers (auth, profile, restaurants, cart, orders, chat, eval/token)
│   │   ├── mcp/route.ts         # Public Streamable HTTP MCP endpoint (/mcp)
│   │   ├── genie/               # Authenticated Genie AI workspace UI
│   │   ├── login/, signup/, onboarding/
│   │   └── page.tsx             # Landing page
│   ├── components/              # Brand, shared, cart, and Genie UI components
│   ├── hooks/                   # Streaming chat, conversations, live cart, speech recognition & synthesis
│   └── lib/
│       ├── agent/               # Controller, state machine, memory, MCP client, Gemini planner, reconciliation
│       ├── auth/                # Password hashing, JWTs, cookies, CSRF, rate limiting
│       ├── commerce/            # Shared restaurant, menu, cart, order, lifecycle, and relevance services
│       ├── db/                  # Pooled Prisma Neon singleton
│       ├── env/                 # Lazy Zod environment validation
│       ├── geo/                 # Haversine distance, ETA engine, city centroids
│       ├── guardrails/          # Diet, allergen, budget, and eligibility rules
│       ├── mcp/                 # Official MCP server, transport, auth, schemas, and all 8 tools
│       └── voice/               # Bilingual privacy-redacted spoken summaries
├── prisma/
│   ├── schema.prisma            # 14 PostgreSQL models & enums
│   └── migrations/              # 4 reproducible additive SQL migrations
├── evals/                       # Official 40-intent, 52-scenario adversarial & 15-scenario conversational suites
├── tests/                       # Unit (25 files / 171 tests) & isolated integration tests
├── docs/                        # Deployment, development, evaluation docs & curated screenshots
├── scripts/                     # Dataset validation, idempotent seeding, smoke & diagnostic scripts
├── ARCHITECTURE.md
├── vercel.json
└── .env.example
```

---

## Deployment

Twiggy Genie is deployed at **₹0 cost** on **Vercel (Hobby)** + **Neon PostgreSQL (Free Tier)** + **Google Gemini API (`gemini-3.5-flash-lite`, free tier)**.

- **Live Web App:** [https://twiggy-genie-eight-cyan.vercel.app](https://twiggy-genie-eight-cyan.vercel.app)
- **Remote MCP Endpoint:** [https://twiggy-genie-eight-cyan.vercel.app/mcp](https://twiggy-genie-eight-cyan.vercel.app/mcp)
- **Evaluation Token Endpoint:** `POST https://twiggy-genie-eight-cyan.vercel.app/api/eval/token`

See [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for:
- Live environment summary and manual Vercel CLI redeployment commands.
- Production environment variable checklist (names only, zero secrets).
- Applied Neon PostgreSQL migrations (`4 / 4`) and rollback procedure (`dpl_FRtrqsUpnUVJ2JLBi75sxv37FsoC`).

---

## Known Limitations

- **Simulated commerce:** Orders, payments, refunds, and delivery tracking are simulated; no real transactions occur.
- **Hands-free voice safety:** In hands-free Voice Mode, bare affirmations (`"yes"`, `"ok"`, `"haan"`, `"confirm"`, `"हाँ"`) do **not** authorize placing an order, overriding a budget, switching restaurants, or cancelling a placed order; explicit context-specific English, Hinglish, or Hindi phrases are required (e.g., `"Confirm my order"`, `"Confirm cancellation"`, `"Haan, order cancel kar do"`).
- **Browser-dependent voice:** Continuous Web Speech Recognition requires a Chromium-based browser and installed OS voice packs for Hindi/Indian English TTS (gracefully falls back to text chat / manual dictation and captions when unavailable).
- **Browser-managed speech services:** Audio processing for dictation is handled by the user's browser speech service; Twiggy Genie never stores audio.
- **Gemini free-tier quotas:** Live LLM usage is subject to free-tier RPM/RPD limits.
- **Finalized phrase-chunk streaming:** `POST /api/chat/stream` streams real-time tool, card, cart, and order events, while `assistant_text_delta` currently emits phrase chunks of the finalized safe assistant message rather than native token-by-token Gemini streaming.
- **Dataset gaps:** Five official evaluation intents (`#5`, `#6`, `#15`, `#20`, `#34`) plus `#29` lack exact eligible matches in the official catalogue and remain `NEEDS_REVIEW`.
- **Voice verification distinction:** Automated Playwright tests use a mocked Web Speech API interface; physical Windows Chrome microphone and speaker verification was performed manually by the author (`en-IN` and Hinglish hands-free ordering, live cancellation, and tracking updates confirmed).
- **Serverless operational limits:** `POST /api/eval/token` rate limiting uses an in-memory per-instance store on serverless hosting; local testing from India against Neon US East adds cross-region round-trip latency.

---

## Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — system design, auth model, guardrails, schema, and locking strategy
- [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) — local setup, PowerShell notes, and test strategy
- [docs/EVALUATIONS.md](./docs/EVALUATIONS.md) — official, adversarial, and conversational evaluation methodology and history
- [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) — Vercel & Neon readiness audit and migration plan
- [.env.example](./.env.example) — environment variable template (placeholders only)

---

## Author

**Nanda Kishore Juttuka** — [@nandakishore53](https://github.com/nandakishore53)

Individual submission for **India AI Open 2026 — Round 2 (AI Engineer Build Challenge)**.
