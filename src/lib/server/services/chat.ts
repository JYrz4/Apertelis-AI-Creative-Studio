import type { Principal } from "../auth";
import { chatProvider } from "../ai";
import { clampChatParams, ProviderError, type ChatParams } from "../ai/contracts";
import { database, transaction } from "../db";
import { HttpError } from "../errors";
import { limit } from "../rate-limit";
import { loadDraftAttachments } from "../repositories/attachments";
import {
  conversationContext,
  editAndReplaceFromUserMessageInTransaction,
  getConversation,
  replaceAssistantMessageInTransaction,
  requireConversation,
  saveTurnInTransaction,
} from "../repositories/conversations";
import { balance, chargeInTransaction, consumeHeldInTransaction, ensureCanAfford, refundHeld, releaseHeld, reserveCredits, withCredits } from "../tokens";

export type ChatMode =
  | "general"
  | "creative"
  | "prompt_build"
  | "prompt_improve"
  | "prompt_explain"
  | "prompt_generate"
  | "troubleshoot";

function safeMode(mode: unknown): ChatMode {
  const allowed: ChatMode[] = [
    "general",
    "creative",
    "prompt_build",
    "prompt_improve",
    "prompt_explain",
    "prompt_generate",
    "troubleshoot",
  ];
  return allowed.includes(mode as ChatMode) ? (mode as ChatMode) : "general";
}

function safeJsonParse(text: string) {
  try {
    const cleanText = text.replace(/```json/gi, "").replace(/```/g, "").trim();
    return { ok: true, data: JSON.parse(cleanText) };
  } catch {
    return { ok: false, data: null };
  }
}

function normalizeSpaces(s: unknown) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

export function looksNSFW(text: string) {
  const t = String(text || "").toLowerCase();
  const patterns = [
    "nsfw", "porn", "porno", "nude", "nudes", "naked", "sex", "sexual", "erotic",
    "erotico", "erótico", "hentai", "boobs", "breasts", "nipples", "genitals",
    "penis", "vagina", "cum", "fetish", "desnuda", "desnudo", "desnudas", "desnudos",
    "pornografia", "pornografía", "sexo", "erotica", "erótica",
  ];
  return patterns.some((p) => new RegExp(`\\b${p}\\b`, "i").test(t));
}

const PROMPT_BASE_POSITIVE = "high quality, detailed, well-composed, good lighting,";
const PROMPT_BASE_NEGATIVE = "low quality, blurry, jpeg artifacts, watermark, text, signature, distorted, deformed, extra limbs,";

