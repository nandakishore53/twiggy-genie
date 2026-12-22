import { AppError } from "@/lib/api/errors";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { SAFE_USER_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS, lockUserCart } from "@/lib/db/tx";
import type { UpdateProfileInput } from "@/lib/validation/profile";

function listsDiffer(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return true;
  const setA = new Set(a);
  return b.some((item) => !setA.has(item));
}

/**
 * Atomically updates the authenticated user's profile and invalidates pending
 * order confirmations and cart approval challenges when dietary, allergen,
 * budget, or city restrictions change.
 *
 * Acquires the canonical `Cart` row lock first so concurrent preview/checkout
 * transactions strictly serialize against restriction changes.
 */
export async function updateUserProfile(
  userId: string,
  input: UpdateProfileInput,
) {
  const db = getDb();

  return db.$transaction(async (tx) => {
    await lockUserCart(tx, userId);

    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: SAFE_USER_SELECT,
    });
    if (!currentUser) {
      throw new AppError("UNAUTHORIZED", "Authenticated user not found.", 401);
    }

    const shouldInvalidate =
      (input.diet !== undefined && input.diet !== currentUser.diet) ||
      (input.allergens !== undefined &&
        listsDiffer(input.allergens, currentUser.allergens)) ||
      (input.budget !== undefined &&
        input.budget !== currentUser.defaultBudgetInr) ||
      (input.city !== undefined && input.city !== currentUser.city);

    const updatedUser = await tx.user.update({
      where: { id: userId },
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
      ? await invalidatePendingConfirmationsForUser(tx, userId)
      : 0;

    return { updatedUser, invalidatedConfirmations };
  }, INTERACTIVE_TX_OPTIONS);
}
