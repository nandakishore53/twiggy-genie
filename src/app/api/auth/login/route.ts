import { AppError, handleApiError, jsonOk } from "@/lib/api/errors";
import { signSessionToken } from "@/lib/auth/jwt";
import { verifyPassword } from "@/lib/auth/password";
import { enforceRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { setSessionCookie, verifyCsrfOrigin } from "@/lib/auth/session";
import {
  SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
} from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { loginSchema } from "@/lib/validation/auth";

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);

    const body = (await request.json()) as unknown;
    const input = loginSchema.parse(body);

    const ip = getClientIp(request);
    enforceRateLimit({
      key: `login:${ip}:${input.email}`,
      limit: 20,
      windowMs: 60_000,
    });

    const db = getDb();
    const record = await db.user.findUnique({
      where: { email: input.email },
      select: {
        ...SAFE_USER_WITH_DEFAULT_ADDRESS_SELECT,
        passwordHash: true,
      },
    });

    // Block missing users and evaluation users without password hashes using
    // constant-time dummy verification and a generic error message.
    const isPasswordEligible =
      record !== null && !record.isEvalUser && record.userType === "STANDARD";
    const passwordOk = await verifyPassword(
      input.password,
      isPasswordEligible ? record.passwordHash : null,
    );

    if (!isPasswordEligible || !passwordOk || !record) {
      throw new AppError(
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
        401,
      );
    }

    const token = await signSessionToken(record.id);
    const safeUser = {
      id: record.id,
      name: record.name,
      email: record.email,
      userType: record.userType,
      isEvalUser: record.isEvalUser,
      diet: record.diet,
      allergens: record.allergens,
      defaultBudgetInr: record.defaultBudgetInr,
      city: record.city,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      defaultAddress: record.addresses[0] ?? null,
    };

    const response = jsonOk({ user: safeUser }, 200);
    setSessionCookie(response, token);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
