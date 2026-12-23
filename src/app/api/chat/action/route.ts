import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import {
  handleGenieUiAction,
  uiActionSchema,
} from "@/lib/agent/llm/ui-action-handler";

/**
 * Authenticated, strictly allowlisted endpoint for deterministic UI card
 * interactions (Add to cart, quantity change, review order, approval buttons,
 * cancel order). Routes strictly through `/mcp` + `ApprovalController`.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = uiActionSchema.parse(body);

    const result = await handleGenieUiAction({
      user: auth.user,
      input,
    });

    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
