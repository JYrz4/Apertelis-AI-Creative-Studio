import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { checkOrigin, privateJson, readConversationId, readJson, respondError } from "@/lib/server/http";
import { editMessageInPlace, messagePage } from "@/lib/server/repositories/conversations";
import { looksNSFW } from "@/lib/server/services/chat";

export function GET(req: NextRequest) {
  try {
    const owner = requirePrincipal(req).id;
    const before = req.nextUrl.searchParams.get("before");
    const id = readConversationId(req.nextUrl.searchParams.get("id"));
    return privateJson(messagePage(owner, id, before === null ? undefined : readConversationId(before)));
  } catch (error) {
    return respondError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    const body = await readJson(req, 16_384) as { conversationId?: unknown; messageId?: unknown; content?: unknown } | null;
    const conversationId = readConversationId(body?.conversationId);
    const messageId = readConversationId(body?.messageId);
    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (!content || content.length > 4000) throw new HttpError(400, "El mensaje debe tener entre 1 y 4000 caracteres");
    if (looksNSFW(content)) throw new HttpError(400, "Contenido no permitido");
    return privateJson({ message: editMessageInPlace(owner, conversationId, messageId, content) });
  } catch (error) {
    return respondError(error);
  }
}
