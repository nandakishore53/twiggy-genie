import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { getRestaurantMenu } from "@/lib/commerce/menu-service";
import { parseMenuQueryParams } from "@/lib/validation/menu";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const url = new URL(request.url);
    const params = parseMenuQueryParams(url.searchParams);
    const result = await getRestaurantMenu(auth.user, id, params);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
