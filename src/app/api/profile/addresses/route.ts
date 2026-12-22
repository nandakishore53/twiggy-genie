import { handleApiError, jsonOk } from "@/lib/api/errors";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { requireAuth } from "@/lib/auth/require-user";
import { SAFE_ADDRESS_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS, lockUserCart } from "@/lib/db/tx";
import { createAddressSchema } from "@/lib/validation/profile";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const db = getDb();

    const addresses = await db.address.findMany({
      where: { userId: auth.user.id },
      select: SAFE_ADDRESS_SELECT,
      orderBy: [{ isDefault: "desc" }, { updatedAt: "desc" }],
    });

    return jsonOk({ addresses });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = createAddressSchema.parse(body);

    const db = getDb();

    const created = await db.$transaction(async (tx) => {
      await lockUserCart(tx, auth.user.id);
      const existingCount = await tx.address.count({
        where: { userId: auth.user.id },
      });

      const makeDefault = input.isDefault || existingCount === 0;

      if (makeDefault) {
        await tx.address.updateMany({
          where: { userId: auth.user.id, isDefault: true },
          data: { isDefault: false },
        });
      }

      const address = await tx.address.create({
        data: {
          userId: auth.user.id,
          label: input.label,
          street: input.street,
          city: input.city,
          lat: input.lat,
          lng: input.lng,
          isDefault: makeDefault,
        },
        select: SAFE_ADDRESS_SELECT,
      });

      if (makeDefault) {
        await invalidatePendingConfirmationsForUser(tx, auth.user.id);
      }

      return address;
    }, INTERACTIVE_TX_OPTIONS);

    return jsonOk({ address: created }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
