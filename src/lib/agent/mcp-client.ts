import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { signInternalMcpToken } from "@/lib/auth/jwt";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { getInternalMcpConfig } from "@/lib/env";
import type { RequiredMcpToolName } from "@/lib/mcp/context";

export interface McpToolInvocationResult<T = Record<string, unknown>> {
  isError: boolean;
  structuredContent?: T;
  text: string;
}

/**
 * Request-scoped server-side MCP client that connects to the REAL `/mcp`
 * Streamable HTTP endpoint using a short-lived (5 min) internal Bearer token
 * minted for the already authenticated user.
 *
 * Never shares clients across users, never calls `POST /api/eval/token` for
 * logged-in users, never accepts untrusted URLs, and never exposes tokens.
 */
export class GenieMcpClient {
  private readonly userId: string;
  private readonly endpointUrl: string;
  private readonly bypassSecret?: string;
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;

  constructor(
    user: Pick<AuthenticatedUser, "id">,
    options?: { endpointUrl?: string; bypassSecret?: string },
  ) {
    const config = getInternalMcpConfig();
    this.userId = user.id;
    this.endpointUrl = options?.endpointUrl ?? config.endpointUrl;
    this.bypassSecret = options?.bypassSecret ?? config.bypassSecret;
  }

  async connect(): Promise<void> {
    if (this.client) return;

    // Mint a short-lived internal bearer token strictly for THIS userId.
    const internalToken = await signInternalMcpToken(this.userId);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${internalToken}`,
    };
    if (this.bypassSecret) {
      headers["x-vercel-protection-bypass"] = this.bypassSecret;
    }

    const transport = new StreamableHTTPClientTransport(
      new URL(this.endpointUrl),
      { requestInit: { headers } },
    );
    const client = new Client({
      name: "twiggy-genie-agent",
      version: "0.4.0",
    });

    try {
      await client.connect(transport);
      this.transport = transport;
      this.client = client;
    } catch (err) {
      await Promise.allSettled([client.close(), transport.close()]);
      throw err;
    }
  }

  async callTool<T = Record<string, unknown>>(
    name: RequiredMcpToolName,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<McpToolInvocationResult<T>> {
    if (!this.client) {
      await this.connect();
    }

    const requestOptions = {
      timeout: options?.timeoutMs ?? 20_000,
      ...(options?.signal ? { signal: options.signal } : {}),
    };

    const raw = await this.client!.callTool(
      {
        name,
        arguments: args,
      },
      undefined,
      requestOptions,
    );

    const content = (raw.content as Array<{ type: string; text?: string }>) ?? [];
    const text = content[0]?.text ?? "";

    return {
      isError: Boolean(raw.isError),
      structuredContent: raw.structuredContent as T | undefined,
      text,
    };
  }

  async close(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    await Promise.allSettled([
      client?.close() ?? Promise.resolve(),
      transport?.close() ?? Promise.resolve(),
    ]);
  }
}

export async function withGenieMcpClient<R>(
  user: Pick<AuthenticatedUser, "id">,
  fn: (client: GenieMcpClient) => Promise<R>,
  options?: { endpointUrl?: string; bypassSecret?: string },
): Promise<R> {
  const mcp = new GenieMcpClient(user, options);
  try {
    // Connect lazily inside callTool() so 0-tool turns (e.g. clarifications,
    // standalone consent messages) avoid unnecessary /mcp + auth DB round trips.
    return await fn(mcp);
  } finally {
    await mcp.close();
  }
}
