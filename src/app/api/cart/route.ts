import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { clearCart, getCart } from "@/lib/commerce/cart-service";
import { clearCartSchema } from "@/lib/validation/cart";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const result = await getCart(auth.user);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const auth = await requireAuth(request);
    let body: unknown = undefined;
    const raw = await request.text();
    if (raw.trim().length > 0) {
      body = JSON.parse(raw) as unknown;
    }
    const input = clearCartSchema.parse(body);
    const result = await clearCart(auth.user, {
      resetConstraints: input.reset_constraints,
      expectedVersion: input.expected_version,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
