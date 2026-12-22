import type { AuthenticatedUser, TokenPurpose } from "@/lib/auth/types";

export const MCP_SERVER_NAME = "twiggy-genie";
export const MCP_SERVER_VERSION = "0.3.0";

/**
 * Tools registered during Phase 3A (read-only).
 * Remaining 5 mutation/order tools will be added in Phase 3B.
 */
export const PHASE_3A_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "view_cart",
] as const;

export type Phase3AToolName = (typeof PHASE_3A_TOOL_NAMES)[number];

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
