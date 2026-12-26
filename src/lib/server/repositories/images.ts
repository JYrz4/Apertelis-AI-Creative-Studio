import { randomUUID } from "node:crypto";
import type { renderImage } from "../services/images";
import { database, transaction } from "../db";

export type ImageMetadata = Awaited<ReturnType<typeof renderImage>>["metadata"];

export function saveImage(owner: number, png: Buffer, metadata: ImageMetadata, dbOverride?: ReturnType<typeof database>) {
  const id = randomUUID();
  const db = dbOverride ?? database();
  db.prepare("INSERT INTO images (id, principal_id, png, metadata, created_ms, tags, collection) VALUES (?, ?, ?, ?, ?, '[]', '')")
    .run(id, owner, png, JSON.stringify(metadata), Date.now());
  return id;
}

export function ownedImage(owner: number, id: string) {
  const row = database().prepare("SELECT png FROM images WHERE id = ? AND principal_id = ?").get(id, owner);
  return row?.png instanceof Uint8Array ? row.png : undefined;
}

function parseTags(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function imageLibrary(owner: number) {
  const rows = database().prepare(`
    SELECT id, metadata, created_ms, favorite, tags, collection FROM images
    WHERE principal_id = ? ORDER BY created_ms DESC, id DESC
  `).all(owner);
  return rows.map(({ id, metadata, created_ms, favorite, tags, collection }) => ({
    id: String(id),
    url: "/api/images/" + id,
    createdAt: created_ms === null ? null : Number(created_ms),
    favorite: Boolean(favorite),
    tags: parseTags(tags),
    collection: typeof collection === "string" ? collection : "",
    metadata: typeof metadata === "string" ? JSON.parse(metadata) as ImageMetadata : null,
  }));
}

export function setFavorite(owner: number, id: string, favorite: boolean) {
  return database().prepare("UPDATE images SET favorite = ? WHERE principal_id = ? AND id = ?")
    .run(Number(favorite), owner, id).changes > 0;
}

export function updateImageMeta(
  owner: number,
  id: string,
  updates: { favorite?: boolean; tags?: string[]; collection?: string },
) {
  const fields: string[] = [];
  const values: Array<string | number> = [];
  if (updates.favorite !== undefined) {
    fields.push("favorite = ?");
    values.push(Number(updates.favorite));
  }
  if (updates.tags !== undefined) {
    const clean = Array.from(new Set(updates.tags.map(t => t.trim().slice(0, 32)).filter(Boolean))).slice(0, 12);
    fields.push("tags = ?");
    values.push(JSON.stringify(clean));
  }
  if (updates.collection !== undefined) {
    fields.push("collection = ?");
    values.push(updates.collection.trim().slice(0, 48));
  }
  if (fields.length === 0) return false;
  values.push(owner, id);
  return database().prepare(`UPDATE images SET ${fields.join(", ")} WHERE principal_id = ? AND id = ?`)
    .run(...values).changes > 0;
}

export function deleteImage(owner: number, id: string) {
  return transaction(db => {
    db.prepare("UPDATE image_jobs SET image_id = NULL WHERE image_id = ? AND principal_id = ?").run(id, owner);
    return db.prepare("DELETE FROM images WHERE id = ? AND principal_id = ?").run(id, owner).changes > 0;
  });
}
