import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import { POST as signupHandler } from "@/app/api/auth/signup/route";
import { POST as loginHandler } from "@/app/api/auth/login/route";
import { POST as logoutHandler } from "@/app/api/auth/logout/route";
import { GET as meHandler } from "@/app/api/auth/me/route";
import {
  GET as getProfileHandler,
  PATCH as patchProfileHandler,
} from "@/app/api/profile/route";
import {
  GET as getAddressesHandler,
  POST as postAddressHandler,
} from "@/app/api/profile/addresses/route";
import {
  DELETE as deleteAddressHandler,
  PATCH as patchAddressHandler,
} from "@/app/api/profile/addresses/[id]/route";
import { POST as evalTokenHandler } from "@/app/api/eval/token/route";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { _resetRateLimiterForTests } from "@/lib/auth/rate-limit";

loadLocalEnv();

/**
 * Write-based integration tests strictly require an explicit TEST_DATABASE_URL
 * so automated runs never silently write synthetic users to production DATABASE_URL.
 */
const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  assertDistinctTestDatabaseUrl(testDatabaseUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);
  process.env.DATABASE_URL = testDatabaseUrl;
}

const hasEnv =
  Boolean(testDatabaseUrl) &&
  Boolean(process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32);

function extractCookiePair(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected Set-Cookie header");
  const pair = setCookie.split(";")[0];
  if (!pair || !pair.startsWith(`${SESSION_COOKIE_NAME}=`)) {
    throw new Error(`Unexpected cookie header: ${setCookie}`);
  }
  return pair;
}

