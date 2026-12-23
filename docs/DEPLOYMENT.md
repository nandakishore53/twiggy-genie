# Twiggy Genie — Deployment Readiness & Production Migration Plan

This document captures the **Phase 6A read-only production deployment audit** and **Neon PostgreSQL migration plan** for deploying Twiggy Genie on **Vercel (Hobby / free tier)** + **Neon PostgreSQL (free tier)** + **Google Gemini API (`gemini-3.5-flash-lite`, free tier)**.

> **Budget guarantee:** ₹0. Do not enable billing, paid add-ons, or paid API tiers on Vercel, Neon, or Google AI Studio.
> **Phase 6A safety status:** No GitHub remote has been created, no code has been pushed, no Vercel deployment has been triggered, and **no production database migration has been executed**.

---

## 1. Deployment Architecture Summary

- **Framework:** Next.js `16.5.3` (App Router, Turbopack, `cacheComponents: true`, `partialPrefetching: true`)
- **Runtime:** Node.js serverless route handlers (`maxDuration = 60` exported explicitly on `/mcp`, `/api/chat`, `/api/chat/stream`, `/api/chat/action`, and `/api/orders/[orderId]/stream`)
- **Database:** Neon PostgreSQL (`@prisma/adapter-neon` + `@neondatabase/serverless` + `ws` over pooled runtime URL `DATABASE_URL`)
- **Build command:** `prisma generate && next build` (verified in clean export without `dataset/` or LLM secrets!)
- **Vercel region:** `cle1` (configured in `vercel.json`, co-located with Neon US East region for low DB round-trip latency)
- **Public MCP endpoint:** `/mcp` (stateless Streamable HTTP transport via official `@modelcontextprotocol/sdk`, per-user bearer auth, exact 8 mandatory tools)
- **Public Evaluation Token endpoint:** `POST /api/eval/token` (returns exact `{ "token": "..." }` with HTTP `200`, isolated synthetic `EVAL` user per token)
- **Order lifecycle simulator:** Pure timestamp-based computation (`buildOrderTimeline`) — **zero** background cron jobs, **zero** in-memory timers, **zero** persistent Node processes required.
- **Official dataset:** Gitignored (`/dataset/`). Runtime catalogue queries execute exclusively against Neon PostgreSQL. Zero `fs.*` or `dataset/` imports exist anywhere under `src/`.

---

## 2. Production Readiness Audit Checklist (20 Items)

| # | Area | Status | Notes / Action |
|---|------|--------|----------------|
| 1 | Next.js framework configuration | PASS | `next.config.ts` sets `Cache-Control: no-store, no-cache, must-revalidate, private` on `/genie/*` and `/onboarding/*`. |
| 2 | Node.js runtime compatibility | PASS | Prisma 7 + `@prisma/adapter-neon` + `ws` run in Node.js serverless runtime (not Edge). |
| 3 | Prisma client generation on build | PASS | `package.json` `"build": "prisma generate && next build"`. Verified in clean export. |
| 4 | Neon pooled runtime connection | PASS | `getDb()` uses `DATABASE_URL` (Neon `-pooler` endpoint). |
| 5 | Direct database URL for migrations | PASS | `prisma.config.ts` supports `DIRECT_URL` / `DATABASE_URL_UNPOOLED`. |
| 6 | Environment validation | PASS | Lazy Zod validation in `src/lib/env/index.ts`; LLM key never required for build/unit tests/MCP-only routes. |
| 7 | Serverless Prisma pool reuse | PASS | Singleton stored on `globalThis.__twiggyPrisma`, keyed by active `DATABASE_URL`. |
| 8 | Production auth cookie settings | PASS | `httpOnly: true`, `secure: NODE_ENV === "production"`, `sameSite: "lax"`, `path: "/"`. |
| 9 | Public `/mcp` Streamable HTTP | PASS | Exposed at `/mcp` (`maxDuration = 60`), stateless per-request server/transport, per-user bearer auth, 8 exact tools. |
| 10 | SSE streaming compatibility | PASS | `/api/chat/stream` + `/api/orders/[orderId]/stream` set `X-Accel-Buffering: no`, `Cache-Control: no-store`; order stream closes cleanly at `55s` with `event: reconnect`. |
| 11 | Function duration limits | PASS | Explicit `export const maxDuration = 60;` aligns with Vercel Hobby serverless budget. |
| 12 | Internal MCP base URL resolution | PASS | Precedence: `MCP_INTERNAL_BASE_URL` → `https://${VERCEL_URL}` → `APP_URL`. **Guard added:** Vercel production rejects `localhost` / `127.0.0.1` / `::1`. |
| 13 | Production origin validation | PASS | Uses trusted server-side env vars only; never reads arbitrary URLs from user input, LLM output, or untrusted `Host` headers. |
| 14 | CSRF / cross-origin protection | PASS | `verifyCsrfOrigin()` enforces same-origin on cookie-authenticated mutations. |
| 15 | Rate limiting & abuse protection | NOTE | `POST /api/eval/token` enforces `120 req/min/IP` using in-memory store (per-instance burst guard on serverless; globally distributed limiting would require Redis/Upstash, which is deferred to keep budget ₹0). |
| 16 | Serverless lifecycle simulator | PASS | `PLACED (0–30s)` → `ACCEPTED (30–90s)` → `PREPARING (90–180s)` → `OUT_FOR_DELIVERY (180–300s)` → `DELIVERED (300s+)`; `CANCELLED` overrides all. |
| 17 | Read-only filesystem | PASS | Zero writes to disk anywhere in `src/`. Zero runtime reads of `/dataset/`. |
| 18 | Production logging & sanitization | PASS | JSON error logs with `correlation_id`, redacting DB URLs, Bearer tokens, JWTs, API keys. |
| 19 | Evaluation token contract | PASS | `POST /api/eval/token` returns exact `{ "token": "..." }` with HTTP `200`; organizer automated tests remain unobstructed. |
| 20 | Free-tier limits & caveats | NOTE | Gemini free tier has RPM/RPD quotas; Neon free tier scales to zero (cold wake ~1–2s); Vercel Hobby caps single invocation at 60s. |

