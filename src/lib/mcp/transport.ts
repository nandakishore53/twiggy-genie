import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  authenticateMcpRequest,
  buildMcpCorsHeaders,
  isOriginAllowedForMcp,
} from "@/lib/mcp/auth";
import { createTwiggyMcpServer } from "@/lib/mcp/server";

const MAX_MCP_BODY_BYTES = 1_048_576; // 1 MiB

function jsonRpcHttpError(
  status: number,
  code: number,
  message: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...extraHeaders,
      },
    },
  );
}

function withSecurityHeaders(
  response: Response,
  corsHeaders: Record<string, string>,
): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  for (const [k, v] of Object.entries(corsHeaders)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Stateless Streamable HTTP handler for `/mcp`, designed for Next.js App Router
 * and Vercel serverless functions. Each POST request creates an isolated
 * `McpServer` + `WebStandardStreamableHTTPServerTransport` with JSON response
 * mode so resources are cleanly closed in `finally` without truncating streams.
 */
export async function handleMcpRequest(request: Request): Promise<Response> {
  // 1. Validate browser Origin header (non-browser clients without Origin are allowed).
  if (!isOriginAllowedForMcp(request)) {
    return jsonRpcHttpError(403, -32000, "Origin is not allowed for /mcp.");
  }

  const corsHeaders = buildMcpCorsHeaders(request);

  // 2. CORS preflight for trusted browser origins.
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        ...corsHeaders,
      },
    });
  }

  // 3. Require valid Bearer token authentication on ALL MCP operations
  // (including initialize and tools/list). Cookie-only auth is rejected.
  const authResult = await authenticateMcpRequest(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  // 4. Stateless serverless transport does not expose persistent SSE GET streams
  // or stateful session DELETE endpoints.
  if (request.method !== "POST") {
    return jsonRpcHttpError(
      405,
      -32000,
      `Method ${request.method} is not supported on this stateless Streamable HTTP /mcp endpoint. Use POST.`,
      {
        Allow: "POST, OPTIONS",
        ...corsHeaders,
      },
    );
  }

  const server = createTwiggyMcpServer(authResult.context);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, {
      authInfo: {
        token: "", // Never echo raw bearer token into handlers/logs.
        clientId: authResult.context.user.id,
        scopes: [authResult.context.tokenPurpose],
        extra: {
          tokenId: authResult.context.tokenId,
          requestId: authResult.context.requestId,
        },
      },
    });
    return withSecurityHeaders(response, corsHeaders);
  } catch {
    return jsonRpcHttpError(
      500,
      -32603,
      "Internal server error handling MCP request.",
      corsHeaders,
    );
  } finally {
    await Promise.allSettled([server.close(), transport.close()]);
  }
}
