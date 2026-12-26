import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { readConversationId, respondError } from "@/lib/server/http";
import { conversationsToMarkdown, exportConversations } from "@/lib/server/repositories/conversations";

export function GET(req: NextRequest) {
  try {
    const owner = requirePrincipal(req).id;
    const idParam = req.nextUrl.searchParams.get("id");
    const format = req.nextUrl.searchParams.get("format") === "md" ? "md" : "json";
    const id = idParam ? readConversationId(idParam) : undefined;
    const conversations = exportConversations(owner, id);
    const filename = id ? `lumora-conversacion-${id}` : "lumora-conversaciones";

    if (format === "md") {
      const md = conversationsToMarkdown(conversations);
      return new Response(md, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}.md"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), app: "lumora", conversations }, null, 2);
    return new Response(payload, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}.json"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return respondError(error);
  }
}
