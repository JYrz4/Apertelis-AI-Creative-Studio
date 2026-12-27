import { performance } from "node:perf_hooks";
import {
  clampChatParams,
  ProviderError,
  type ChatMessage,
  type ChatProvider,
  type ChatStreamEvent,
  type DiscoveredModel,
  type ProviderDiagnostic,
} from "./contracts";
import { completionProvider, requireReply, resolveModel } from "./chat-completions";
import { fetchProvider, openProviderStream, parseNDJSONLines, readProviderJson, validateLoopbackUrl } from "./transport";

const runtime = globalThis as typeof globalThis & { lumoraLocalChatActive?: boolean };

function formatMessagesForOllama(system: string, messages: ChatMessage[]) {
  const out: Array<{ role: "system" | "user" | "assistant"; content: string; images?: string[] }> = [
    { role: "system", content: system },
  ];
  for (const msg of messages) {
    const textAttachments = (msg.attachments ?? []).filter(a => a.kind === "text" && a.extractedText);
    const prefix = textAttachments.length > 0
      ? textAttachments.map(a => `[Archivo adjunto: ${a.filename}]\n${a.extractedText}\n[Fin de ${a.filename}]`).join("\n\n") + "\n\n"
      : "";
    const images = (msg.attachments ?? [])
      .filter(a => a.kind === "image" && a.imageBase64)
      .map(a => a.imageBase64 as string);
    out.push({
      role: msg.role,
      content: prefix + msg.content,
      ...(images.length > 0 && msg.role === "user" ? { images } : {}),
    });
  }
  return out;
}