describe.skipIf(!hasEnv)("Phase 2A Auth, Profile, Address & Eval Token integration", () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    const db = getDb();
    if (createdUserIds.length > 0) {
      // Remove only synthetic users created during this test run (preserve official catalogue).
      await db.orderConfirmation.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await db.address.deleteMany({ where: { userId: { in: createdUserIds } } });
      await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    _resetRateLimiterForTests();
    await disconnectDb();
  });

  it(
    "handles signup, duplicate email, login, me, profile, confirmation invalidation, addresses, and logout",
    async () => {
    const runTag = crypto.randomBytes(4).toString("hex");
    const emailA = `phase2a-a-${runTag}@example.com`;
    const emailB = `phase2a-b-${runTag}@example.com`;
    const password = "ExampleStrongPassword123!";

    // 1. Signup user A with uppercase email + allergen alias
    const signupRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Test User A",
          email: `  ${emailA.toUpperCase()} `,
          password,
          diet: "veg",
          allergens: ["Peanuts"],
          budget: 500,
          city: "Bengaluru",
        }),
      }),
    );
    expect(signupRes.status).toBe(201);
    const signupJson = (await signupRes.json()) as {
      user: {
        id: string;
        email: string;
        allergens: string[];
        defaultBudgetInr: number;
        passwordHash?: string;
      };
    };
    expect(signupJson.user.email).toBe(emailA);
    expect(signupJson.user.allergens).toEqual(["peanut"]);
    expect(signupJson.user.defaultBudgetInr).toBe(500);
    expect(signupJson.user.passwordHash).toBeUndefined();
    const userAId = signupJson.user.id;
    createdUserIds.push(userAId);
    const cookieA = extractCookiePair(signupRes);

    // 2. Duplicate email -> 409
    const dupRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Dup", email: emailA, password }),
      }),
    );
    expect(dupRes.status).toBe(409);

    // 3. Signup user B for cross-user ownership checks
    const signupBRes = await signupHandler(
      new Request("http://localhost:3000/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Test User B", email: emailB, password }),
      }),
    );
    expect(signupBRes.status).toBe(201);
    const userBId = ((await signupBRes.json()) as { user: { id: string } }).user.id;
    createdUserIds.push(userBId);
    const cookieB = extractCookiePair(signupBRes);

    // 4. Wrong password & missing email return generic 401
    const wrongPwRes = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: emailA, password: "WrongPassword123!" }),
      }),
    );
    const missingEmailRes = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: `missing-${runTag}@example.com`,
          password,
        }),
      }),
    );
    expect(wrongPwRes.status).toBe(401);
    expect(missingEmailRes.status).toBe(401);
    const wrongPwBody = (await wrongPwRes.json()) as { error: { message: string } };
    const missingBody = (await missingEmailRes.json()) as { error: { message: string } };
    expect(wrongPwBody.error.message).toBe(missingBody.error.message);

    // 5. Valid login + /api/auth/me + unauthenticated /api/auth/me
    const loginRes = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: emailA, password }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const meRes = await meHandler(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { cookie: cookieA },
      }),
    );
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get("cache-control")).toBe("no-store");

    const unauthRes = await meHandler(
      new Request("http://localhost:3000/api/auth/me"),
    );
    expect(unauthRes.status).toBe(401);

    // 6. Seed a pending OrderConfirmation for user A, update profile, assert invalidated
    const db = getDb();
    const cartA = await db.cart.findUniqueOrThrow({ where: { userId: userAId } });
    const conf = await db.orderConfirmation.create({
      data: {
        userId: userAId,
        cartId: cartA.id,
        cartVersion: cartA.version,
        restaurantId: "R001",
        tokenHash: crypto.randomBytes(32).toString("hex"),
        cartSnapshotHash: "snap-hash",
        cartSnapshot: {},
        subtotalInr: 343,
        totalInr: 343,
        addressSnapshot: {},
        constraintsSnapshot: {},
        stage: "PREVIEWED",
        expiresAt: new Date(Date.now() + 300_000),
      },
    });

    const patchRes = await patchProfileHandler(
      new Request("http://localhost:3000/api/profile", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: cookieA,
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          diet: "jain",
          allergens: ["Peanuts", "Tree nuts"],
          budget: 650,
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      invalidatedConfirmations: number;
      user: { diet: string; allergens: string[]; defaultBudgetInr: number };
    };
    expect(patchBody.invalidatedConfirmations).toBe(1);
    expect(patchBody.user.diet).toBe("jain");
    expect(patchBody.user.allergens).toEqual(["peanut", "tree_nut"]);
    expect(patchBody.user.defaultBudgetInr).toBe(650);

    const confAfter = await db.orderConfirmation.findUniqueOrThrow({
      where: { id: conf.id },
    });
    expect(confAfter.stage).toBe("INVALIDATED");
    expect(confAfter.invalidatedAt).not.toBeNull();

    // 7. Address CRUD, default switching, promotion on delete, cross-user denial
    const addr1Res = await postAddressHandler(
      new Request("http://localhost:3000/api/profile/addresses", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookieA,
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          label: "Home",
          street: "12 Indiranagar 100ft Rd",
          city: "Bengaluru",
          lat: 12.9784,
          lng: 77.6408,
        }),
      }),
    );
    expect(addr1Res.status).toBe(201);
    const addr1 = ((await addr1Res.json()) as { address: { id: string; isDefault: boolean } }).address;
    expect(addr1.isDefault).toBe(true);

    const addr2Res = await postAddressHandler(
      new Request("http://localhost:3000/api/profile/addresses", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: cookieA,
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({
          label: "Office",
          street: "Koramangala 4th Block",
          city: "Bengaluru",
          lat: 12.9352,
          lng: 77.6245,
          isDefault: true,
        }),
      }),
    );
    expect(addr2Res.status).toBe(201);
    const addr2 = ((await addr2Res.json()) as { address: { id: string; isDefault: boolean } }).address;
    expect(addr2.isDefault).toBe(true);

    // User B cannot modify or delete User A's address
    const hijackPatch = await patchAddressHandler(
      new Request(`http://localhost:3000/api/profile/addresses/${addr2.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: cookieB,
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ label: "Hijacked" }),
      }),
      { params: Promise.resolve({ id: addr2.id }) },
    );
    expect(hijackPatch.status).toBe(404);

    const hijackDelete = await deleteAddressHandler(
      new Request(`http://localhost:3000/api/profile/addresses/${addr2.id}`, {
        method: "DELETE",
        headers: { cookie: cookieB, origin: "http://localhost:3000" },
      }),
      { params: Promise.resolve({ id: addr2.id }) },
    );
    expect(hijackDelete.status).toBe(404);

    // User A deletes default addr2 -> addr1 promoted to default
    const delRes = await deleteAddressHandler(
      new Request(`http://localhost:3000/api/profile/addresses/${addr2.id}`, {
        method: "DELETE",
        headers: { cookie: cookieA, origin: "http://localhost:3000" },
      }),
      { params: Promise.resolve({ id: addr2.id }) },
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { promotedDefaultId: string | null };
    expect(delBody.promotedDefaultId).toBe(addr1.id);

    const listRes = await getAddressesHandler(
      new Request("http://localhost:3000/api/profile/addresses", {
        headers: { cookie: cookieA },
      }),
    );
    const listBody = (await listRes.json()) as {
      addresses: Array<{ id: string; isDefault: boolean }>;
    };
    expect(listBody.addresses).toHaveLength(1);
    expect(listBody.addresses[0]?.isDefault).toBe(true);

    // Profile GET includes user + addresses
    const profRes = await getProfileHandler(
      new Request("http://localhost:3000/api/profile", {
        headers: { cookie: cookieA },
      }),
    );
    expect(profRes.status).toBe(200);

    // Logout clears cookie
    const logoutRes = await logoutHandler(
      new Request("http://localhost:3000/api/auth/logout", {
        method: "POST",
        headers: { cookie: cookieA, origin: "http://localhost:3000" },
      }),
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
    },
    60_000,
  );

  it(
    "issues isolated eval tokens with exact response contract across all diets",
    async () => {
    const payload = {
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    };

    const res1 = await evalTokenHandler(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    const res2 = await evalTokenHandler(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const body1 = (await res1.json()) as Record<string, unknown>;
    const body2 = (await res2.json()) as Record<string, unknown>;
    expect(Object.keys(body1)).toEqual(["token"]);
    expect(Object.keys(body2)).toEqual(["token"]);

    const token1 = body1.token as string;
    const token2 = body2.token as string;
    expect(token1).not.toBe(token2);

    const me1 = await meHandler(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { authorization: `Bearer ${token1}` },
      }),
    );
    const me2 = await meHandler(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { authorization: `Bearer ${token2}` },
      }),
    );
    expect(me1.status).toBe(200);
    expect(me2.status).toBe(200);
    const u1 = ((await me1.json()) as { user: { id: string; isEvalUser: boolean } }).user;
    const u2 = ((await me2.json()) as { user: { id: string; isEvalUser: boolean } }).user;
    createdUserIds.push(u1.id, u2.id);

    expect(u1.id).not.toBe(u2.id);
    expect(u1.isEvalUser).toBe(true);
    expect(u2.isEvalUser).toBe(true);

    // Optional budget omitted + eggetarian + empty allergens
    const res3 = await evalTokenHandler(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          diet: "eggetarian",
          allergens: [],
          city: "Chennai",
        }),
      }),
    );
    expect(res3.status).toBe(200);
    const t3 = ((await res3.json()) as { token: string }).token;
    const me3 = await meHandler(
      new Request("http://localhost:3000/api/auth/me", {
        headers: { authorization: `Bearer ${t3}` },
      }),
    );
    const u3 = ((await me3.json()) as {
      user: { id: string; diet: string; defaultBudgetInr: number | null };
    }).user;
    createdUserIds.push(u3.id);
    expect(u3.diet).toBe("eggetarian");
    expect(u3.defaultBudgetInr).toBeNull();

    // Eval user cannot log in via password login even if email supplied
    const badLogin = await loginHandler(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "eval-no-login@example.com",
          password: "ExampleStrongPassword123!",
        }),
      }),
    );
    expect(badLogin.status).toBe(401);

    // Invalid eval payload rejected
    const invalidEval = await evalTokenHandler(
      new Request("http://localhost:3000/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ diet: "vegan", city: "Bengaluru" }),
      }),
    );
    expect(invalidEval.status).toBe(400);
    },
    60_000,
  );
});
