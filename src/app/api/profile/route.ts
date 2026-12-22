import { handleApiError, jsonOk } from "@/lib/api/errors";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { requireAuth } from "@/lib/auth/require-user";
import { SAFE_ADDRESS_SELECT, SAFE_USER_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { updateProfileSchema } from "@/lib/validation/profile";

function listsDiffer(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return true;
  const setA = new Set(a);
  return b.some((item) => !setA.has(item));
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const db = getDb();

    const addresses = await db.address.findMany({
      where: { userId: auth.user.id },
      select: SAFE_ADDRESS_SELECT,
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });

    return jsonOk({
      user: auth.user,
      addresses,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = updateProfileSchema.parse(body);

    const db = getDb();

    const shouldInvalidate =
      (input.diet !== undefined && input.diet !== auth.user.diet) ||
      (input.allergens !== undefined &&
        listsDiffer(input.allergens, auth.user.allergens)) ||
      (input.budget !== undefined &&
        input.budget !== auth.user.defaultBudgetInr) ||
      (input.city !== undefined && input.city !== auth.user.city);

    const result = await db.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: auth.user.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.diet !== undefined ? { diet: input.diet } : {}),
          ...(input.allergens !== undefined
            ? { allergens: input.allergens }
            : {}),
          ...(input.budget !== undefined
            ? { defaultBudgetInr: input.budget }
            : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
        },
        select: SAFE_USER_SELECT,
      });

      const invalidatedConfirmations = shouldInvalidate
        ? await invalidatePendingConfirmationsForUser(tx, auth.user.id)
        : 0;

      return { updatedUser, invalidatedConfirmations };
    });

    return jsonOk({
      user: result.updatedUser,
      invalidatedConfirmations: result.invalidatedConfirmations,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
