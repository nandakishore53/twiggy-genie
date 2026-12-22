import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import {
  createConversation,
  listConversations,
} from "@/lib/agent/conversation-service";
import {
  createConversationSchema,
  parsePaginationQuery,
} from "@/lib/validation/conversation";

export async function GET(request: Request) {
  try {
    const auth = await requireAuth(request);
    const url = new URL(request.url);
    const params = parsePaginationQuery(url.searchParams);
    const result = await listConversations(auth.user.id, params);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const raw = await request.text();
    const parsedBody = raw.trim().length > 0 ? (JSON.parse(raw) as unknown) : {};
    const input = createConversationSchema.parse(parsedBody);
    const conversation = await createConversation(auth.user.id, input.title);
    return jsonOk({ conversation }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
