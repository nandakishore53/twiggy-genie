import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { searchRestaurants } from "@/lib/commerce/restaurant-service";
import { parseRestaurantSearchParams } from "@/lib/validation/search";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const url = new URL(request.url);
    const params = parseRestaurantSearchParams(url.searchParams);
    const result = await searchRestaurants(auth.user, params);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
