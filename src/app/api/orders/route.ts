import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { getOrderHistory, placeOrder } from "@/lib/commerce/order-service";
import {
  parseListOrdersParams,
  placeOrderSchema,
} from "@/lib/validation/order";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const url = new URL(request.url);
    const params = parseListOrdersParams(url.searchParams);
    const result = await getOrderHistory(auth.user, params);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = placeOrderSchema.parse(body);
    const order = await placeOrder(auth.user, input);
    return jsonOk({ order }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
