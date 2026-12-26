import { z } from "zod";
import { database, transaction } from "../db";
import { HttpError } from "../errors";
import type { ChatAttachmentInput, ChatMessage, ChatParams } from "../ai/contracts";

const PAGE_SIZE = 20;

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

export type ContextBudget = {
  messages: ChatMessage[];
  totalMessages: number;
  includedMessages: number;
  estimatedTokens: number;
  maxEstimatedTokens: number;
  truncated: boolean;
};

export function trimContextBudget(
  rows: Array<{ role: "user" | "assistant"; content: string; attachments?: ChatAttachmentInput[] }>,
  maxMessages = 16,
  maxChars = 24_000,
): ContextBudget {
  const safeMaxMessages = Math.min(40, Math.max(2, Math.round(maxMessages)));
  const safeMaxChars = Math.min(64_000, Math.max(1000, Math.round(maxChars)));
  const totalMessages = rows.length;
  const selected: ChatMessage[] = [];
  let chars = 0;

  for (let i = rows.length - 1; i >= 0 && selected.length < safeMaxMessages; i--) {
    const item = rows[i];
    const attachmentChars = (item.attachments ?? []).reduce((acc, a) => acc + (a.extractedText?.length ?? 0), 0);
    const len = item.content.length + attachmentChars;
    if (selected.length > 0 && chars + len > safeMaxChars) break;
    chars += len;
    selected.push({
      role: item.role,
      content: item.content.slice(0, Math.max(2000, safeMaxChars)),
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
    });
  }

  selected.reverse();
  const estimatedTokens = Math.ceil(chars / 4);
  return {
    messages: selected,
    totalMessages,
    includedMessages: selected.length,
    estimatedTokens,
    maxEstimatedTokens: Math.ceil(safeMaxChars / 4),
    truncated: selected.length < totalMessages,
  };
}

export function requireConversation(owner: number, id: number) {
  const match = database().prepare("SELECT id FROM conversations WHERE id = ? AND principal_id = ?").get(id, owner);
  if (!match) throw new HttpError(404, "Conversacion no encontrada");
}

export function getConversation(owner: number, id: number) {
  const row = database().prepare(`
    SELECT id, title, mode, pinned, archived, folder, model, system_prompt, params, created_at, updated_at
    FROM conversations WHERE id = ? AND principal_id = ?
  `).get(id, owner);
  if (!row) throw new HttpError(404, "Conversacion no encontrada");
  return {
    id: Number(row.id),
    title: String(row.title),
    mode: String(row.mode),
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    folder: String(row.folder ?? ""),
    model: typeof row.model === "string" ? row.model : null,
    systemPrompt: typeof row.system_prompt === "string" ? row.system_prompt : null,
    params: typeof row.params === "string" ? safeParseJson(row.params) as ChatParams | null : null,
    created_at: String(row.created_at),
    updated_at: typeof row.updated_at === "string" ? row.updated_at : String(row.created_at),
  };
}

function safeParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function loadMessageAttachments(owner: number, messageIds: number[]): Map<number, ChatAttachmentInput[]> {
  const map = new Map<number, ChatAttachmentInput[]>();
  if (messageIds.length === 0) return map;
  const placeholders = messageIds.map(() => "?").join(",");
  const rows = database().prepare(`
    SELECT id, message_id, filename, mime_type, kind, extracted_text, content
    FROM attachments WHERE principal_id = ? AND message_id IN (${placeholders})
  `).all(owner, ...messageIds);
  for (const row of rows) {
    const mid = Number(row.message_id);
    const list = map.get(mid) ?? [];
    list.push({
      id: String(row.id),
      filename: String(row.filename),
      mimeType: String(row.mime_type),
      kind: row.kind === "image" ? "image" : "text",
      extractedText: typeof row.extracted_text === "string" ? row.extracted_text : undefined,
      imageBase64: row.content instanceof Uint8Array ? Buffer.from(row.content).toString("base64") : undefined,
    });
    map.set(mid, list);
  }
  return map;
}

