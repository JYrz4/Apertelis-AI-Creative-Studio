import type { NextRequest } from "next/server";
import { requirePrincipal } from "@/lib/server/auth";
import { HttpError } from "@/lib/server/errors";
import { checkOrigin, privateJson, readBoundedMultipart, respondError } from "@/lib/server/http";
import { limit } from "@/lib/server/rate-limit";
import {
  deleteDraftAttachment,
  MAX_IMAGE_ATTACHMENT_BYTES,
  saveImageAttachment,
  saveTextAttachment,
} from "@/lib/server/repositories/attachments";

export async function POST(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    limit("upload:" + principal.id, 15);
    // Allow bounded multipart overhead, never an arbitrarily large ignored part.
    const formData = await readBoundedMultipart(req, MAX_IMAGE_ATTACHMENT_BYTES + 32 * 1024);
    const entries = Array.from(formData.entries());
    if (entries.length !== 1 || entries[0][0] !== "file") {
      throw new HttpError(400, "Se requiere exactamente un archivo");
    }
    const file = entries[0][1];
    if (!(file instanceof File)) {
      throw new HttpError(400, "No se recibió ningún archivo");
    }
    if (file.size === 0 || file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
      throw new HttpError(413, "Archivo fuera de los límites permitidos (máx. 4 MB)");
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const mime = (file.type || "").toLowerCase();
    const attachment = mime.startsWith("image/")
      ? await saveImageAttachment(principal.id, file.name, mime, bytes)
      : await saveTextAttachment(principal.id, file.name, mime, bytes);
    return privateJson({ attachment }, 201);
  } catch (error) {
    const response = respondError(error);
    // Do not reuse a connection with an unread over-limit request body.
    if (error instanceof HttpError && error.status === 413) response.headers.set("Connection", "close");
    return response;
  }
}

export function DELETE(req: NextRequest) {
  try {
    checkOrigin(req);
    const principal = requirePrincipal(req);
    const id = req.nextUrl.searchParams.get("id");
    if (!id || !/^[a-f0-9-]{36}$/i.test(id)) throw new HttpError(400, "Identificador de adjunto no válido");
    deleteDraftAttachment(principal.id, id);
    return privateJson({ ok: true });
  } catch (error) {
    return respondError(error);
  }
}
