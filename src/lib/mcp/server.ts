import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { registerTwiggyMcpTools } from "@/lib/mcp/registry";

/**
 * Constructs a fresh request-scoped McpServer instance bound exclusively to
 * the authenticated principal for the current HTTP request. Zero shared user
 * state exists across concurrent requests.
 */
export function createTwiggyMcpServer(ctx: McpRequestContext): McpServer {
  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    {
      maxToolInputElements: 200,
    },
  );

  registerTwiggyMcpTools(server, ctx);
  return server;
}