export function conversationContext(
  owner: number,
  id: number,
  options?: { beforeMessageId?: number; maxMessages?: number; maxChars?: number },
): ContextBudget {
  requireConversation(owner, id);
  const db = database();
  const limitCount = Math.min(80, Math.max(2, options?.maxMessages ?? 16));
  const rawRows = options?.beforeMessageId !== undefined
    ? db.prepare(`
        SELECT id, role, content FROM messages
        WHERE conversation_id = ? AND id < ?
        ORDER BY id DESC LIMIT ?
      `).all(id, options.beforeMessageId, limitCount)
    : db.prepare(`
        SELECT id, role, content FROM messages
        WHERE conversation_id = ?
        ORDER BY id DESC LIMIT ?
      `).all(id, limitCount);
  const countRow = options?.beforeMessageId !== undefined
    ? db.prepare("SELECT count(*) AS total FROM messages WHERE conversation_id = ? AND id < ?").get(id, options.beforeMessageId)
    : db.prepare("SELECT count(*) AS total FROM messages WHERE conversation_id = ?").get(id);
  const ordered = rawRows.reverse();
  const attMap = loadMessageAttachments(owner, ordered.map(r => Number(r.id)));
  const messages = ordered.map(row => ({
    role: row.role === "assistant" ? "assistant" as const : "user" as const,
    content: String(row.content),
    attachments: attMap.get(Number(row.id)),
  }));
  const budget = trimContextBudget(messages, limitCount, options?.maxChars ?? 24_000);
  return {
    ...budget,
    totalMessages: Number(countRow?.total ?? budget.totalMessages),
    truncated: budget.includedMessages < Number(countRow?.total ?? budget.totalMessages),
  };
}