export function getSystemPrompt(mode: ChatMode, customSystemPrompt?: string | null) {
  const baseSafety = `
Normas de seguridad y contexto (obligatorio):
- Este sistema es académico. Rechaza cualquier solicitud de contenido sexual explícito/pornográfico o con desnudos.
- Si el usuario pide contenido sexual, responde indicando que no puedes ayudar con ello y sugiere alternativas seguras.
- No inventes información factual sobre personajes o IPs si no tienes datos. Si falta información, pregunta 2-3 detalles concretos.
`.trim();

  const prompts: Record<ChatMode, string> = {
    general: `${baseSafety}\nEres un asistente útil. Responde de forma clara, breve y práctica.`,
    creative: `${baseSafety}\nAyuda a explorar ideas creativas concretas.`,
    troubleshoot: `${baseSafety}\nEres un asistente técnico para ComfyUI y generación de imágenes.\nDa pasos concretos de diagnóstico y solución. Si falta información, pide lo mínimo necesario (2-3 preguntas).`,
    prompt_explain: `${baseSafety}\nEres un experto en prompts para generación de imágenes.\nExplica qué hace el prompt del usuario y cómo afectará al resultado (composición, iluminación, estilo general, posibles fallos).`,
    prompt_improve: `${baseSafety}\nEres un experto en prompts para generación de imágenes.\nMejora el prompt del usuario sin cambiar su intención. Devuelve:\n- prompt_optimized (texto)\n- negative_prompt (texto)\nNo uses markdown, devuelve texto claro con etiquetas.`,
    prompt_generate: `${baseSafety}\nEres un experto en generación de imágenes.\nGenera un prompt completo (positivo y negativo) basado en la idea del usuario.\nIncluye sugerencias de parámetros básicos (por ejemplo steps y cfg) en una sección final.\nEvita contenido sexual o desnudos.`,
    prompt_build: `${baseSafety}
Eres un asistente experto en crear prompts para ComfyUI a partir de una idea breve.

Reglas:
1) Mantén la intención del usuario (NO contradigas ni cambies el significado).
2) Añade detalles útiles SOLO si el usuario no los dio (enriquecimiento).
3) Añade contexto coherente: entorno, iluminación, materiales, atmósfera.
4) NO incluyas desnudos ni contenido sexual.
5) Devuelve SOLO JSON válido (sin markdown, sin texto extra) con este esquema exacto:

{
  "positive_user": "string",
  "positive_enriched": "string",
  "negative_extra": "string",
  "params": { "aspect_ratio": "1:1|16:9|9:16|4:3|3:4", "steps": 20-35, "cfg": 4-9 },
  "notes": "string"
}

Si el usuario menciona un personaje específico y no hay suficientes detalles, NO inventes. En "notes" pide 2-3 detalles concretos.`,
  };

  const extra = customSystemPrompt?.trim() ? `\n\nInstrucciones adicionales del usuario:\n${customSystemPrompt.trim().slice(0, 2000)}` : "";
  return prompts[mode] + extra;
}

function buildFinalPromptsFromPack(pack: Record<string, unknown>) {
  const positiveUser = normalizeSpaces(pack?.positive_user);
  const positiveEnriched = normalizeSpaces(pack?.positive_enriched);
  const negativeExtra = normalizeSpaces(pack?.negative_extra);

  const positiveFinal = normalizeSpaces(`${PROMPT_BASE_POSITIVE} ${positiveUser} ${positiveEnriched}`);
  const negativeFinal = normalizeSpaces(`${PROMPT_BASE_NEGATIVE} ${negativeExtra}`);

  const params = pack?.params && typeof pack.params === "object" && !Array.isArray(pack.params)
    ? pack.params as Record<string, unknown>
    : null;

  return {
    positiveFinal,
    negativeFinal,
    params: {
      aspect_ratio: typeof params?.aspect_ratio === "string" ? params.aspect_ratio : "1:1",
      steps: Number(params?.steps) || 28,
      cfg: Number(params?.cfg) || 6.5,
    },
    notes: typeof pack?.notes === "string" ? pack.notes : "",
  };
}

function parsePromptPack(mode: ChatMode, reply: string) {
  if (mode !== "prompt_build") return null;
  const parsed = safeJsonParse(reply);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
    throw new ProviderError("provider_response", "El modelo no devolvio un prompt valido");
  }
  return buildFinalPromptsFromPack(parsed.data as Record<string, unknown>);
}

function sanitizeParams(raw: unknown): ChatParams | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const clamped = clampChatParams({
    temperature: typeof obj.temperature === "number" ? obj.temperature : undefined,
    maxTokens: typeof obj.maxTokens === "number" ? obj.maxTokens : undefined,
    topP: typeof obj.topP === "number" ? obj.topP : undefined,
    contextMessages: typeof obj.contextMessages === "number" ? obj.contextMessages : undefined,
  });
  return clamped;
}

function sanitizeAttachmentIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && /^[a-f0-9-]{36}$/i.test(item)).slice(0, 4);
}

export type ChatRequestInput = {
  message?: unknown;
  mode?: unknown;
  conversationId: number | null;
  model?: unknown;
  params?: unknown;
  systemPrompt?: unknown;
  attachmentIds?: unknown;
};