---

## 3. Required Environment Variable Names (No Values!)

Configure these inside **Vercel → Project Settings → Environment Variables** (Production & Preview as appropriate). **Never commit real values.**

| Variable Name | Required? | Scope | Purpose |
|---------------|-----------|-------|---------|
| `DATABASE_URL` | **Required** | Production | Neon PostgreSQL **pooled** (`-pooler`) connection string for runtime queries. |
| `DIRECT_URL` or `DATABASE_URL_UNPOOLED` | **Recommended** | Migrations / CLI | Neon PostgreSQL **direct** (unpooled) URL for `prisma migrate deploy`. |
| `JWT_SECRET` | **Required** | Production | ≥32-byte random `base64url` secret signing session & bearer JWTs. |
| `PENDING_ACTION_ENCRYPTION_KEY` | **Required** | Production | **Distinct** 32-byte `base64url` key (AES-256-GCM) encrypting opaque MCP tokens in `PendingAction`. |
| `APP_URL` | **Required** | Production | Public HTTPS origin of the deployed app (no trailing slash), e.g. `https://<your-app>.vercel.app`. |
| `MCP_INTERNAL_BASE_URL` | **Recommended** | Production | Explicit HTTPS base URL for Genie's internal `/mcp` calls (falls back to `https://${VERCEL_URL}` on Vercel). |
| `GEMINI_API_KEY` | **Required for AI** | Production | Free-tier Google AI Studio API key. |
| `GEMINI_MODEL` | Optional | Production | Defaults to `gemini-3.5-flash-lite`. |
| `MCP_ALLOWED_ORIGINS` | Optional | Production | Comma-separated trusted browser origins permitted to call `/mcp`. |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Optional | Preview | Only needed if Vercel Preview Deployment Protection blocks server-to-self `/mcp` calls. |
| `ORDER_SIMULATION_SCALE` | Optional | Runtime | Default `1` (`30s / 90s / 180s / 300s`). |
| `TEST_DATABASE_URL` | Local / CI only | Testing | **Never set to production.** Isolated Neon `test` branch pooled URL. |
| `TEST_DATABASE_URL_UNPOOLED` | Local / CI only | Testing | Isolated Neon `test` branch unpooled URL. |

---

## 4. Production Database Migration Readiness Plan (Read-Only)

### Current Branch Comparison

| Branch / Source | Migrations Present | Counts |
|-----------------|--------------------|--------|
| Local `prisma/migrations/` | 4 | `20261221000000_init`, `20261221000001_cart_approval_challenges`, `20261222000002_order_restaurant_snapshot`, `20261222000003_agent_conversations_pending_actions` |
| Neon `test` branch | **4** (up to date) | `120` restaurants, `3,000` dishes, `0` persistent users/orders |
| Neon `production` branch | **1** (`20261221000000_init`) | `120` restaurants, `3,000` dishes, `0` users, `0` carts, `0` orders |