export function localChatProvider(kind: "ollama" | "openai-compatible"): ChatProvider {
  const model = process.env.LOCAL_CHAT_MODEL?.trim();
  if (!model || model.endsWith(":cloud")) {
    throw new ProviderError("provider_config", "Selecciona un modelo de chat instalado localmente");
  }
  const ollama = kind === "ollama";
  const fallback = ollama ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234/v1";
  const base = validateLoopbackUrl(
    process.env.LOCAL_CHAT_URL ?? fallback,
    ollama ? ["/"] : ["/v1", "/v1/"],
    "chat local",
  );

  function withConcurrencyLock<T>(work: () => Promise<T>): Promise<T> {
    if (runtime.lumoraLocalChatActive) {
      throw new ProviderError("provider_unavailable", "Ya hay una solicitud de chat local en ejecución");
    }
    runtime.lumoraLocalChatActive = true;
    return work().finally(() => { runtime.lumoraLocalChatActive = false; });
  }

  async function listOllamaModels(signal?: AbortSignal): Promise<DiscoveredModel[]> {
    const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
    return fetchProvider(new URL("/api/tags", base), { method: "GET", signal: reqSignal }, async response => {
      const payload = await readProviderJson(response) as { models?: Array<{ name?: unknown; size?: unknown }> } | null;
      if (!Array.isArray(payload?.models)) {
        throw new ProviderError("provider_response", "Ollama devolvió un listado de modelos no válido");
      }
      return payload.models
        .filter(item => typeof item?.name === "string" && item.name.trim().length > 0 && !String(item.name).endsWith(":cloud"))
        .map(item => ({
          id: String(item.name),
          label: String(item.name),
          simulated: false,
          sizeBytes: typeof item.size === "number" ? item.size : undefined,
        }));
    }, "Ollama");
  }

  const inner: ChatProvider = ollama ? {
    id: "ollama",
    label: "Ollama (local)",
    simulated: false,
    local: true,
    defaultModel: model,
    capabilities: {
      streaming: true,
      modelDiscovery: true,
      vision: true,
      jsonMode: true,
      systemPrompt: true,
      temperature: true,
      maxTokens: true,
      topP: true,
    },
    async listModels(signal) {
      try {
        const models = await listOllamaModels(signal);
        return models.length > 0 ? models : [{ id: model, label: model, simulated: false }];
      } catch {
        return [{ id: model, label: model, simulated: false }];
      }
    },
    async diagnose(signal): Promise<ProviderDiagnostic> {
      const start = performance.now();
      try {
        const models = await listOllamaModels(signal);
        const found = models.some(m => m.id === model || m.id.startsWith(model + ":"));
        return {
          ok: true,
          status: "ready",
          latencyMs: Math.round(performance.now() - start),
          message: found
            ? `Ollama disponible. Modelo configurado (${model}) detectado.`
            : `Ollama responde (${models.length} modelo${models.length === 1 ? "" : "s"}), pero no se encontró ${model}.`,
          models,
        };
      } catch (error) {
        if (error instanceof ProviderError) {
          return {
            ok: false,
            status: error.code === "provider_config" ? "misconfigured" : "unavailable",
            latencyMs: Math.round(performance.now() - start),
            message: error.message,
            code: error.code,
          };
        }
        throw error;
      }
    },
    async complete({ system, messages, promptMode, model: requestedModel, params }, callerSignal) {
      const p = clampChatParams(params);
      const chosenModel = resolveModel(requestedModel, model, false);
      const timer = AbortSignal.timeout(90_000);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timer]) : timer;
      return fetchProvider(new URL("/api/chat", base), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: chosenModel,
          messages: formatMessagesForOllama(system, messages),
          stream: false,
          keep_alive: 0,
          options: {
            num_predict: p.maxTokens,
            temperature: p.temperature,
            ...(p.topP !== undefined ? { top_p: p.topP } : {}),
          },
          ...(promptMode ? { format: "json" } : {}),
        }),
        signal,
      }, async response => {
        const payload = await readProviderJson(response) as { message?: { content?: unknown } } | null;
        return requireReply(payload?.message?.content, "Ollama");
      }, "Ollama");
    },
    async *stream({ system, messages, promptMode, model: requestedModel, params }, callerSignal): AsyncGenerator<ChatStreamEvent, void, void> {
      const p = clampChatParams(params);
      const chosenModel = resolveModel(requestedModel, model, false);
      const timer = AbortSignal.timeout(90_000);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timer]) : timer;
      const response = await openProviderStream(new URL("/api/chat", base), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: chosenModel,
          messages: formatMessagesForOllama(system, messages),
          stream: true,
          keep_alive: 0,
          options: {
            num_predict: p.maxTokens,
            temperature: p.temperature,
            ...(p.topP !== undefined ? { top_p: p.topP } : {}),
          },
          ...(promptMode ? { format: "json" } : {}),
        }),
        signal,
      }, "Ollama");

      let content = "";
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      let completed = false;
      try {
        for await (const raw of parseNDJSONLines(response, signal)) {
          const chunk = raw as {
            error?: unknown;
            message?: { content?: unknown };
            done?: boolean;
            prompt_eval_count?: unknown;
            eval_count?: unknown;
          };
          if (chunk?.error != null) {
            throw new ProviderError("provider_response", "Ollama interrumpió la respuesta");
          }
          const piece = chunk?.message?.content;
          if (typeof piece === "string" && piece.length > 0) {
            content += piece;
            yield { type: "delta", text: piece };
          }
          if (chunk?.done === true) {
            completed = true;
            promptTokens = typeof chunk.prompt_eval_count === "number" ? chunk.prompt_eval_count : undefined;
            completionTokens = typeof chunk.eval_count === "number" ? chunk.eval_count : undefined;
            break;
          }
        }
      } catch (error) {
        if (callerSignal?.aborted) throw error;
        if (signal.aborted) throw new ProviderError("provider_timeout", "Ollama no respondio a tiempo");
        if (error instanceof ProviderError) throw error;
        throw new ProviderError("provider_response", "Respuesta en streaming no válida de Ollama");
      }
      signal.throwIfAborted();
      if (!completed) {
        throw new ProviderError("provider_response", "Ollama interrumpió la respuesta");
      }
      if (!content.trim()) {
        throw new ProviderError("provider_response", "Ollama devolvió una respuesta vacía");
      }
      yield {
        type: "done",
        content,
        finishReason: "stop",
        usage: { promptTokens, completionTokens },
      };
    },
  } : completionProvider({
    id: "openai-compatible",
    endpoint: new URL("/v1/chat/completions", base),
    modelsEndpoint: new URL("/v1/models", base),
    model,
    label: "Chat local",
    key: process.env.LOCAL_CHAT_API_KEY?.trim(),
    local: true,
    timeoutMs: 90_000,
    capabilities: {
      streaming: true,
      modelDiscovery: true,
      vision: false,
      jsonMode: true,
      systemPrompt: true,
      temperature: true,
      maxTokens: true,
      topP: true,
    },
  });

  return {
    ...inner,
    async complete(input, signal) {
      return withConcurrencyLock(() => inner.complete(input, signal));
    },
    async *stream(input, signal): AsyncGenerator<ChatStreamEvent, void, void> {
      if (runtime.lumoraLocalChatActive) {
        throw new ProviderError("provider_unavailable", "Ya hay una solicitud de chat local en ejecución");
      }
      runtime.lumoraLocalChatActive = true;
      try {
        yield* inner.stream(input, signal);
      } finally {
        runtime.lumoraLocalChatActive = false;
      }
    },
  };
}
