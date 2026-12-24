# Twiggy Genie — Deployment & Production Operations Guide

Twiggy Genie is deployed at **₹0 cost** on **Vercel (Hobby / free tier)** + **Neon PostgreSQL (free tier)** + **Google Gemini API (`gemini-3.5-flash-lite`, free tier)**.

> **Budget guarantee:** Do not enable billing, paid add-ons, or paid API tiers on Vercel, Neon, or Google AI Studio.

---

## 1. Live Production Environment

| Resource | Value |
|---|---|
| Public Website | `https://twiggy-genie-eight-cyan.vercel.app` |
| Remote MCP Endpoint | `https://twiggy-genie-eight-cyan.vercel.app/mcp` |
| Evaluation Token Endpoint | `https://twiggy-genie-eight-cyan.vercel.app/api/eval/token` |
| Health Endpoints | `/api/health`, `/api/health/db` |
| GitHub Repository | `https://github.com/nandakishore53/twiggy-genie` (`main`) |
| Vercel Scope / Project | `nanda-kishore4/twiggy-genie` (`hobby` plan) |
| Vercel Region | `cle1` (configured in `vercel.json`) |
| Neon Project / Branch | `twiggy-genie` (`production` branch, `aws-us-east-2`, PostgreSQL 18) |
| Production Migrations | **4 / 4 applied** (additive migrations complete; never reset/reseed) |
| Rollback Deployment ID | `dpl_FRtrqsUpnUVJ2JLBi75sxv37FsoC` (`https://twiggy-genie-litwaplq2-nanda-kishore4.vercel.app`) |
| Deployment Method | Manual **Vercel CLI** (`vercel deploy --prod --yes --scope nanda-kishore4`) |

> Note: Production uses manual Vercel CLI deployments rather than the Vercel GitHub App integration. The `TEST_DATABASE_URL*` variables are intentionally **never** configured in Vercel production.

---

## 2. Deployment Architecture Summary

- **Framework:** Next.js `16.5.3` (App Router, Turbopack, `cacheComponents: true`, `partialPrefetching: true`)
- **Runtime:** Node.js serverless route handlers (`maxDuration = 60` exported explicitly on `/mcp`, `/api/chat`, `/api/chat/stream`, `/api/chat/action`, and `/api/orders/[orderId]/stream`)
- **Database:** Neon PostgreSQL (`@prisma/adapter-neon` + `@neondatabase/serverless` + `ws` over pooled runtime URL `DATABASE_URL`)
- **Build command:** `prisma generate && next build` (runs cleanly without `dataset/` or LLM secrets)
- **Public MCP endpoint:** `/mcp` (stateless Streamable HTTP transport via official `@modelcontextprotocol/sdk`, per-user bearer auth, exact 8 mandatory tools)
- **Order lifecycle simulator:** Pure timestamp-based computation (`buildOrderTimeline`) — **zero** background cron jobs, **zero** in-memory timers, **zero** persistent Node processes required.
- **Official dataset:** Excluded from Git (`/dataset/`). Runtime catalogue queries execute exclusively against Neon PostgreSQL (`120` restaurants, `3,000` dishes). Zero `fs.*` or `dataset/` imports exist under `src/`.

---

## 3. Production Environment Variable Names (No Values!)

Configured inside **Vercel → Project Settings → Environment Variables (Production)**. **Never commit real values.**

| Variable Name | Required? | Status in Production | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Required | Configured (Hidden) | Neon PostgreSQL **pooled** (`-pooler`) connection string for runtime queries. |
| `JWT_SECRET` | Required | Configured (Hidden) | Fresh production-only ≥32-byte `base64url` secret signing session & bearer JWTs. |
| `PENDING_ACTION_ENCRYPTION_KEY` | Required | Configured (Hidden) | Distinct production-only 32-byte `base64url` key (AES-256-GCM) encrypting opaque MCP tokens in `PendingAction`. |
| `GEMINI_API_KEY` | Required for AI | Configured (Hidden) | Free-tier Google AI Studio API key. |
| `GEMINI_MODEL` | Optional | `gemini-3.5-flash-lite` | Free-tier Gemini model ID. |
| `APP_URL` | Required | `https://twiggy-genie-eight-cyan.vercel.app` | Stable public HTTPS origin (no trailing slash). |
| `MCP_INTERNAL_BASE_URL` | Recommended | `https://twiggy-genie-eight-cyan.vercel.app` | Trusted HTTPS base URL for Genie's internal `/mcp` calls. |
| `TEST_DATABASE_URL` | Local / CI only | **NOT set in prod** | Isolated Neon `test` branch pooled URL. |
| `TEST_DATABASE_URL_UNPOOLED` | Local / CI only | **NOT set in prod** | Isolated Neon `test` branch unpooled URL. |

---

## 4. Production Database Migrations (Applied)

All 4 additive Prisma migrations are applied on both Neon `production` and `test` branches:

1. `20261221000000_init`
2. `20261221000001_cart_approval_challenges`
3. `20261222000002_order_restaurant_snapshot`
4. `20261222000003_agent_conversations_pending_actions`

**Operational safety rules:**
- Never run `prisma migrate reset`, `prisma db push --force-reset`, or reseed over an already-populated `production` database (`120` restaurants / `3,000` dishes already present).
- Preserve all real user accounts and orders in production; clean up only exact synthetic test user IDs after smoke verification.
- Take a Neon snapshot/branch backup before any future schema migration.

---

## 5. Manual Redeployment Workflow (Vercel CLI)

```powershell
# 1. Confirm clean repository & verified commit
git status --short
git rev-parse HEAD

# 2. Verify production environment variable names (values remain hidden)
vercel env ls --environment production --scope nanda-kishore4

# 3. Redeploy to the existing production project (preserves stable domain)
vercel deploy --prod --yes --scope nanda-kishore4
```

### Rollback Procedure

If a critical regression occurs after redeployment, immediately promote the previous known-good deployment (`dpl_FRtrqsUpnUVJ2JLBi75sxv37FsoC`) in the Vercel Dashboard or via CLI:

```powershell
vercel promote dpl_FRtrqsUpnUVJ2JLBi75sxv37FsoC --scope nanda-kishore4
```

---

## 6. Post-Deploy Verification Checklist

1. `GET /`, `GET /login`, `GET /signup` return `HTTP 200` anonymously (no deployment protection).
2. `GET /genie` redirects unauthenticated visitors to `/login`.
3. `GET /api/health` returns `200` (`"version": "1.0.0"`), `GET /api/health/db` returns `200` (`120` restaurants, `3,000` dishes).
4. `POST /api/eval/token` returns `HTTP 200` with exact `{ "token": "..." }`.
5. `POST /mcp` rejects unauthenticated/invalid tokens with `401` and exposes exact 8 tools when authenticated.
6. End-to-end Playwright workflow passes (signup, onboarding, EN/Hinglish search, cart, budget approval, preview, confirm, tracking, conversational cancel, refresh cancelled card without SSE `500`, Voice Mode controls visible, logout).
7. Delete only the exact synthetic test user IDs created during verification and re-verify row counts.

---

## 7. Official Dataset Reproduction (Local Seeding & Evals Only)

The official dataset directory (`/dataset/`) is excluded from Git. To reproduce seeding or evaluations locally:

1. Place the official India AI Open 2026 Round 2 dataset files inside `<repo-root>/dataset/`.
2. Verify integrity:
   ```powershell
   npm run dataset:validate
   npm run eval:validate
   ```
   Expected `intents.json` SHA-256: `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc`.
3. Seed an empty Neon database only once (idempotent):
   ```powershell
   npm run db:seed
   npm run db:verify
   ```