### Unapplied Production Migrations (All 3 Are 100% Additive & Non-Destructive)

1. **`20261221000001_cart_approval_challenges`**
   - Creates enum `CartApprovalPurpose` (`BUDGET_OVERRIDE`, `RESTAURANT_SWITCH`).
   - Creates table `CartApprovalChallenge` with unique `tokenHash`, FK constraints to `User`/`Cart`, indexes, and check constraint `cartVersion >= 1`.
   - Zero drops, zero data changes.
2. **`20261222000002_order_restaurant_snapshot`**
   - Adds column `"restaurantNameSnapshot" TEXT NOT NULL DEFAULT ''` to `"Order"`.
   - Safe backfill default; `production` has `0` orders.
3. **`20261222000003_agent_conversations_pending_actions`**
   - Creates enums `AgentState`, `PendingActionType`, `PendingActionStatus`.
   - Adds nullable/default columns to `"Conversation"` (`state`, `memory`, `archivedAt`) and `"Message"` (`clientMessageId` + unique index).
   - Creates table `"PendingAction"` with indexes, FK constraints, and check constraint `cartVersion IS NULL OR cartVersion >= 1`.
   - Zero drops, zero data loss risk.

### Ordered Production Deployment Steps (Run Manually Only When Ready)

1. **Take a Neon safety snapshot / backup branch** of `production` in the Neon Console (or CLI) before applying migrations.
2. **Verify target URL** points to `production` **unpooled/direct** connection (never pooled).
3. Run:
   ```powershell
   npx prisma migrate status
   npx prisma migrate deploy
   ```
4. **Never run** `prisma migrate reset`, `prisma db push --force-reset`, or reseed over an already-populated `production` database (`120` restaurants / `3,000` dishes already present).
5. **Post-migration verification checklist:**
   - Confirm `npx prisma migrate status` reports `"Database schema is up to date!"` (4/4 migrations).
   - Verify row counts: `120` restaurants, `3,000` dishes, `9` closed restaurants, `0` orphan dishes.
   - Verify `GET /api/health` and `GET /api/health/db` return HTTP `200`.
   - Verify `POST /api/eval/token` returns HTTP `200` with exact `{ "token": "..." }`.
   - Verify `POST /mcp` rejects unauthenticated calls (`401`) and lists exact 8 tools when authenticated.
   - Smoke-test signup/login, profile edit, cart add/update, order preview, single-use confirmation, and Genie conversation reload (clean up synthetic smoke user afterward).

### Rollback / Recovery Plan

- **Primary (Neon PITR / snapshot branch):** Restore `production` from the pre-migration snapshot/branch taken in Step 1 if anything unexpected occurs.
- **Schema-only additive rollback (since no columns/tables were dropped):** Forward-fix is preferred; old application builds continue operating cleanly alongside the 3 additive migrations because all added columns have safe defaults or are nullable.

---

## 5. Official Dataset Reproduction (Local Seeding & Evals Only)

The official dataset directory (`/dataset/`) is intentionally excluded from Git. To reproduce seeding or evaluations locally:

1. Obtain the official India AI Open 2026 Round 2 dataset package (`README.md`, `restaurants.json`, `dishes.json`, `intents.json`, `restaurants.csv`, `dishes.csv`).
2. Place those files inside `<repo-root>/dataset/`.
3. Verify integrity:
   ```powershell
   npm run dataset:validate
   npm run eval:validate
   ```
   Expected `intents.json` SHA-256: `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`.
4. Seed an empty Neon database only once (idempotent):
   ```powershell
   npm run db:seed
   npm run db:verify
   ```

---

## 6. Suggested Public GitHub Repository & Release Commands

- **Suggested repository name:** `twiggy-genie`
- **Suggested description:** `AI-powered food ordering platform with authenticated Streamable HTTP MCP server, deterministic dietary/allergen/budget guardrails, Gemini 3.5 Flash-Lite agent, voice ordering (EN-IN/HI-IN), and reproducible evaluations — India AI Open 2026 Round 2.`
- **Release commands (do NOT run until Phase 6A review is approved):**
  ```powershell
  git add -A
  git status --short
  git diff --cached --check
  git commit -m "chore: complete Phase 6A production readiness fixes and deployment docs"
  git remote add origin https://github.com/<your-username>/twiggy-genie.git
  git push -u origin main
  ```
