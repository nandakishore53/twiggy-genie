import { AppError, handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { removeItem, setQuantity } from "@/lib/commerce/cart-service";
import { updateCartItemQuantitySchema } from "@/lib/validation/cart";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { dishId } = await context.params;
    const body = (await request.json()) as unknown;
    const input = updateCartItemQuantitySchema.parse(body);
    const result = await setQuantity(auth.user, {
      dishId,
      quantity: input.quantity,
      expectedVersion: input.expected_version,
      budgetApprovalToken: input.budget_approval_token,
      constraints: input.constraints,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { dishId } = await context.params;
    const url = new URL(request.url);
    const expectedRaw = url.searchParams.get("expected_version");
    let expectedVersion: number | undefined;
    if (expectedRaw !== null) {
      if (!/^\d+$/.test(expectedRaw)) {
        throw new AppError(
          "INVALID_INPUT",
          "expected_version must be a positive integer.",
          400,
        );
      }
      expectedVersion = Number.parseInt(expectedRaw, 10);
      if (expectedVersion < 1) {
        throw new AppError(
          "INVALID_INPUT",
          "expected_version must be a positive integer.",
          400,
        );
      }
    }
    const result = await removeItem(auth.user, dishId, expectedVersion);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
