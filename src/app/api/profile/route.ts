import { handleApiError, jsonOk } from "@/lib/api/errors";
import { updateUserProfile } from "@/lib/auth/profile-service";
import { requireAuth } from "@/lib/auth/require-user";
import { SAFE_ADDRESS_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { updateProfileSchema } from "@/lib/validation/profile";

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

    const result = await updateUserProfile(auth.user.id, input);

    return jsonOk({
      user: result.updatedUser,
      invalidatedConfirmations: result.invalidatedConfirmations,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
