import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { checkOrigin, privateJson, readJson, respondError } from "@/lib/server/http";
import { limit } from "@/lib/server/rate-limit";
import { importConversations } from "@/lib/server/repositories/conversations";

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    limit("import:" + principal.id, 10);
    const body = await readJson(req, 512_000);
    const ids = importConversations(principal.id, body);
    return privateJson({ ok: true, ids, count: ids.length }, 201);
  } catch (error) {
    return respondError(error);
  }
}
