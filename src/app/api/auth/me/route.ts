import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    return jsonOk({
      user: auth.user,
      authMethod: auth.authMethod,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
