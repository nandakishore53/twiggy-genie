import { AppError, handleApiError, jsonOk } from "@/lib/api/errors";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { requireAuth } from "@/lib/auth/require-user";
import { SAFE_ADDRESS_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS, lockUserCart } from "@/lib/db/tx";
import { updateAddressSchema } from "@/lib/validation/profile";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;
    const body = (await request.json()) as unknown;
    const input = updateAddressSchema.parse(body);

    const db = getDb();

    const updated = await db.$transaction(async (tx) => {
      await lockUserCart(tx, auth.user.id);
      const existing = await tx.address.findFirst({
        where: { id, userId: auth.user.id },
      });

      if (!existing) {
        throw new AppError("NOT_FOUND", "Address not found.", 404);
      }

      if (input.isDefault === true) {
        await tx.address.updateMany({
          where: { userId: auth.user.id, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const nextAddress = await tx.address.update({
        where: { id: existing.id },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.street !== undefined ? { street: input.street } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.lat !== undefined ? { lat: input.lat } : {}),
          ...(input.lng !== undefined ? { lng: input.lng } : {}),
          ...(input.isDefault !== undefined
            ? { isDefault: input.isDefault }
            : {}),
          version: { increment: 1 },
        },
        select: SAFE_ADDRESS_SELECT,
      });

      // If caller unset default on the sole/current default, promote newest remaining address.
      if (existing.isDefault && input.isDefault === false) {
        const replacement = await tx.address.findFirst({
          where: { userId: auth.user.id, id: { not: existing.id } },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
        if (replacement) {
          await tx.address.update({
            where: { id: replacement.id },
            data: { isDefault: true },
          });
        }
      }

      await invalidatePendingConfirmationsForUser(tx, auth.user.id);
      return nextAddress;
    }, INTERACTIVE_TX_OPTIONS);

    return jsonOk({ address: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { id } = await context.params;

    const db = getDb();

    const result = await db.$transaction(async (tx) => {
      await lockUserCart(tx, auth.user.id);
      const existing = await tx.address.findFirst({
        where: { id, userId: auth.user.id },
      });

      if (!existing) {
        throw new AppError("NOT_FOUND", "Address not found.", 404);
      }

      await tx.address.delete({ where: { id: existing.id } });

      let promotedDefaultId: string | null = null;
      if (existing.isDefault) {
        // Deterministically promote the most recently updated remaining address.
        const replacement = await tx.address.findFirst({
          where: { userId: auth.user.id },
          orderBy: { updatedAt: "desc" },
          select: { id: true },
        });
        if (replacement) {
          await tx.address.update({
            where: { id: replacement.id },
            data: { isDefault: true },
          });
          promotedDefaultId = replacement.id;
        }
      }

      if (existing.isDefault) {
        await invalidatePendingConfirmationsForUser(tx, auth.user.id);
      }

      return { deletedId: existing.id, promotedDefaultId };
    }, INTERACTIVE_TX_OPTIONS);

    return jsonOk(result);
  } catch (err) {
    return handleApiError(err);
  }
}
