import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { previewOrder } from "@/lib/commerce/order-preview";
import { previewOrderSchema } from "@/lib/validation/order";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const raw = await request.text();
    const parsedBody = raw.trim().length > 0 ? (JSON.parse(raw) as unknown) : {};
    previewOrderSchema.parse(parsedBody);
    const preview = await previewOrder(auth.user);
    return jsonOk(preview, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
