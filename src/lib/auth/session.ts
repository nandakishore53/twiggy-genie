import type { NextResponse } from "next/server";
import { SESSION_TOKEN_TTL_SECONDS } from "@/lib/auth/jwt";
import { AppError } from "@/lib/api/errors";

export const SESSION_COOKIE_NAME = "twiggy_session" as const;

export function getSessionCookieOptions(maxAge = SESSION_TOKEN_TTL_SECONDS) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set({
    ...getSessionCookieOptions(SESSION_TOKEN_TTL_SECONDS),
    value: token,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set({
    ...getSessionCookieOptions(0),
    value: "",
    expires: new Date(0),
  });
}

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/**
 * Verifies same-origin requests for cookie-authenticated state-changing endpoints
 * to prevent CSRF attacks. Requests without Origin/Referer are checked conservatively.
 */
export function verifyCsrfOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const allowedOrigins = new Set<string>();
  const requestOrigin = normalizeOrigin(request.url);
  if (requestOrigin) allowedOrigins.add(requestOrigin);

  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || (process.env.NODE_ENV === "production" ? "https" : "http");
  if (host) {
    const derived = normalizeOrigin(`${proto}://${host}`);
    if (derived) allowedOrigins.add(derived);
  }

  if (process.env.APP_URL) {
    const appOrigin = normalizeOrigin(process.env.APP_URL);
    if (appOrigin) allowedOrigins.add(appOrigin);
  }

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    const normalized = normalizeOrigin(originHeader);
    if (!normalized || !allowedOrigins.has(normalized)) {
      throw new AppError("CSRF_REJECTED", "Cross-site request rejected.", 403);
    }
    return;
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader) {
    const normalized = normalizeOrigin(refererHeader);
    if (!normalized || !allowedOrigins.has(normalized)) {
      throw new AppError("CSRF_REJECTED", "Cross-site request rejected.", 403);
    }
    return;
  }

  // Non-browser clients using cookies without Origin/Referer are rejected for state changes
  // when Sec-Fetch-Site indicates cross-site origin.
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site" && fetchSite !== "none") {
    throw new AppError("CSRF_REJECTED", "Cross-site request rejected.", 403);
  }
}

export function extractCookieValue(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      const value = trimmed.slice(eqIdx + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}
