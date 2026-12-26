import { randomUUID } from "node:crypto";
import { z } from "zod";
import { database, transaction } from "../db";
import { HttpError } from "../errors";

export type PromptCategory = "chat" | "imagine" | "system";

export type SavedPrompt = {
  id: string;
  title: string;
  category: PromptCategory;
  prompt: string;
  negativePrompt: string;
  tags: string[];
  params: Record<string, unknown> | null;
  favorite: boolean;
  useCount: number;
  createdAt: number;
  updatedAt: number;
};

const promptInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  category: z.enum(["chat", "imagine", "system"]).default("imagine"),
  prompt: z.string().trim().min(1).max(4000),
  negativePrompt: z.string().trim().max(4000).default(""),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).default([]),
  params: z.record(z.string(), z.unknown()).nullable().optional(),
  favorite: z.boolean().default(false),
});

const patchSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(120).optional(),
  category: z.enum(["chat", "imagine", "system"]).optional(),
  prompt: z.string().trim().min(1).max(4000).optional(),
  negativePrompt: z.string().trim().max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
  params: z.record(z.string(), z.unknown()).nullable().optional(),
  favorite: z.boolean().optional(),
  incrementUse: z.boolean().optional(),
});

function mapRow(row: Record<string, unknown>): SavedPrompt {
  let tags: string[] = [];
  if (typeof row.tags === "string") {
    try {
      const parsed = JSON.parse(row.tags);
      if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === "string");
    } catch {}
  }
  let params: Record<string, unknown> | null = null;
  if (typeof row.params === "string") {
    try {
      const parsed = JSON.parse(row.params);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) params = parsed as Record<string, unknown>;
    } catch {}
  }
  return {
    id: String(row.id),
    title: String(row.title),
    category: row.category === "chat" || row.category === "system" ? row.category : "imagine",
    prompt: String(row.prompt),
    negativePrompt: String(row.negative_prompt ?? ""),
    tags,
    params,
    favorite: Boolean(row.favorite),
    useCount: Number(row.use_count ?? 0),
    createdAt: Number(row.created_ms),
    updatedAt: Number(row.updated_ms),
  };
}

export function listPrompts(owner: number, options?: { category?: string | null; q?: string | null; favoriteOnly?: boolean }) {
  const where = ["principal_id = ?"];
  const params: Array<string | number> = [owner];
  if (options?.category && ["chat", "imagine", "system"].includes(options.category)) {
    where.push("category = ?");
    params.push(options.category);
  }
  if (options?.favoriteOnly) {
    where.push("favorite = 1");
  }
  if (options?.q?.trim()) {
    const escaped = "%" + options.q.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&") + "%";
    where.push("(title LIKE ? ESCAPE '\\' OR prompt LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
    params.push(escaped, escaped, escaped);
  }
  const rows = database().prepare(`
    SELECT id, title, category, prompt, negative_prompt, tags, params, favorite, use_count, created_ms, updated_ms
    FROM saved_prompts WHERE ${where.join(" AND ")}
    ORDER BY favorite DESC, updated_ms DESC
    LIMIT 200
  `).all(...params);
  return rows.map(row => mapRow(row as Record<string, unknown>));
}

export function createPrompt(owner: number, body: unknown): SavedPrompt {
  const parsed = promptInputSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Plantilla de prompt no válida");
  const data = parsed.data;
  const id = randomUUID();
  const now = Date.now();
  database().prepare(`
    INSERT INTO saved_prompts (id, principal_id, title, category, prompt, negative_prompt, tags, params, favorite, use_count, created_ms, updated_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id, owner, data.title, data.category, data.prompt, data.negativePrompt,
    JSON.stringify(data.tags), data.params ? JSON.stringify(data.params) : null,
    Number(data.favorite), now, now,
  );
  return {
    id,
    title: data.title,
    category: data.category,
    prompt: data.prompt,
    negativePrompt: data.negativePrompt,
    tags: data.tags,
    params: data.params ?? null,
    favorite: data.favorite,
    useCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function importPrompts(owner: number, items: unknown): SavedPrompt[] {
  const schema = z.array(promptInputSchema).min(1).max(50);
  const parsed = schema.safeParse(items);
  if (!parsed.success) throw new HttpError(400, "Listado de plantillas no válido");
  return transaction(db => {
    const now = Date.now();
    const insert = db.prepare(`
      INSERT INTO saved_prompts (id, principal_id, title, category, prompt, negative_prompt, tags, params, favorite, use_count, created_ms, updated_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);
    const created: SavedPrompt[] = [];
    for (const data of parsed.data) {
      const id = randomUUID();
      insert.run(
        id, owner, data.title, data.category, data.prompt, data.negativePrompt,
        JSON.stringify(data.tags), data.params ? JSON.stringify(data.params) : null,
        Number(data.favorite), now, now,
      );
      created.push({
        id,
        title: data.title,
        category: data.category,
        prompt: data.prompt,
        negativePrompt: data.negativePrompt,
        tags: data.tags,
        params: data.params ?? null,
        favorite: data.favorite,
        useCount: 0,
        createdAt: now,
        updatedAt: now,
      });
    }
    return created;
  });
}

export function updatePrompt(owner: number, body: unknown): SavedPrompt {
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Actualización de plantilla no válida");
  const { id, title, category, prompt, negativePrompt, tags, params, favorite, incrementUse } = parsed.data;
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  if (title !== undefined) { fields.push("title = ?"); values.push(title); }
  if (category !== undefined) { fields.push("category = ?"); values.push(category); }
  if (prompt !== undefined) { fields.push("prompt = ?"); values.push(prompt); }
  if (negativePrompt !== undefined) { fields.push("negative_prompt = ?"); values.push(negativePrompt); }
  if (tags !== undefined) { fields.push("tags = ?"); values.push(JSON.stringify(tags)); }
  if (params !== undefined) { fields.push("params = ?"); values.push(params ? JSON.stringify(params) : null); }
  if (favorite !== undefined) { fields.push("favorite = ?"); values.push(Number(favorite)); }
  if (incrementUse) { fields.push("use_count = use_count + 1"); }
  fields.push("updated_ms = ?");
  values.push(Date.now());
  values.push(id, owner);

  const updated = database().prepare(`UPDATE saved_prompts SET ${fields.join(", ")} WHERE id = ? AND principal_id = ?`).run(...values);
  if (!updated.changes) throw new HttpError(404, "Plantilla no encontrada");
  const row = database().prepare(`
    SELECT id, title, category, prompt, negative_prompt, tags, params, favorite, use_count, created_ms, updated_ms
    FROM saved_prompts WHERE id = ? AND principal_id = ?
  `).get(id, owner);
  return mapRow(row as Record<string, unknown>);
}

export function deletePrompt(owner: number, id: string) {
  const deleted = database().prepare("DELETE FROM saved_prompts WHERE id = ? AND principal_id = ?").run(id, owner);
  if (!deleted.changes) throw new HttpError(404, "Plantilla no encontrada");
}
