import { neonConfig } from "@neondatabase/serverless";
import { PrismaNeon } from "@prisma/adapter-neon";
import ws from "ws";
import { PrismaClient } from "@/generated/prisma/client";
import { getDatabaseEnv } from "@/lib/env";

// Enable WebSocket transport in Node.js runtimes (required for Neon interactive transactions).
neonConfig.webSocketConstructor = ws;

const globalForPrisma = globalThis as typeof globalThis & {
  __twiggyPrisma?: PrismaClient;
  __twiggyPrismaUrl?: string;
};

function createPrismaClient(connectionString: string): PrismaClient {
  const adapter = new PrismaNeon({ connectionString });
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

/**
 * Lazily returns a singleton PrismaClient backed by Neon's pooled connection string.
 * Reuses the pool across warm serverless invocations and production server requests,
 * while recreating automatically if DATABASE_URL changes (e.g. isolated test runners).
 * Safe to import during static builds because no connection is created until called.
 */
export function getDb(): PrismaClient {
  const { DATABASE_URL } = getDatabaseEnv();
  if (
    globalForPrisma.__twiggyPrisma &&
    globalForPrisma.__twiggyPrismaUrl === DATABASE_URL
  ) {
    return globalForPrisma.__twiggyPrisma;
  }
  if (globalForPrisma.__twiggyPrisma) {
    // Fire-and-forget cleanup of superseded pool when switching database URLs.
    void globalForPrisma.__twiggyPrisma.$disconnect().catch(() => {});
  }
  const client = createPrismaClient(DATABASE_URL);
  globalForPrisma.__twiggyPrisma = client;
  globalForPrisma.__twiggyPrismaUrl = DATABASE_URL;
  return client;
}

/** Cleanly disconnects the active PrismaClient (useful in CLI scripts). */
export async function disconnectDb(): Promise<void> {
  if (globalForPrisma.__twiggyPrisma) {
    await globalForPrisma.__twiggyPrisma.$disconnect();
    globalForPrisma.__twiggyPrisma = undefined;
    globalForPrisma.__twiggyPrismaUrl = undefined;
  }
}
