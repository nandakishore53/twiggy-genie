import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";

/**
 * Database readiness endpoint.
 * Executes a lightweight SELECT 1 against Neon PostgreSQL using the shared Prisma client.
 * Never exposes connection strings, hostnames, stack traces, or internal error messages.
 */
export async function GET() {
  try {
    const db = getDb();
    await db.$queryRaw`SELECT 1`;

    return NextResponse.json(
      {
        status: "ok",
        database: "connected",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch {
    return NextResponse.json(
      {
        status: "unavailable",
        database: "disconnected",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  }
}
