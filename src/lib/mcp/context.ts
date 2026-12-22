import type { AuthenticatedUser, TokenPurpose } from "@/lib/auth/types";

export const MCP_SERVER_NAME = "twiggy-genie";
export const MCP_SERVER_VERSION = "0.3.1";

/**
 * Complete mandatory 8-tool competition MCP contract.
 */
export const REQUIRED_MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type RequiredMcpToolName = (typeof REQUIRED_MCP_TOOL_NAMES)[number];

/**
 * Request-scoped authenticated context bound to a single fresh McpServer
 * instance. Never stored in global mutable state or shared across requests.
 */
export interface McpRequestContext {
  user: AuthenticatedUser;
  tokenPurpose: TokenPurpose;
  tokenId: string;
  requestId: string;
}

export const READ_ONLY_TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const STATE_CHANGING_TOOL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const DESTRUCTIVE_TOOL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;
