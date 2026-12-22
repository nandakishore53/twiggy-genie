import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  JWT_AUDIENCE_BEARER,
  JWT_AUDIENCE_SESSION,
  JWT_ISSUER,
  signEvalToken,
  signSessionToken,
  verifyAuthJwt,
} from "@/lib/auth/jwt";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { verifyCsrfOrigin } from "@/lib/auth/session";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import { allergensListSchema } from "@/lib/validation/allergens";
import { loginSchema, signupSchema } from "@/lib/validation/auth";
import {
  createAddressSchema,
  evalTokenRequestSchema,
  updateProfileSchema,
} from "@/lib/validation/profile";

const TEST_SECRET = "unit-test-secret-key-with-at-least-32-characters!!";
let prevSecret: string | undefined;

beforeAll(() => {
  prevSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = TEST_SECRET;
});

afterAll(() => {
  if (prevSecret === undefined) {
    delete process.env.JWT_SECRET;
  } else {
    process.env.JWT_SECRET = prevSecret;
  }
});

describe("password hashing & validation", () => {
  it("hashes and verifies valid passwords and rejects wrong passwords", async () => {
    const hash = await hashPassword("ExampleStrongPassword123!");
    expect(hash).not.toContain("ExampleStrongPassword123!");
    expect(await verifyPassword("ExampleStrongPassword123!", hash)).toBe(true);
    expect(await verifyPassword("WrongPassword123!", hash)).toBe(false);
    expect(await verifyPassword("ExampleStrongPassword123!", null)).toBe(false);
  });

  it("enforces bcrypt 72-byte limit", async () => {
    const tooLong = "a".repeat(73);
    expect(
      signupSchema.safeParse({
        name: "Test",
        email: "t@example.com",
        password: tooLong,
      }).success,
    ).toBe(false);
    await expect(hashPassword(tooLong)).rejects.toThrow(/72 bytes/);
    expect(await verifyPassword(tooLong, "$2b$12$invalid")).toBe(false);
  });

  it("normalizes email and rejects invalid email / short password / privileged fields", () => {
    const ok = signupSchema.safeParse({
      name: "Nanda",
      email: "  NANDA@Example.COM ",
      password: "StrongPassword123!",
      diet: "veg",
      allergens: ["Peanuts", "Tree nuts", "PEANUT"],
      budget: 500,
      city: "Bengaluru",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe("nanda@example.com");
      expect(ok.data.allergens).toEqual(["peanut", "tree_nut"]);
    }

    expect(
      signupSchema.safeParse({
        name: "Test",
        email: "not-an-email",
        password: "StrongPassword123!",
      }).success,
    ).toBe(false);

    expect(
      signupSchema.safeParse({
        name: "Test",
        email: "t@example.com",
        password: "short",
      }).success,
    ).toBe(false);

    expect(
      signupSchema.safeParse({
        name: "Test",
        email: "t@example.com",
        password: "StrongPassword123!",
        isEvalUser: true,
      }).success,
    ).toBe(false);

    expect(
      loginSchema.safeParse({
        email: "t@example.com",
        password: "StrongPassword123!",
        userType: "EVAL",
      }).success,
    ).toBe(false);
  });
});

describe("JWT signing & strict verification", () => {
  it("signs and verifies session and eval tokens without profile claims", async () => {
    const sessionToken = await signSessionToken("user_123");
    const claims = await verifyAuthJwt(sessionToken, {
      expectedAudience: JWT_AUDIENCE_SESSION,
      allowedPurposes: ["session"],
    });
    expect(claims.sub).toBe("user_123");
    expect(claims.purpose).toBe("session");
    expect(claims.iss).toBe(JWT_ISSUER);
    expect(claims.aud).toBe(JWT_AUDIENCE_SESSION);
    expect(claims.jti.length).toBeGreaterThan(10);

    // Ensure session token cannot be used as bearer/eval token.
    await expect(
      verifyAuthJwt(sessionToken, {
        expectedAudience: JWT_AUDIENCE_BEARER,
        allowedPurposes: ["eval", "api"],
      }),
    ).rejects.toThrow();

    const evalToken = await signEvalToken("eval_456");
    const evalClaims = await verifyAuthJwt(evalToken, {
      expectedAudience: JWT_AUDIENCE_BEARER,
      allowedPurposes: ["eval", "api"],
    });
    expect(evalClaims.sub).toBe("eval_456");
    expect(evalClaims.purpose).toBe("eval");

    // Ensure eval token cannot be used as browser session token.
    await expect(
      verifyAuthJwt(evalToken, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();
  });

  it("rejects malformed, tampered, expired, wrong-issuer, and wrong-audience tokens", async () => {
    await expect(
      verifyAuthJwt("not-a-jwt", {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();

    const valid = await signSessionToken("user_1");
    const parts = valid.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]?.slice(0, -2)}xx`;
    await expect(
      verifyAuthJwt(tampered, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();

    const key = new TextEncoder().encode(TEST_SECRET);
    const expired = await new SignJWT({ purpose: "session" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE_SESSION)
      .setSubject("user_1")
      .setJti("jti-expired")
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(key);

    await expect(
      verifyAuthJwt(expired, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();

    const badIssuer = await new SignJWT({ purpose: "session" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("evil-issuer")
      .setAudience(JWT_AUDIENCE_SESSION)
      .setSubject("user_1")
      .setJti("jti-iss")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);

    await expect(
      verifyAuthJwt(badIssuer, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();

    const badAud = await new SignJWT({ purpose: "session" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(JWT_ISSUER)
      .setAudience("wrong-audience")
      .setSubject("user_1")
      .setJti("jti-aud")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);

    await expect(
      verifyAuthJwt(badAud, {
        expectedAudience: JWT_AUDIENCE_SESSION,
        allowedPurposes: ["session"],
      }),
    ).rejects.toThrow();
  });
});

describe("allergens, profile, address, eval schemas, CSRF, and centroids", () => {
  it("normalizes known aliases and rejects unsupported allergens explicitly", () => {
    expect(allergensListSchema.parse(["Peanuts", "Tree nuts", "soya"])).toEqual(
      ["peanut", "tree_nut", "soy"],
    );
    const unknown = allergensListSchema.safeParse(["peanut", "sesame"]);
    expect(unknown.success).toBe(false);
    if (!unknown.success) {
      expect(unknown.error.issues[0]?.message).toContain("sesame");
    }
  });

  it("rejects invalid diet, negative budget, ownership tampering, and invalid coordinates", () => {
    expect(updateProfileSchema.safeParse({ diet: "vegan" }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ budget: -100 }).success).toBe(false);
    expect(
      updateProfileSchema.safeParse({ userId: "other-user", name: "Hack" })
        .success,
    ).toBe(false);
    expect(
      createAddressSchema.safeParse({
        street: "MG Road",
        city: "Bengaluru",
        lat: 99,
        lng: 77.5,
      }).success,
    ).toBe(false);
    expect(
      createAddressSchema.safeParse({
        street: "MG Road",
        city: "Bengaluru",
        lat: 12.97,
        lng: 77.59,
        userId: "other-user",
      }).success,
    ).toBe(false);
  });

  it("validates eval token requests with optional budget", () => {
    const noBudget = evalTokenRequestSchema.safeParse({
      diet: "jain",
      city: "Mumbai",
    });
    expect(noBudget.success).toBe(true);
    if (noBudget.success) {
      expect(noBudget.data.allergens).toEqual([]);
      expect(noBudget.data.budget).toBeUndefined();
    }
    expect(getCityCentroid("Bengaluru").isApproximate).toBe(true);
  });

  it("rejects cross-origin state-changing requests via CSRF check", () => {
    const crossSite = new Request("http://localhost:3000/api/profile", {
      method: "PATCH",
      headers: { origin: "https://evil.example" },
    });
    expect(() => verifyCsrfOrigin(crossSite)).toThrow(/Cross-site/);

    const sameOrigin = new Request("http://localhost:3000/api/profile", {
      method: "PATCH",
      headers: { origin: "http://localhost:3000" },
    });
    expect(() => verifyCsrfOrigin(sameOrigin)).not.toThrow();
  });
});