function prepareChatCall(principal: Principal, input: ChatRequestInput) {
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!message || message.length > 4000) throw new HttpError(400, "El mensaje debe tener entre 1 y 4000 caracteres");
  if (looksNSFW(message)) throw new HttpError(400, "Contenido no permitido");
  const mode = safeMode(input.mode);
  const params = sanitizeParams(input.params);
  const systemPrompt = typeof input.systemPrompt === "string" ? input.systemPrompt.trim().slice(0, 2000) || null : null;
  const requestedModel = typeof input.model === "string" ? input.model.trim().slice(0, 128) || undefined : undefined;
  const attachmentIds = sanitizeAttachmentIds(input.attachmentIds);
  const attachments = loadDraftAttachments(principal.id, attachmentIds);
  const maxMessages = params?.contextMessages ?? 16;
  const budget = input.conversationId === null
    ? { messages: [], totalMessages: 0, includedMessages: 0, estimatedTokens: 0, maxEstimatedTokens: 6000, truncated: false }
    : conversationContext(principal.id, input.conversationId, { maxMessages });

  limit("chat:" + principal.id, 12);
  if (principal.user_id === null) limit("chat-guests", 35);
  const provider = chatProvider();

  return {
    message,
    mode,
    params,
    systemPrompt,
    requestedModel,
    attachmentIds,
    attachments,
    budget,
    provider,
  };
}

export function completeChat(principal: Principal, input: ChatRequestInput, signal?: AbortSignal) {
  const ctx = prepareChatCall(principal, input);
  return withCredits(principal, "chat", ctx.provider.simulated, async () => {
    const reply = await ctx.provider.complete({
      system: getSystemPrompt(ctx.mode, ctx.systemPrompt),
      messages: [...ctx.budget.messages, { role: "user", content: ctx.message, attachments: ctx.attachments }],
      promptMode: ctx.mode === "prompt_build",
      model: ctx.requestedModel,
      params: ctx.params,
    }, signal);
    const promptPack = parsePromptPack(ctx.mode, reply);
    return { reply, promptPack };
  }, (db, { reply, promptPack }) => {
    const assistantMetadata = {
      provider: ctx.provider.id,
      model: ctx.requestedModel ?? ctx.provider.defaultModel,
      simulated: ctx.provider.simulated,
      ...(promptPack ? { promptPack } : {}),
    };
    const saved = saveTurnInTransaction(db, principal.id, input.conversationId, ctx.mode, ctx.message, reply, {
      model: ctx.requestedModel ?? ctx.provider.defaultModel,
      systemPrompt: ctx.systemPrompt,
      params: ctx.params ?? null,
      assistantMetadata,
      attachmentIds: ctx.attachmentIds,
    });
    return {
      mode: ctx.mode,
      message: reply,
      promptPack,
      simulated: ctx.provider.simulated,
      provider: ctx.provider.id,
      model: ctx.requestedModel ?? ctx.provider.defaultModel,
      conversationId: saved.conversationId,
      userMessageId: saved.userMessageId,
      assistantMessageId: saved.assistantMessageId,
      contextInfo: {
        totalMessages: ctx.budget.totalMessages + 2,
        includedMessages: ctx.budget.includedMessages + 1,
        estimatedTokens: ctx.budget.estimatedTokens + Math.ceil(ctx.message.length / 4),
        maxEstimatedTokens: ctx.budget.maxEstimatedTokens,
        truncated: ctx.budget.truncated,
      },
    };
  });
}

