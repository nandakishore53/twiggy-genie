import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { disconnectDb, getDb } from "@/lib/db/client";

loadLocalEnv();

/**
 * Opt-in seed idempotency test.
 * Refuses to run unless ALLOW_SEED_TEST=1 is explicitly set so normal test runs
 * never reseed a shared or production database.
 */
const allowSeedTest =
  process.env.ALLOW_SEED_TEST === "1" && Boolean(process.env.DATABASE_URL?.trim());

describe.skipIf(!allowSeedTest)("Opt-in database seed idempotency", () => {
  afterAll(async () => {
    await disconnectDb();
  });

  it(
    "preserves exact catalogue counts across repeated seed executions",
    async () => {
      const db = getDb();
      const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
      execFileSync(npmBin, ["run", "db:seed"], {
        stdio: "pipe",
        shell: process.platform === "win32",
        env: {
          ...process.env,
          ComSpec: process.env.ComSpec || "C:\\WINDOWS\\system32\\cmd.exe",
        },
      });

      const [restaurants, dishes] = await Promise.all([
        db.restaurant.count(),
        db.dish.count(),
      ]);
      expect(restaurants).toBe(120);
      expect(dishes).toBe(3000);
    },
    60_000,
  );
});
