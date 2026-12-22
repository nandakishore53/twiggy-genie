import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { trackOrder } from "@/lib/commerce/order-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { orderId } = await context.params;
    const tracking = await trackOrder(auth.user, orderId);
    return jsonOk(tracking, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
