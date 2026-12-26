import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { checkOrigin, privateJson, readJson, respondError } from "@/lib/server/http";
import { deleteImage, imageLibrary, updateImageMeta } from "@/lib/server/repositories/images";

export function GET(req: NextRequest) {
  try {
    return privateJson({ images: imageLibrary(requirePrincipal(req).id) });
  } catch (error) {
    return respondError(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const body = await readJson(req, 4096) as {
      id?: unknown;
      favorite?: unknown;
      tags?: unknown;
      collection?: unknown;
    } | null;
    if (typeof body?.id !== "string") throw new HttpError(400, "Actualización de imagen no válida");
    const updates: { favorite?: boolean; tags?: string[]; collection?: string } = {};
    if (body.favorite !== undefined) {
      if (typeof body.favorite !== "boolean") throw new HttpError(400, "Favorito no válido");
      updates.favorite = body.favorite;
    }
    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags) || !body.tags.every(t => typeof t === "string")) {
        throw new HttpError(400, "Etiquetas no válidas");
      }
      updates.tags = body.tags;
    }
    if (body.collection !== undefined) {
      if (typeof body.collection !== "string") throw new HttpError(400, "Colección no válida");
      updates.collection = body.collection;
    }
    if (Object.keys(updates).length === 0) throw new HttpError(400, "No hay cambios para guardar");
    if (!updateImageMeta(principal.id, body.id, updates)) throw new HttpError(404, "Imagen no encontrada");
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}

export function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const id = req.nextUrl.searchParams.get("id");
    if (!id) throw new HttpError(400, "Identificador de imagen no válido");
    if (!deleteImage(principal.id, id)) throw new HttpError(404, "Imagen no encontrada");
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
