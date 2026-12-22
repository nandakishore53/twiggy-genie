import crypto from "node:crypto";
import { AppError } from "@/lib/api/errors";
import { requireBearerAuth } from "@/lib/auth/require-user";
import { getAppEnv } from "@/lib/env";
import type { McpRequestContext } from "@/lib/mcp/context";

function parseOriginSafely(raw: string): string | null {
  try {
    return new URL(raw).origin.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>();
  const requestOrigin = parseOriginSafely(request.url);
  if (requestOrigin) allowed.add(requestOrigin);

  try {
    const appOrigin = parseOriginSafely(getAppEnv().APP_URL);
    if (appOrigin) allowed.add(appOrigin);
  } catch {
    // APP_URL may be omitted in minimal test runs.
  }

  const configured = process.env.MCP_ALLOWED_ORIGINS?.trim();
  if (configured) {
    for (const part of configured.split(",")) {
      const origin = parseOriginSafely(part.trim());
      if (origin) allowed.add(origin);
    }
  }

  return allowed;
}

function isLocalhostOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

export function isOriginAllowedForMcp(request: Request): boolean {
  const rawOrigin = request.headers.get("origin");
  // Non-browser MCP clients (Inspector CLI, Cursor, Claude Desktop, eval runners)
  // legitimately omit Origin and must be allowed.
  if (!rawOrigin) return true;

  const origin = parseOriginSafely(rawOrigin);
  if (!origin) return false;

  if (getAllowedOrigins(request).has(origin)) return true;

  if (process.env.NODE_ENV !== "production" && isLocalhostOrigin(origin)) {
    return true;
  }

  return false;
}

export function buildMcpCorsHeaders(request: Request): Record<string, string> {
  const rawOrigin = request.headers.get("origin");
  if (!rawOrigin) return {};
  if (!isOriginAllowedForMcp(request)) return {};

  const origin = parseOriginSafely(rawOrigin);
  if (!origin) return {};

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, Accept, MCP-Protocol-Version",
    "Access-Control-Expose-Headers": "MCP-Protocol-Version, WWW-Authenticate",
    Vary: "Origin",
  };
}

export function createMcpAuthErrorResponse(
  message: string,
  options?: { invalidToken?: boolean; extraHeaders?: Record<string, string> },
): Response {
  const challenge = options?.invalidToken
    ? 'Bearer realm="twiggy-mcp", error="invalid_token"'
    : 'Bearer realm="twiggy-mcp"';

  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message,
      },
      id: null,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "WWW-Authenticate": challenge,
        ...options?.extraHeaders,
      },
    },
  );
}

/**
 * Strictly authenticates remote MCP requests using `Authorization: Bearer <token>`.
 * Rejects cookie-only auth, missing credentials, malformed headers, expired/tampered
 * tokens, wrong issuer/audience, and invalid token purposes. Always reloads the live
 * user profile and default address from PostgreSQL.
 */
export async function authenticateMcpRequest(
  request: Request,
): Promise<
  | { ok: true; context: McpRequestContext }
  | { ok: false; response: Response }
> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.trim()) {
    return {
      ok: false,
      response: createMcpAuthErrorResponse(
        "Authorization bearer token is required for /mcp.",
        { extraHeaders: buildMcpCorsHeaders(request) },
      ),
    };
  }

  try {
    const auth = await requireBearerAuth(request);
    return {
      ok: true,
      context: {
        user: auth.user,
        tokenPurpose: auth.tokenPurpose,
        tokenId: auth.tokenId,
        requestId: crypto.randomUUID(),
      },
    };
  } catch (err) {
    const message =
      err instanceof AppError
        ? err.message
        : "Invalid or expired bearer token.";
    return {
      ok: false,
      response: createMcpAuthErrorResponse(message, {
        invalidToken: true,
        extraHeaders: buildMcpCorsHeaders(request),
      }),
    };
  }
}
