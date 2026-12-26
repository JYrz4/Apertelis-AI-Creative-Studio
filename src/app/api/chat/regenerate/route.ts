import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { checkOrigin, privateJson, readConversationId, readJson, respondError } from "@/lib/server/http";
import { regenerateTurn } from "@/lib/server/services/chat";

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const body = await readJson(req, 32_768) as {
      conversationId?: unknown;
      messageId?: unknown;
      newUserContent?: unknown;
      model?: unknown;
      params?: unknown;
      systemPrompt?: unknown;
    } | null;
    const conversationId = readConversationId(body?.conversationId);
    const messageId = readConversationId(body?.messageId);
    if (body?.newUserContent !== undefined && typeof body.newUserContent !== "string") {
      throw new HttpError(400, "Contenido de mensaje no válido");
    }
    return privateJson(await regenerateTurn(principal, {
      conversationId,
      messageId,
      newUserContent: typeof body?.newUserContent === "string" ? body.newUserContent : undefined,
      model: typeof body?.model === "string" ? body.model : undefined,
      params: body?.params,
      systemPrompt: typeof body?.systemPrompt === "string" ? body.systemPrompt : body?.systemPrompt === null ? null : undefined,
    }, req.signal));
  } catch (error) {
    return respondError(error);
  }
}