export function saveTurnInTransaction(
  db: ReturnType<typeof database>,
  owner: number,
  id: number | null,
  mode: string,
  message: string,
  reply: string,
  options?: {
    model?: string | null;
    systemPrompt?: string | null;
    params?: ChatParams | null;
    assistantMetadata?: Record<string, unknown> | null;
    attachmentIds?: string[];
  },
) {
  if (id !== null) requireConversation(owner, id);
  const now = new Date().toISOString();
  const conversationId = id ?? Number(db.prepare(`
    INSERT INTO conversations (principal_id, title, mode, model, system_prompt, params, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    owner,
    message.slice(0, 50),
    mode,
    options?.model ?? null,
    options?.systemPrompt ?? null,
    options?.params ? JSON.stringify(options.params) : null,
    now,
  ).lastInsertRowid);

  if (id !== null) {
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND principal_id = ?")
      .run(now, id, owner);
  }

  const insert = db.prepare("INSERT INTO messages (conversation_id, role, content, metadata) VALUES (?, ?, ?, ?)");
  const userMeta = options?.attachmentIds?.length ? JSON.stringify({ attachmentIds: options.attachmentIds }) : null;
  const userMessageId = Number(insert.run(conversationId, "user", message, userMeta).lastInsertRowid);
  const assistantMeta = options?.assistantMetadata ? JSON.stringify(options.assistantMetadata) : null;
  const assistantMessageId = Number(insert.run(conversationId, "assistant", reply, assistantMeta).lastInsertRowid);

  if (options?.attachmentIds?.length) {
    const link = db.prepare(`
      UPDATE attachments SET conversation_id = ?, message_id = ?
      WHERE id = ? AND principal_id = ? AND message_id IS NULL
    `);
    for (const attId of options.attachmentIds) {
      link.run(conversationId, userMessageId, attId, owner);
    }
  }

  return { conversationId, userMessageId, assistantMessageId };
}

export function replaceAssistantMessageInTransaction(
  db: ReturnType<typeof database>,
  owner: number,
  conversationId: number,
  targetMessageId: number,
  newContent: string,
  assistantMetadata: Record<string, unknown> | null,
) {
  requireConversation(owner, conversationId);
  const target = db.prepare("SELECT id, role FROM messages WHERE id = ? AND conversation_id = ?").get(targetMessageId, conversationId);
  if (!target) throw new HttpError(404, "Mensaje no encontrado");
  if (target.role !== "assistant") throw new HttpError(400, "Solo puedes regenerar respuestas del asistente");
  db.prepare("DELETE FROM messages WHERE conversation_id = ? AND id > ?").run(conversationId, targetMessageId);
  db.prepare("UPDATE messages SET content = ?, metadata = ? WHERE id = ? AND conversation_id = ?")
    .run(newContent, assistantMetadata ? JSON.stringify(assistantMetadata) : null, targetMessageId, conversationId);
  db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND principal_id = ?")
    .run(new Date().toISOString(), conversationId, owner);
}

export function editAndReplaceFromUserMessageInTransaction(
  db: ReturnType<typeof database>,
  owner: number,
  conversationId: number,
  userMessageId: number,
  newUserContent: string,
  newReply: string,
  assistantMetadata: Record<string, unknown> | null,
) {
  requireConversation(owner, conversationId);
  const target = db.prepare("SELECT id, role, metadata FROM messages WHERE id = ? AND conversation_id = ?").get(userMessageId, conversationId);
  if (!target) throw new HttpError(404, "Mensaje no encontrado");
  if (target.role !== "user") throw new HttpError(400, "Solo puedes editar tus propios mensajes");
  const prevMeta = typeof target.metadata === "string" ? safeParseJson(target.metadata) as Record<string, unknown> | null : null;
  const updatedUserMeta = { ...(prevMeta ?? {}), editedAt: new Date().toISOString() };
  db.prepare("UPDATE messages SET content = ?, metadata = ? WHERE id = ? AND conversation_id = ?")
    .run(newUserContent, JSON.stringify(updatedUserMeta), userMessageId, conversationId);
  db.prepare("DELETE FROM messages WHERE conversation_id = ? AND id > ?").run(conversationId, userMessageId);
  const assistantMessageId = Number(
    db.prepare("INSERT INTO messages (conversation_id, role, content, metadata) VALUES (?, 'assistant', ?, ?)")
      .run(conversationId, newReply, assistantMetadata ? JSON.stringify(assistantMetadata) : null).lastInsertRowid,
  );
  db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND principal_id = ?")
    .run(new Date().toISOString(), conversationId, owner);
  return { assistantMessageId };
}

export function editMessageInPlace(owner: number, conversationId: number, messageId: number, content: string) {
  return transaction(db => {
    requireConversation(owner, conversationId);
    const existing = db.prepare("SELECT id, role, metadata FROM messages WHERE id = ? AND conversation_id = ?").get(messageId, conversationId);
    if (!existing) throw new HttpError(404, "Mensaje no encontrado");
    if (existing.role !== "user") throw new HttpError(400, "Solo puedes editar mensajes propios");
    const prevMeta = typeof existing.metadata === "string" ? safeParseJson(existing.metadata) as Record<string, unknown> | null : null;
    const nextMeta = JSON.stringify({ ...(prevMeta ?? {}), editedAt: new Date().toISOString() });
    db.prepare("UPDATE messages SET content = ?, metadata = ? WHERE id = ? AND conversation_id = ?")
      .run(content, nextMeta, messageId, conversationId);
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND principal_id = ?")
      .run(new Date().toISOString(), conversationId, owner);
    return { id: messageId, content, metadata: JSON.parse(nextMeta) as Record<string, unknown> };
  });
}

export function messagePage(owner: number, id: number, before?: number) {
  requireConversation(owner, id);
  const db = database();
  const columns = "SELECT id, conversation_id, role, content, metadata, created_at FROM messages WHERE conversation_id = ?";
  const rows = before === undefined
    ? db.prepare(columns + " ORDER BY id DESC LIMIT ?").all(id, PAGE_SIZE + 1)
    : db.prepare(columns + " AND id < ? ORDER BY id DESC LIMIT ?").all(id, before, PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE).reverse();
  const attIds = page.map(r => Number(r.id));
  const attRows = attIds.length === 0 ? [] : db.prepare(`
    SELECT id, message_id, filename, mime_type, size_bytes, kind
    FROM attachments WHERE principal_id = ? AND message_id IN (${attIds.map(() => "?").join(",")})
  `).all(owner, ...attIds);
  const attByMsg = new Map<number, Array<{ id: string; filename: string; mimeType: string; sizeBytes: number; kind: string; url: string }>>();
  for (const att of attRows) {
    const mid = Number(att.message_id);
    const list = attByMsg.get(mid) ?? [];
    list.push({
      id: String(att.id),
      filename: String(att.filename),
      mimeType: String(att.mime_type),
      sizeBytes: Number(att.size_bytes),
      kind: String(att.kind),
      url: "/api/attachments/" + String(att.id),
    });
    attByMsg.set(mid, list);
  }

  return {
    messages: page.map(row => ({
      id: Number(row.id),
      conversation_id: Number(row.conversation_id),
      role: row.role,
      content: row.content,
      created_at: row.created_at,
      metadata: typeof row.metadata === "string" ? safeParseJson(row.metadata) : null,
      attachments: attByMsg.get(Number(row.id)) ?? [],
    })),
    nextCursor: rows.length > PAGE_SIZE ? Number(rows[PAGE_SIZE - 1].id) : null,
  };
}

export type ListConversationsOptions = {
  before?: number;
  summaries: boolean;
  q?: string;
  archived?: "0" | "1" | "all";
  folder?: string;
  pinnedOnly?: boolean;
};

export function listConversations(owner: number, beforeOrOptions: number | undefined | ListConversationsOptions, legacySummaries?: boolean) {
  const options: ListConversationsOptions = typeof beforeOrOptions === "object" && beforeOrOptions !== null
    ? beforeOrOptions
    : { before: beforeOrOptions, summaries: Boolean(legacySummaries), archived: "0" };

  const db = database();
  const where: string[] = ["c.principal_id = ?"];
  const params: Array<string | number> = [owner];

  if (options.archived === "0" || !options.archived) {
    where.push("c.archived = 0");
  } else if (options.archived === "1") {
    where.push("c.archived = 1");
  }

  if (options.pinnedOnly) {
    where.push("c.pinned = 1");
  }

  if (options.folder && options.folder.trim()) {
    where.push("c.folder = ?");
    params.push(options.folder.trim().slice(0, 48));
  }

  if (options.q && options.q.trim()) {
    const pattern = "%" + escapeLikePattern(options.q.trim().slice(0, 120)) + "%";
    where.push("(c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'))");
    params.push(pattern, pattern);
  }

  if (options.before !== undefined) {
    where.push("c.id < ?");
    params.push(options.before);
  }

  const query = `
    SELECT c.id, c.title, c.mode, c.pinned, c.archived, c.folder, c.model, c.system_prompt, c.params, c.created_at,
      (SELECT substr(m.content, 1, 120) FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
      coalesce(c.updated_at, (SELECT m.created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1), c.created_at) AS updated_at
    FROM conversations c
    WHERE ${where.join(" AND ")}
    ORDER BY c.pinned DESC, c.id DESC
    LIMIT ?`;
  params.push(PAGE_SIZE + 1);

  const rows = db.prepare(query).all(...params);
  const page = rows.slice(0, PAGE_SIZE).map(row => ({
    ...row,
    id: Number(row.id),
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    folder: String(row.folder ?? ""),
    model: typeof row.model === "string" ? row.model : null,
    system_prompt: typeof row.system_prompt === "string" ? row.system_prompt : null,
    params: typeof row.params === "string" ? safeParseJson(row.params) : null,
    message_count: Number(row.message_count ?? 0),
  }));

  const folders = db.prepare(`
    SELECT DISTINCT folder FROM conversations
    WHERE principal_id = ? AND folder <> '' ORDER BY folder ASC LIMIT 50
  `).all(owner).map(r => String(r.folder));

  return {
    conversations: options.summaries ? page : page.map(row => ({ ...row, ...messagePage(owner, Number(row.id)) })),
    nextCursor: rows.length > PAGE_SIZE ? Number(page.at(-1)?.id) : null,
    folders,
  };
}

const patchConversationSchema = z.object({
  id: z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)]).transform(Number),
  title: z.string().trim().min(1).max(120).optional(),
  mode: z.enum(["general", "creative", "prompt_build", "prompt_improve", "prompt_explain", "prompt_generate", "troubleshoot"]).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  folder: z.string().trim().max(48).optional(),
  model: z.string().trim().max(128).nullable().optional(),
  systemPrompt: z.string().trim().max(2000).nullable().optional(),
  params: z.object({
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().int().min(64).max(8192).optional(),
    topP: z.number().min(0.05).max(1).optional(),
    contextMessages: z.number().int().min(2).max(40).optional(),
  }).nullable().optional(),
});

export function updateConversation(owner: number, body: unknown) {
  const parsed = patchConversationSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Datos de conversación no válidos");
  const { id, title, mode, pinned, archived, folder, model, systemPrompt, params } = parsed.data;
  requireConversation(owner, id);
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  if (title !== undefined) { fields.push("title = ?"); values.push(title); }
  if (mode !== undefined) { fields.push("mode = ?"); values.push(mode); }
  if (pinned !== undefined) { fields.push("pinned = ?"); values.push(Number(pinned)); }
  if (archived !== undefined) { fields.push("archived = ?"); values.push(Number(archived)); }
  if (folder !== undefined) { fields.push("folder = ?"); values.push(folder); }
  if (model !== undefined) { fields.push("model = ?"); values.push(model); }
  if (systemPrompt !== undefined) { fields.push("system_prompt = ?"); values.push(systemPrompt); }
  if (params !== undefined) { fields.push("params = ?"); values.push(params ? JSON.stringify(params) : null); }
  if (fields.length > 0) {
    fields.push("updated_at = ?");
    values.push(new Date().toISOString());
    values.push(id, owner);
    database().prepare(`UPDATE conversations SET ${fields.join(", ")} WHERE id = ? AND principal_id = ?`).run(...values);
  }
  return getConversation(owner, id);
}

export function deleteConversation(owner: number, id: number) {
  if (!database().prepare("DELETE FROM conversations WHERE id = ? AND principal_id = ?").run(id, owner).changes) {
    throw new HttpError(404, "Conversacion no encontrada");
  }
}

export function exportConversations(owner: number, id?: number) {
  const db = database();
  const rows = id !== undefined
    ? [getConversation(owner, id)]
    : db.prepare(`
        SELECT id, title, mode, pinned, archived, folder, model, system_prompt, params, created_at, updated_at
        FROM conversations WHERE principal_id = ? ORDER BY id DESC
      `).all(owner).map(row => ({
        id: Number(row.id),
        title: String(row.title),
        mode: String(row.mode),
        pinned: Boolean(row.pinned),
        archived: Boolean(row.archived),
        folder: String(row.folder ?? ""),
        model: typeof row.model === "string" ? row.model : null,
        systemPrompt: typeof row.system_prompt === "string" ? row.system_prompt : null,
        params: typeof row.params === "string" ? safeParseJson(row.params) as ChatParams | null : null,
        created_at: String(row.created_at),
        updated_at: typeof row.updated_at === "string" ? row.updated_at : String(row.created_at),
      }));

  return rows.map(conv => ({
    ...conv,
    messages: db.prepare(`
      SELECT role, content, metadata, created_at FROM messages
      WHERE conversation_id = ? ORDER BY id ASC
    `).all(conv.id).map(m => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content),
      metadata: typeof m.metadata === "string" ? safeParseJson(m.metadata) : null,
      created_at: String(m.created_at),
    })),
  }));
}

export function conversationsToMarkdown(items: ReturnType<typeof exportConversations>): string {
  return items.map(conv => {
    const header = [
      `# ${conv.title}`,
      "",
      `- **Modo:** \`${conv.mode}\``,
      conv.folder ? `- **Carpeta:** ${conv.folder}` : null,
      conv.model ? `- **Modelo:** \`${conv.model}\`` : null,
      `- **Creada:** ${conv.created_at}`,
      "",
      "---",
      "",
    ].filter(line => line !== null).join("\n");
    const body = conv.messages.map(m => `### ${m.role === "user" ? "Usuario" : "Lumora"}\n\n${m.content}\n`).join("\n");
    return header + body;
  }).join("\n---\n\n");
}

