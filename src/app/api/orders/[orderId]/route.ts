import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { getOrderById } from "@/lib/commerce/order-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { orderId } = await context.params;
    const order = await getOrderById(auth.user, orderId);
    return jsonOk({ order }, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
