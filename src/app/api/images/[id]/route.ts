import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { respondError } from "@/lib/server/http";
import { ownedImage } from "@/lib/server/repositories/images";
import { shareablePng } from "@/lib/server/png-privacy";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const owner = requirePrincipal(req).id;
    const { id } = await params;
    const png = ownedImage(owner, id);
    if (!png) throw new HttpError(404, "Imagen no encontrada");
    // Default image views/downloads are safe to share with respect to PNG metadata.
    // The owner retains original workflow-bearing bytes, and must explicitly opt in.
    const original = req.nextUrl.searchParams.get("original") === "1";
    let bytes: Uint8Array;
    try { bytes = original ? png : shareablePng(png); }
    catch { throw new HttpError(422, "La imagen no es un PNG compatible para compartir. El original sigue guardado."); }
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        ...(original ? { "Content-Disposition": "attachment; filename=\"imagen-original-con-metadatos.png\"" } : {}),
      },
    });
  } catch (error) {
    return respondError(error);
  }
}
