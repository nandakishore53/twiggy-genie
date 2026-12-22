import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { mutateCart } from "@/lib/commerce/cart-service";
import { addToCartSchema } from "@/lib/validation/cart";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = addToCartSchema.parse(body);
    const result = await mutateCart(auth.user, input);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
