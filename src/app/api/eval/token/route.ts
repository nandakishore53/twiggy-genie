import { handleApiError, jsonOk } from "@/lib/api/errors";
import { signEvalToken } from "@/lib/auth/jwt";
import { enforceRateLimit, getClientIp } from "@/lib/auth/rate-limit";
import { getDb } from "@/lib/db/client";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import { evalTokenRequestSchema } from "@/lib/validation/profile";

/**
 * Mandatory external competition evaluation endpoint.
 * Always creates a fresh isolated EVAL user, city-centroid fallback address,
 * and empty cart, returning EXACTLY `{ "token": "..." }` with HTTP 200.
 */
export async function POST(request: Request) {
  try {
    enforceRateLimit({
      key: `eval-token:${getClientIp(request)}`,
      limit: 120,
      windowMs: 60_000,
    });

    const body = (await request.json()) as unknown;
    const input = evalTokenRequestSchema.parse(body);

    const centroid = getCityCentroid(input.city);
    const db = getDb();

    const user = await db.user.create({
      data: {
        name: `Eval User (${input.city})`,
        email: null,
        passwordHash: null,
        userType: "EVAL",
        isEvalUser: true,
        diet: input.diet,
        allergens: input.allergens,
        defaultBudgetInr: input.budget ?? null,
        city: input.city,
        addresses: {
          create: {
            label: "Approximate City Centroid",
            street: `Approximate city center (${input.city}, eval fallback)`,
            city: input.city,
            lat: centroid.lat,
            lng: centroid.lng,
            isDefault: true,
          },
        },
        cart: {
          create: {},
        },
      },
      select: { id: true },
    });

    const token = await signEvalToken(user.id);

    // Contract requirement: return EXACTLY { "token": "..." } with HTTP 200.
    return jsonOk({ token }, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