const importConversationSchema = z.object({
  title: z.string().trim().min(1).max(120),
  mode: z.enum(["general", "creative", "prompt_build", "prompt_improve", "prompt_explain", "prompt_generate", "troubleshoot"]).default("general"),
  folder: z.string().trim().max(48).default(""),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  systemPrompt: z.string().trim().max(2000).nullable().optional(),
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(16_000),
  })).min(1).max(200),
});

const importPayloadSchema = z.union([
  z.object({ conversations: z.array(importConversationSchema).min(1).max(25) }),
  importConversationSchema,
]);

export function importConversations(owner: number, payload: unknown): number[] {
  const parsed = importPayloadSchema.safeParse(payload);
  if (!parsed.success) throw new HttpError(400, "Archivo de importación no válido");
  const list = "conversations" in parsed.data ? parsed.data.conversations : [parsed.data];
  const now = new Date().toISOString();
  return transaction(db => {
    const insertConv = db.prepare(`
      INSERT INTO conversations (principal_id, title, mode, pinned, archived, folder, system_prompt, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertMsg = db.prepare("INSERT INTO messages (conversation_id, role, content, metadata) VALUES (?, ?, ?, ?)");
    const ids: number[] = [];
    for (const item of list) {
      const id = Number(insertConv.run(
        owner, item.title, item.mode, Number(item.pinned), Number(item.archived),
        item.folder, item.systemPrompt ?? null, now,
      ).lastInsertRowid);
      for (const msg of item.messages) {
        insertMsg.run(id, msg.role, msg.content, JSON.stringify({ imported: true }));
      }
      ids.push(id);
    }
    return ids;
  });
}