function encodeSSE(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createSSEStream(
  work: (emit: (event: string, data: unknown) => void, signal: AbortSignal) => Promise<void>,
  requestSignal: AbortSignal,
): Response {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  requestSignal.addEventListener("abort", onAbort, { once: true });
  if (requestSignal.aborted) controller.abort();

  const stream = new ReadableStream<Uint8Array>({
    async start(streamController) {
      let closed = false;
      const emit = (event: string, data: unknown) => {
        if (closed || controller.signal.aborted) return;
        try {
          streamController.enqueue(encodeSSE(event, data));
        } catch {
          closed = true;
        }
      };
      try {
        await work(emit, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error instanceof ProviderError) {
            emit("error", { error: error.message, code: error.code });
          } else if (error instanceof HttpError) {
            emit("error", { error: error.message, status: error.status });
          } else {
            emit("error", { error: "Error interno durante la respuesta" });
          }
        }
      } finally {
        requestSignal.removeEventListener("abort", onAbort);
        if (!closed) {
          try {
            streamController.close();
          } catch {}
        }
      }
    },
    cancel() {
      controller.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

export function streamChat(principal: Principal, input: ChatRequestInput, requestSignal: AbortSignal): Response {
  const ctx = prepareChatCall(principal, input);
  if (ctx.provider.simulated) {
    ensureCanAfford(principal, "chat");
  }
  const held = ctx.provider.simulated ? null : reserveCredits(principal, "chat");

  return createSSEStream(async (emit, signal) => {
    let completed = false;
    try {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      emit("meta", {
        provider: ctx.provider.id,
        model: ctx.requestedModel ?? ctx.provider.defaultModel,
        simulated: ctx.provider.simulated,
        mode: ctx.mode,
      });

      let content = "";
      let finishReason: string | undefined;
      let usage: { promptTokens?: number; completionTokens?: number } | undefined;

      for await (const event of ctx.provider.stream({
        system: getSystemPrompt(ctx.mode, ctx.systemPrompt),
        messages: [...ctx.budget.messages, { role: "user", content: ctx.message, attachments: ctx.attachments }],
        promptMode: ctx.mode === "prompt_build",
        model: ctx.requestedModel,
        params: ctx.params,
      }, signal)) {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (event.type === "delta") {
          content += event.text;
          emit("delta", { text: event.text });
        } else if (event.type === "done") {
          content = event.content;
          finishReason = event.finishReason;
          usage = event.usage;
        }
      }

      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const promptPack = parsePromptPack(ctx.mode, content);
      const assistantMetadata = {
        provider: ctx.provider.id,
        model: ctx.requestedModel ?? ctx.provider.defaultModel,
        simulated: ctx.provider.simulated,
        ...(finishReason ? { finishReason } : {}),
        ...(usage ? { usage } : {}),
        ...(promptPack ? { promptPack } : {}),
      };

      const persisted = transaction(db => {
        if (!held) {
          const debit = chargeInTransaction(db, principal, "chat");
          if (!debit) throw new HttpError(402, "No tienes suficientes créditos");
        }
        if (held) consumeHeldInTransaction(db, principal, held);
        const saved = saveTurnInTransaction(db, principal.id, input.conversationId, ctx.mode, ctx.message, content, {
          model: ctx.requestedModel ?? ctx.provider.defaultModel,
          systemPrompt: ctx.systemPrompt,
          params: ctx.params ?? null,
          assistantMetadata,
          attachmentIds: ctx.attachmentIds,
        });
        return { ...saved, ...balance(principal) };
      });
      completed = true;

      emit("done", {
        mode: ctx.mode,
        message: content,
        promptPack,
        simulated: ctx.provider.simulated,
        provider: ctx.provider.id,
        model: ctx.requestedModel ?? ctx.provider.defaultModel,
        conversationId: persisted.conversationId,
        userMessageId: persisted.userMessageId,
        assistantMessageId: persisted.assistantMessageId,
        tokensRemaining: persisted.tokensRemaining,
        maxTokens: persisted.maxTokens,
        plan: persisted.plan,
        contextInfo: {
          totalMessages: ctx.budget.totalMessages + 2,
          includedMessages: ctx.budget.includedMessages + 1,
          estimatedTokens: ctx.budget.estimatedTokens + Math.ceil(ctx.message.length / 4),
          maxEstimatedTokens: ctx.budget.maxEstimatedTokens,
          truncated: ctx.budget.truncated,
        },
      });
    } finally {
      if (held) {
        if (!completed) refundHeld(principal, held);
        else releaseHeld(held);
      }
    }
  }, requestSignal);
}

export type RegenerateInput = {
  conversationId: number;
  messageId: number;
  newUserContent?: string;
  model?: string;
  params?: unknown;
  systemPrompt?: string | null;
};

export async function regenerateTurn(principal: Principal, input: RegenerateInput, signal?: AbortSignal) {
  requireConversation(principal.id, input.conversationId);
  const conv = getConversation(principal.id, input.conversationId);
  const mode = safeMode(conv.mode);
  const params = sanitizeParams(input.params) ?? conv.params ?? undefined;
  const sysPrompt = input.systemPrompt !== undefined ? input.systemPrompt : conv.systemPrompt;
  const target = database().prepare("SELECT id, role, content FROM messages WHERE id = ? AND conversation_id = ?")
    .get(input.messageId, input.conversationId);
  if (!target) throw new HttpError(404, "Mensaje no encontrado");

  let editedUserContent: string | null = null;
  let userPromptText = "";
  let contextBeforeId = input.messageId;

  if (target.role === "user") {
    editedUserContent = (input.newUserContent ?? String(target.content)).trim();
    if (!editedUserContent || editedUserContent.length > 4000) {
      throw new HttpError(400, "El mensaje debe tener entre 1 y 4000 caracteres");
    }
    if (looksNSFW(editedUserContent)) throw new HttpError(400, "Contenido no permitido");
    userPromptText = editedUserContent;
    contextBeforeId = input.messageId;
  } else {
    const prevUser = database().prepare(`
      SELECT id, content FROM messages
      WHERE conversation_id = ? AND id < ? AND role = 'user'
      ORDER BY id DESC LIMIT 1
    `).get(input.conversationId, input.messageId);
    if (!prevUser) throw new HttpError(400, "No hay un mensaje previo del usuario para regenerar");
    userPromptText = String(prevUser.content);
    contextBeforeId = Number(prevUser.id);
  }

  const budget = conversationContext(principal.id, input.conversationId, {
    beforeMessageId: contextBeforeId,
    maxMessages: params?.contextMessages ?? 16,
  });

  limit("chat:" + principal.id, 12);
  if (principal.user_id === null) limit("chat-guests", 35);
  const provider = chatProvider();
  const chosenModel = input.model?.trim() || conv.model || undefined;

  return withCredits(principal, "chat", provider.simulated, async () => {
    const reply = await provider.complete({
      system: getSystemPrompt(mode, sysPrompt),
      messages: [...budget.messages, { role: "user", content: userPromptText }],
      promptMode: mode === "prompt_build",
      model: chosenModel,
      params,
    }, signal);
    const promptPack = parsePromptPack(mode, reply);
    return { reply, promptPack };
  }, (db, { reply, promptPack }) => {
    const assistantMeta = {
      provider: provider.id,
      model: chosenModel ?? provider.defaultModel,
      simulated: provider.simulated,
      regeneratedAt: new Date().toISOString(),
      ...(promptPack ? { promptPack } : {}),
    };
    if (editedUserContent !== null) {
      const saved = editAndReplaceFromUserMessageInTransaction(
        db, principal.id, input.conversationId, input.messageId, editedUserContent, reply, assistantMeta,
      );
      return {
        conversationId: input.conversationId,
        userMessageId: input.messageId,
        assistantMessageId: saved.assistantMessageId,
        message: reply,
        promptPack,
        simulated: provider.simulated,
        provider: provider.id,
        model: chosenModel ?? provider.defaultModel,
      };
    } else {
      replaceAssistantMessageInTransaction(
        db, principal.id, input.conversationId, input.messageId, reply, assistantMeta,
      );
      return {
        conversationId: input.conversationId,
        assistantMessageId: input.messageId,
        message: reply,
        promptPack,
        simulated: provider.simulated,
        provider: provider.id,
        model: chosenModel ?? provider.defaultModel,
      };
    }
  });
}
