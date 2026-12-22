import { handleApiError, jsonOk } from "@/lib/api/errors";
import { clearSessionCookie, verifyCsrfOrigin } from "@/lib/auth/session";

/**
 * Clears the browser HttpOnly session cookie.
 * Because JWTs are stateless, any previously extracted raw token remains valid
 * until its expiration (`exp`); browser sessions fail immediately once cleared.
 */
export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);
    const response = jsonOk({ ok: true }, 200);
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
