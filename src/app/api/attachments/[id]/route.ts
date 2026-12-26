import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { respondError } from "@/lib/server/http";
import { getOwnedAttachment } from "@/lib/server/repositories/attachments";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const owner = requirePrincipal(req).id;
    const { id } = await params;
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new HttpError(400, "Identificador de adjunto no válido");
    const attachment = getOwnedAttachment(owner, id);
    if (!attachment) throw new HttpError(404, "Adjunto no encontrado");
    if (attachment.kind === "image" && attachment.content) {
      return new Response(new Uint8Array(attachment.content), {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return new Response(attachment.extractedText ?? "", {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `inline; filename="${attachment.filename.replace(/"/g, "")}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return respondError(error);
  }
}
