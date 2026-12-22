import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { cancelOrder } from "@/lib/commerce/order-cancellation";
import { cancelOrderSchema } from "@/lib/validation/order";

export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { orderId } = await context.params;
    const raw = await request.text();
    const body = raw.trim().length > 0 ? (JSON.parse(raw) as unknown) : {};
    const input = cancelOrderSchema.parse(body);
    const cancelled = await cancelOrder(auth.user, orderId, input.reason);
    return jsonOk(cancelled, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
