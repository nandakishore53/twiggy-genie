import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import { SignJWT } from "jose";
import {
  JWT_ALGORITHM,
  JWT_AUDIENCE_BEARER,
  JWT_AUDIENCE_SESSION,
  JWT_ISSUER,
  signEvalToken,
  signSessionToken,
} from "@/lib/auth/jwt";
import { getAuthEnv } from "@/lib/env";
import { POST as createEvalToken } from "@/app/api/eval/token/route";
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  POST as mcpPost,
  PUT as mcpPut,
} from "@/app/mcp/route";

loadLocalEnv();

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  assertDistinctTestDatabaseUrl(testDatabaseUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);
  process.env.DATABASE_URL = testDatabaseUrl;
}

const hasIsolatedTestDb = Boolean(testDatabaseUrl);

const MCP_ACCEPT = "application/json, text/event-stream";

function mcpReq(body: unknown, token?: string, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: MCP_ACCEPT,
    ...extraHeaders,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request("http://127.0.0.1:3130/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function issueEvalToken(body: Record<string, unknown>) {
  const res = await createEvalToken(
    new Request("http://127.0.0.1:3130/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  expect(res.status).toBe(200);
  const json = (await res.json()) as { token: string };
  expect(Object.keys(json)).toEqual(["token"]);
  return json.token;
}

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 3A — MCP Streamable HTTP transport & authentication (isolated test DB)",
  () => {
    const createdUserIds: string[] = [];

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        const db = getDb();
        await db.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.orderConfirmation.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cartApprovalChallenge.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.address.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("enforces Bearer authentication (missing, invalid, expired, tampered, cookie-only, wrong audience)", async () => {
      const initPayload = {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
      };

      // 1. Missing bearer token
      const missingRes = await mcpPost(mcpReq(initPayload));
      expect(missingRes.status).toBe(401);
      expect(missingRes.headers.get("www-authenticate")).toContain("Bearer");

      // 2. Invalid bearer token
      const invalidRes = await mcpPost(mcpReq(initPayload, "not-a-jwt"));
      expect(invalidRes.status).toBe(401);
      expect(invalidRes.headers.get("www-authenticate")).toContain("invalid_token");

      // 3. Expired bearer token
      const db = getDb();
      const user = await db.user.create({
        data: {
          name: `McpAuth ${crypto.randomBytes(3).toString("hex")}`,
          userType: "EVAL",
          isEvalUser: true,
          diet: "veg",
          allergens: [],
          city: "Bengaluru",
          cart: { create: {} },
        },
      });
      createdUserIds.push(user.id);

      const expiredToken = await new SignJWT({ purpose: "eval" })
        .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
        .setIssuer(JWT_ISSUER)
        .setAudience(JWT_AUDIENCE_BEARER)
        .setSubject(user.id)
        .setJti(crypto.randomUUID())
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(new TextEncoder().encode(getAuthEnv().JWT_SECRET));
      const expRes = await mcpPost(mcpReq(initPayload, expiredToken));
      expect(expRes.status).toBe(401);

      // 4. Tampered bearer token
      const validToken = await signEvalToken(user.id);
      const parts = validToken.split(".");
      const tampered = `${parts[0]}.${parts[1]}.tamperedSignatureXYZ`;
      const tampRes = await mcpPost(mcpReq(initPayload, tampered));
      expect(tampRes.status).toBe(401);

      // 5. Cookie-only auth rejected on /mcp
      const sessionTok = await signSessionToken(user.id);
      const cookieRes = await mcpPost(
        mcpReq(initPayload, undefined, {
          Cookie: `twiggy_session=${sessionTok}`,
        }),
      );
      expect(cookieRes.status).toBe(401);

      // 6. Wrong audience rejected on /mcp (web session token used as Bearer)
      expect(JWT_AUDIENCE_SESSION).not.toBe(JWT_AUDIENCE_BEARER);
      const wrongAudRes = await mcpPost(mcpReq(initPayload, sessionTok));
      expect(wrongAudRes.status).toBe(401);

      // 7. Valid eval token initializes cleanly
      const okRes = await mcpPost(mcpReq(initPayload, validToken));
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("content-type")).toContain("application/json");
      expect(okRes.headers.get("cache-control")).toBe("no-store");
      const okJson = (await okRes.json()) as {
        result: { serverInfo: { name: string }; protocolVersion: string };
      };
      expect(okJson.result.serverInfo.name).toBe("twiggy-genie");
      expect(okJson.result.protocolVersion).toBeTruthy();
    }, 30_000);

    it("lists exactly 8 required competition tools with accurate annotations and schemas", async () => {
      const token = await issueEvalToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 300,
      });

      const listRes = await mcpPost(
        mcpReq({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, token),
      );
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        result: {
          tools: Array<{
            name: string;
            title?: string;
            description?: string;
            inputSchema: Record<string, unknown>;
            outputSchema?: Record<string, unknown>;
            annotations?: {
              readOnlyHint?: boolean;
              destructiveHint?: boolean;
              idempotentHint?: boolean;
            };
          }>;
        };
      };

      const names = listJson.result.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      const byName = new Map(listJson.result.tools.map((t) => [t.name, t]));
      for (const tool of listJson.result.tools) {
        expect(tool.description?.length ?? 0).toBeGreaterThan(40);
        expect(tool.inputSchema?.type).toBe("object");
        expect(tool.outputSchema?.type).toBe("object");
      }

      // Accurate read-only / state-changing / destructive / idempotency hints
      for (const ro of ["search_restaurants", "get_menu", "view_cart", "track_order"]) {
        expect(byName.get(ro)?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get(ro)?.annotations?.destructiveHint).toBe(false);
      }
      expect(byName.get("add_to_cart")?.annotations?.idempotentHint).toBe(false);
      expect(byName.get("add_to_cart")?.annotations?.readOnlyHint).toBe(false);
      expect(byName.get("preview_order")?.annotations?.readOnlyHint).toBe(false);
      expect(byName.get("place_order")?.annotations?.readOnlyHint).toBe(false);
      expect(byName.get("cancel_order")?.annotations?.destructiveHint).toBe(true);

      // Unknown tool (SDK 1.32.3 returns CallToolResult with isError: true)
      const unknownRes = await mcpPost(
        mcpReq(
          {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "nonexistent_tool", arguments: {} },
          },
          token,
        ),
      );
      const unknownJson = (await unknownRes.json()) as {
        result?: { isError?: boolean; content?: Array<{ text?: string }> };
        error?: { code: number };
      };
      expect(unknownJson.result?.isError).toBe(true);
      expect(unknownJson.result?.content?.[0]?.text ?? "").toContain("not found");

      // Invalid tool input (SDK validates inputSchema before invoking handler)
      const badInputRes = await mcpPost(
        mcpReq(
          {
            jsonrpc: "2.0",
            id: 30,
            method: "tools/call",
            params: {
              name: "search_restaurants",
              arguments: { max_spice: 99, veg_only: "true" },
            },
          },
          token,
        ),
      );
      const badInputJson = (await badInputRes.json()) as {
        result?: { isError?: boolean };
      };
      expect(badInputJson.result?.isError).toBe(true);

      // Invalid JSON-RPC message
      const badRpcRes = await mcpPost(mcpReq({ hello: "world" }, token));
      expect(badRpcRes.status).toBe(400);

      // Invalid content negotiation (missing text/event-stream)
      const badAccept = await mcpPost(
        new Request("http://127.0.0.1:3130/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/plain",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list" }),
        }),
      );
      expect(badAccept.status).toBe(406);

      // Unsupported HTTP methods on stateless endpoint
      const getRes = await mcpGet(
        new Request("http://127.0.0.1:3130/mcp", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(getRes.status).toBe(405);
      expect(getRes.headers.get("allow")).toContain("POST");

      const delRes = await mcpDelete(
        new Request("http://127.0.0.1:3130/mcp", {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(delRes.status).toBe(405);

      const putRes = await mcpPut(
        new Request("http://127.0.0.1:3130/mcp", {
          method: "PUT",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(putRes.status).toBe(405);

      // Track eval user for cleanup
      const db = getDb();
      const evalUsers = await db.user.findMany({
        where: { isEvalUser: true, city: "Bengaluru", defaultBudgetInr: 300 },
        select: { id: true },
      });
      createdUserIds.push(...evalUsers.map((u) => u.id));
    }, 30_000);
  },
);
