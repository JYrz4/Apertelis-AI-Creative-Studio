import { NextResponse, type NextRequest } from "next/server";
import { HttpError } from "./errors";
import { ProviderError } from "./ai/contracts";
import { enforceRequestOrigin } from "./origin-policy";

export function respondError(error: unknown) {
  if (error instanceof ProviderError) {
    const status = error.code === "provider_timeout" ? 504 :
      error.code === "provider_response" ? 502 : 503;
    return privateJson({ error: error.message, code: error.code }, status);
  }
  if (error instanceof HttpError) return privateJson({ error: error.message }, error.status);
  console.error("[Lumora] Error interno:", error instanceof Error ? error.name : "Unknown");
  return privateJson({ error: "Error interno" }, 500);
}

export function privateJson(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function checkOrigin(req: NextRequest) {
  return enforceRequestOrigin(req.headers);
}

// Limit the complete multipart request before handing it to the parser. The
// length header is an early rejection only; chunked bodies are bounded as read.
export async function readBoundedMultipart(req: NextRequest, maxBytes: number): Promise<FormData> {
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.split(";", 1)[0].trim().toLowerCase() !== "multipart/form-data") {
    throw new HttpError(415, "Se requiere multipart/form-data");
  }
  const length = req.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) throw new HttpError(400, "Longitud de solicitud no válida");
    if (Number(length) > maxBytes) throw new HttpError(413, "Solicitud demasiado grande");
  }
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400, "Archivo no recibido");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        // Stop consuming and let the HTTP handler write 413/close the connection.
        // Cancelling the incoming Node stream here can destroy the socket first.
        throw new HttpError(413, "Solicitud demasiado grande");
      }
      chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return await new Response(body, { headers: { "Content-Type": contentType } }).formData();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Solicitud multipart no válida");
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(req: NextRequest, maxBytes = 16_384): Promise<unknown> {
  const contentType = req.headers.get("content-type")?.split(";")[0].trim();
  if (contentType !== "application/json") throw new HttpError(415, "Se requiere JSON");
  const reader = req.body?.getReader();
  if (!reader) throw new HttpError(400, "JSON no valido");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Solicitud demasiado grande");
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "JSON no valido");
  }
}

export function readConversationId(value: unknown) {
  if ((typeof value !== "string" || !/^[1-9]\d*$/.test(value)) &&
      (typeof value !== "number" || value < 1)) {
    throw new HttpError(400, "Conversacion no valida");
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, "Conversacion no valida");
  return id;
}

