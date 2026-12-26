import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { checkOrigin, privateJson, readConversationId, readJson, respondError } from "@/lib/server/http";
import { deleteConversation, listConversations, updateConversation } from "@/lib/server/repositories/conversations";

export function GET(req: NextRequest) {
  try {
    const owner = requirePrincipal(req).id;
    const params = req.nextUrl.searchParams;
    const before = params.get("before");
    const archivedParam = params.get("archived");
    const archived = archivedParam === "1" || archivedParam === "all" ? archivedParam : "0";
    return privateJson(listConversations(owner, {
      before: before === null ? undefined : readConversationId(before),
      summaries: params.get("summary") === "1",
      q: params.get("q") ?? undefined,
      archived,
      folder: params.get("folder") ?? undefined,
      pinnedOnly: params.get("pinned") === "1",
    }));
  } catch (error) {
    return respondError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    const body = await readJson(req, 8192);
    return privateJson({ conversation: updateConversation(owner, body) });
  } catch (error) {
    return respondError(error);
  }
}

export function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    const owner = requirePrincipal(req).id;
    deleteConversation(owner, readConversationId(req.nextUrl.searchParams.get("id")));
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
