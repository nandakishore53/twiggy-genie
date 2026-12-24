import { NextResponse } from "next/server";

/**
 * Lightweight application health endpoint.
 * Intentionally does NOT claim database connectivity without checking it,
 * and never exposes secrets or environment values.
 */
export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      service: "twiggy-genie",
      version: "1.0.0",
      database: "not_checked",
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
