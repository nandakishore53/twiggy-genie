import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { getRestaurantDetails } from "@/lib/commerce/restaurant-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const result = await getRestaurantDetails(auth.user, id);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
