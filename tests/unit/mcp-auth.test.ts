import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { AppError } from "@/lib/api/errors";
import {
  authenticateMcpRequest,
  buildMcpCorsHeaders,
  createMcpAuthErrorResponse,
  isOriginAllowedForMcp,
} from "@/lib/mcp/auth";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";

describe("MCP bearer auth & origin checks (unit)", () => {
  it("allows requests without Origin header (non-browser MCP clients)", () => {
    const req = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
    });
    expect(isOriginAllowedForMcp(req)).toBe(true);
    expect(buildMcpCorsHeaders(req)).toEqual({});
  });

  it("allows same-origin browser requests and rejects untrusted cross-site origins", () => {
    const same = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
      headers: { Origin: "https://twiggy.example.com" },
    });
    expect(isOriginAllowedForMcp(same)).toBe(true);
    expect(buildMcpCorsHeaders(same)["Access-Control-Allow-Origin"]).toBe(
      "https://twiggy.example.com",
    );

    const evil = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
      headers: { Origin: "https://evil-attacker.example" },
    });
    expect(isOriginAllowedForMcp(evil)).toBe(false);
    expect(buildMcpCorsHeaders(evil)).toEqual({});
  });

  it("rejects missing bearer token and cookie-only auth with 401 + WWW-Authenticate", async () => {
    const missing = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
    });
    const res1 = await authenticateMcpRequest(missing);
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.response.status).toBe(401);
      expect(res1.response.headers.get("www-authenticate")).toContain("Bearer");
      expect(res1.response.headers.get("cache-control")).toBe("no-store");
    }

    const cookieOnly = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
      headers: { Cookie: "twiggy_session=some.jwt.token" },
    });
    const res2 = await authenticateMcpRequest(cookieOnly);
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.response.status).toBe(401);
      expect(res2.response.headers.get("www-authenticate")).toContain("Bearer");
    }
  });

  it("rejects malformed Authorization header (non-Bearer scheme)", async () => {
    const basic = new Request("https://twiggy.example.com/mcp", {
      method: "POST",
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
    });
    const res = await authenticateMcpRequest(basic);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
      expect(res.response.headers.get("www-authenticate")).toContain(
        'error="invalid_token"',
      );
    }
  });

  it("sanitizes auth error responses and tool errors (zero secret/stack leaks)", async () => {
    const authResp = createMcpAuthErrorResponse("Auth failed", {
      invalidToken: true,
    });
    expect(authResp.status).toBe(401);
    const body = await authResp.json();
    expect(body.jsonrpc).toBe("2.0");
    expect(body.error.message).toBe("Auth failed");

    const notFound = toMcpToolError(
      new AppError("NOT_FOUND", "Restaurant 'R999' not found.", 404),
      { mapNotFoundCode: "RESTAURANT_NOT_FOUND" },
    );
    expect(notFound.isError).toBe(true);
    const parsedNotFound = JSON.parse(
      (notFound.content[0] as { type: "text"; text: string }).text,
    );
    expect(parsedNotFound.error.code).toBe("RESTAURANT_NOT_FOUND");

    const unexpected = toMcpToolError(
      new Error("postgresql://secret:pw@host/db connection failed"),
    );
    expect(unexpected.isError).toBe(true);
    const text = (unexpected.content[0] as { type: "text"; text: string }).text;
    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain("secret:pw");

    const zodErr = toMcpToolError(
      new ZodError([{ code: "custom", path: ["max_price"], message: "bad" }]),
    );
    expect(zodErr.isError).toBe(true);

    const structured = toMcpStructuredResult({ ok: true, count: 3 });
    expect(structured.structuredContent).toEqual({ ok: true, count: 3 });
    expect(
      JSON.parse(
        (structured.content[0] as { type: "text"; text: string }).text,
      ),
    ).toEqual({ ok: true, count: 3 });
  });
});
