import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Builds an MCP CallToolResult containing both structuredContent (matching the
 * tool's outputSchema) and a compact JSON text content block for clients that
 * read text content instead of structuredContent.
 */
export function toMcpStructuredResult<T extends Record<string, unknown>>(
  structuredContent: T,
): CallToolResult {
  return {
    structuredContent,
    content: [
      {
        type: "text",
        text: JSON.stringify(structuredContent),
      },
    ],
  };
}
