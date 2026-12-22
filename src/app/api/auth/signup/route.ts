import { Prisma } from "@/generated/prisma/client";
import { AppError, handleApiError, jsonOk } from "@/lib/api/errors";
import { signSessionToken } from "@/lib/auth/jwt";
import { hashPassword } from "@/lib/auth/password";
import { enforceRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { setSessionCookie, verifyCsrfOrigin } from "@/lib/auth/session";
import { SAFE_USER_SELECT } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { signupSchema } from "@/lib/validation/auth";

export async function POST(request: Request) {
  try {
    verifyCsrfOrigin(request);

    enforceRateLimit({
      key: `signup:${getClientIp(request)}`,
      limit: 20,
      windowMs: 60_000,
    });

    const body = (await request.json()) as unknown;
    const input = signupSchema.parse(body);

    const passwordHash = await hashPassword(input.password);
    const db = getDb();

    let user;
    try {
      user = await db.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          userType: "STANDARD",
          isEvalUser: false,
          diet: input.diet,
          allergens: input.allergens,
          defaultBudgetInr: input.budget ?? null,
          city: input.city ?? null,
          cart: {
            create: {},
          },
        },
        select: SAFE_USER_SELECT,
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new AppError(
          "EMAIL_ALREADY_EXISTS",
          "An account with this email address already exists.",
          409,
        );
      }
      throw err;
    }

    const token = await signSessionToken(user.id);
    const response = jsonOk({ user }, 201);
    setSessionCookie(response, token);
    return response;
  } catch (err) {
    return handleApiError(err);
  }
}
