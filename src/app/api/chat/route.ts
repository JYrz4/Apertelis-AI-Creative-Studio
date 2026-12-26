import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { checkOrigin, privateJson, readConversationId, readJson, respondError } from "@/lib/server/http";
import { completeChat, streamChat } from "@/lib/server/services/chat";

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const input = await readJson(req, 32_768) as {
      message?: unknown;
      mode?: unknown;
      conversationId?: unknown;
      stream?: unknown;
      model?: unknown;
      params?: unknown;
      systemPrompt?: unknown;
      attachmentIds?: unknown;
    } | null;
    const conversationId = input?.conversationId == null ? null : readConversationId(input.conversationId);
    const payload = { ...input, conversationId };
    if (input?.stream === true) {
      return streamChat(principal, payload, req.signal);
    }
    return privateJson(await completeChat(principal, payload, req.signal));
  } catch (error) {
    return respondError(error);
  }
}
