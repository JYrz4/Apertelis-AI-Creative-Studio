import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { database } from "../db";
import { HttpError } from "../errors";

export const MAX_TEXT_ATTACHMENT_BYTES = 256 * 1024;
export const MAX_IMAGE_ATTACHMENT_BYTES = 4 * 1024 * 1024;

const ALLOWED_TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".json", ".csv", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".sql", ".css", ".html", ".xml", ".yml", ".yaml", ".log", ".toml", ".ini",
]);

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function sanitizeFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? "adjunto";
  const cleaned = base.replace(/[^\w.\- ]/g, "_").replace(/^\.+/, "").trim();
  return (cleaned || "adjunto").slice(0, 100);
}

export function isAllowedTextFile(filename: string, mimeType: string): boolean {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  if (ALLOWED_TEXT_EXTENSIONS.has(ext)) return true;
  return mimeType.startsWith("text/") || mimeType === "application/json";
}

export async function saveTextAttachment(owner: number, rawName: string, mimeType: string, bytes: Buffer) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_TEXT_ATTACHMENT_BYTES) {
    throw new HttpError(400, "El archivo de texto debe pesar entre 1 byte y 256 KB");
  }
  const filename = sanitizeFilename(rawName);
  if (!isAllowedTextFile(filename, mimeType)) {
    throw new HttpError(400, "Tipo de archivo de texto no compatible");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HttpError(400, "El archivo debe estar codificado en UTF-8 válido");
  }
  if (text.includes("\0")) {
    throw new HttpError(400, "El archivo contiene datos binarios no compatibles");
  }
  const id = randomUUID();
  const safeMime = "text/plain; charset=utf-8";
  const truncatedText = text.slice(0, 16_000);
  database().prepare(`
    INSERT INTO attachments (id, principal_id, filename, mime_type, size_bytes, kind, extracted_text, created_ms)
    VALUES (?, ?, ?, ?, ?, 'text', ?, ?)
  `).run(id, owner, filename, safeMime, bytes.byteLength, truncatedText, Date.now());
  return {
    id,
    filename,
    mimeType: safeMime,
    sizeBytes: bytes.byteLength,
    kind: "text" as const,
    url: "/api/attachments/" + id,
  };
}

export async function saveImageAttachment(owner: number, rawName: string, mimeType: string, bytes: Buffer) {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_ATTACHMENT_BYTES) {
    throw new HttpError(400, "La imagen adjunta debe pesar como máximo 4 MB");
  }
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    throw new HttpError(400, "Solo se admiten imágenes PNG, JPEG o WebP");
  }
  let normalized: Buffer;
  try {
    const meta = await sharp(bytes, { limitInputPixels: 25_000_000 }).metadata();
    if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format) || !meta.width || !meta.height) {
      throw new Error("Invalid image");
    }
    if (meta.width > 4096 || meta.height > 4096) {
      normalized = await sharp(bytes).rotate().resize(2048, 2048, { fit: "inside" }).png().toBuffer();
    } else {
      // Re-encoding strips EXIF/XMP metadata safely
      normalized = await sharp(bytes).rotate().png().toBuffer();
    }
  } catch {
    throw new HttpError(400, "La imagen adjunta no es válida");
  }
  const id = randomUUID();
  const filename = sanitizeFilename(rawName).replace(/\.(jpe?g|webp)$/i, ".png");
  database().prepare(`
    INSERT INTO attachments (id, principal_id, filename, mime_type, size_bytes, kind, content, created_ms)
    VALUES (?, ?, ?, 'image/png', ?, 'image', ?, ?)
  `).run(id, owner, filename, normalized.byteLength, normalized, Date.now());
  return {
    id,
    filename,
    mimeType: "image/png",
    sizeBytes: normalized.byteLength,
    kind: "image" as const,
    url: "/api/attachments/" + id,
  };
}

export function getOwnedAttachment(owner: number, id: string) {
  const row = database().prepare(`
    SELECT id, filename, mime_type, size_bytes, kind, extracted_text, content
    FROM attachments WHERE id = ? AND principal_id = ?
  `).get(id, owner);
  if (!row) return undefined;
  return {
    id: String(row.id),
    filename: String(row.filename),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    kind: row.kind === "image" ? "image" as const : "text" as const,
    extractedText: typeof row.extracted_text === "string" ? row.extracted_text : null,
    content: row.content instanceof Uint8Array ? Buffer.from(row.content) : null,
  };
}

export function loadDraftAttachments(owner: number, ids: string[]) {
  if (ids.length === 0) return [];
  const unique = Array.from(new Set(ids)).slice(0, 4);
  const results: Array<{
    id: string;
    filename: string;
    mimeType: string;
    kind: "text" | "image";
    extractedText?: string;
    imageBase64?: string;
  }> = [];
  for (const id of unique) {
    const row = database().prepare(`
      SELECT id, filename, mime_type, kind, extracted_text, content, message_id
      FROM attachments WHERE id = ? AND principal_id = ?
    `).get(id, owner);
    if (!row) throw new HttpError(404, "Adjunto no encontrado");
    if (row.message_id !== null) throw new HttpError(409, "El adjunto ya pertenece a otro mensaje");
    results.push({
      id: String(row.id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      kind: row.kind === "image" ? "image" as const : "text" as const,
      extractedText: typeof row.extracted_text === "string" ? row.extracted_text : undefined,
      imageBase64: row.content instanceof Uint8Array ? Buffer.from(row.content).toString("base64") : undefined,
    });
  }
  return results;
}

export function deleteDraftAttachment(owner: number, id: string) {
  const deleted = database().prepare(`
    DELETE FROM attachments WHERE id = ? AND principal_id = ? AND message_id IS NULL
  `).run(id, owner);
  if (!deleted.changes) throw new HttpError(404, "Adjunto no encontrado");
}
