import { performance } from "node:perf_hooks";
import {
  clampChatParams,
  ProviderError,
  type ChatCapabilities,
  type ChatInput,
  type ChatMessage,
  type ChatProvider,
  type ChatProviderId,
  type ChatStreamEvent,
  type DiscoveredModel,
  type ProviderDiagnostic,
} from "./contracts";
import { fetchProvider, openProviderStream, parseSSEData, readProviderJson } from "./transport";

export function formatMessagesForOpenAI(system: string, messages: ChatMessage[]) {
  const formatted: Array<{ role: "system" | "user" | "assistant"; content: unknown }> = [
    { role: "system", content: system },
  ];
  for (const msg of messages) {
    const hasImages = msg.attachments?.some(a => a.kind === "image" && a.imageBase64);
    const textAttachments = (msg.attachments ?? []).filter(a => a.kind === "text" && a.extractedText);
    const textPrefix = textAttachments.length > 0
      ? textAttachments.map(a => `[Archivo adjunto: ${a.filename}]\n${a.extractedText}\n[Fin de ${a.filename}]`).join("\n\n") + "\n\n"
      : "";
    if (hasImages && msg.role === "user") {
      const parts: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> = [
        { type: "text", text: textPrefix + msg.content },
      ];
      for (const att of msg.attachments ?? []) {
        if (att.kind === "image" && att.imageBase64) {
          parts.push({ type: "image_url", image_url: { url: `data:${att.mimeType};base64,${att.imageBase64}` } });
        }
      }
      formatted.push({ role: "user", content: parts });
    } else {
      formatted.push({ role: msg.role, content: textPrefix + msg.content });
    }
  }
  return formatted;
}

export function allowedModelsList(defaultModel: string): string[] {
  const raw = process.env.LUMORA_ALLOWED_MODELS?.trim();
  if (!raw) return [defaultModel];
  const parsed = raw.split(",").map(s => s.trim()).filter(Boolean);
  return parsed.length > 0 ? Array.from(new Set([defaultModel, ...parsed])) : [defaultModel];
}

export function resolveModel(requested: string | undefined, defaultModel: string, allowCustom = false): string {
  const candidate = requested?.trim();
  if (!candidate) return defaultModel;
  const allowlist = allowedModelsList(defaultModel);
  if (allowlist.includes(candidate)) return candidate;
  if (allowCustom && /^[a-zA-Z0-9._:/-]{1,128}$/.test(candidate) && !candidate.endsWith(":cloud")) {
    return candidate;
  }
  return defaultModel;
}

type CompletionOptions = {
  id: ChatProviderId;
  endpoint: string | URL;
  modelsEndpoint?: string | URL;
  model: string;
  label: string;
  key?: string;
  tokenField?: "max_tokens" | "max_completion_tokens";
  local?: boolean;
  timeoutMs?: number;
  capabilities?: Partial<ChatCapabilities>;
};

export function completionProvider(opts: CompletionOptions): ChatProvider {
  const {
    id,
    endpoint,
    modelsEndpoint,
    model: defaultModel,
    label,
    key,
    tokenField = "max_tokens",
    local = false,
    timeoutMs = 30_000,
  } = opts;

  const capabilities: ChatCapabilities = {
    streaming: true,
    modelDiscovery: Boolean(modelsEndpoint),
    vision: false,
    jsonMode: true,
    systemPrompt: true,
    temperature: true,
    maxTokens: true,
    topP: true,
    ...opts.capabilities,
  };

  function headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    };
  }

  function makeSignal(caller?: AbortSignal) {
    const timer = AbortSignal.timeout(timeoutMs);
    return caller ? AbortSignal.any([caller, timer]) : timer;
  }

  function buildBody(input: ChatInput, stream: boolean) {
    const p = clampChatParams(input.params);
    const chosenModel = resolveModel(input.model, defaultModel, false);
    const body: Record<string, unknown> = {
      model: chosenModel,
      messages: formatMessagesForOpenAI(input.system, input.messages),
      temperature: p.temperature,
      [tokenField]: p.maxTokens,
      stream,
    };
    if (p.topP !== undefined) body.top_p = p.topP;
    return body;
  }

  async function listModels(signal?: AbortSignal): Promise<DiscoveredModel[]> {
    const fallback: DiscoveredModel[] = [{ id: defaultModel, label: defaultModel, simulated: false }];
    if (!modelsEndpoint) return fallback;
    try {
      const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
      return await fetchProvider(modelsEndpoint, {
        method: "GET",
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: reqSignal,
      }, async response => {
        const payload = await readProviderJson(response) as { data?: Array<{ id?: unknown; owned_by?: unknown }> } | null;
        if (!Array.isArray(payload?.data)) return fallback;
        const models = payload.data
          .filter(item => typeof item?.id === "string" && item.id.trim().length > 0)
          .map(item => ({
            id: String(item.id),
            label: String(item.id),
            simulated: false,
            ownedBy: typeof item.owned_by === "string" ? item.owned_by : undefined,
          }));
        return models.length > 0 ? models : fallback;
      }, label);
    } catch {
      return fallback;
    }
  }

  return {
    id,
    label,
    simulated: false,
    local,
    defaultModel,
    capabilities,
    listModels,
    async diagnose(signal?: AbortSignal): Promise<ProviderDiagnostic> {
      const start = performance.now();
      if (!modelsEndpoint) {
        return {
          ok: true,
          status: "ready",
          latencyMs: null,
          message: `${label} configurado con el modelo ${defaultModel}. El endpoint de descubrimiento no está habilitado.`,
          models: [{ id: defaultModel, label: defaultModel, simulated: false }],
        };
      }
      try {
        const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
        const models = await fetchProvider(modelsEndpoint, {
          method: "GET",
          headers: key ? { Authorization: `Bearer ${key}` } : {},
          signal: reqSignal,
        }, async response => {
          const payload = await readProviderJson(response) as { data?: Array<{ id?: unknown; owned_by?: unknown }> } | null;
          if (!Array.isArray(payload?.data)) {
            throw new ProviderError("provider_response", `${label} devolvió un listado de modelos no válido`);
          }
          return payload.data
            .filter(item => typeof item?.id === "string" && item.id.trim().length > 0)
            .map(item => ({
              id: String(item.id),
              label: String(item.id),
              simulated: false,
              ownedBy: typeof item.owned_by === "string" ? item.owned_by : undefined,
            }));
        }, label);
        return {
          ok: true,
          status: "ready",
          latencyMs: Math.round(performance.now() - start),
          message: `${label} responde correctamente (${models.length} modelo${models.length === 1 ? "" : "s"} detectado${models.length === 1 ? "" : "s"}).`,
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
    async complete(input, callerSignal) {
      return fetchProvider(endpoint, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(buildBody(input, false)),
        signal: makeSignal(callerSignal),
      }, async response => {
        const payload = await readProviderJson(response) as { choices?: { message?: { content?: unknown } }[] } | null;
        return requireReply(payload?.choices?.[0]?.message?.content, label);
      }, label);
    },
    async *stream(input, callerSignal): AsyncGenerator<ChatStreamEvent, void, void> {
      const signal = makeSignal(callerSignal);
      const response = await openProviderStream(endpoint, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(buildBody(input, true)),
        signal,
      }, label);

      let content = "";
      let finishReason: string | undefined;
      let receivedDone = false;
      let usage: { promptTokens?: number; completionTokens?: number } | undefined;

      try {
        for await (const data of parseSSEData(response, signal)) {
          if (data === "[DONE]") {
            receivedDone = true;
            break;
          }
          const parsed = JSON.parse(data) as {
            error?: unknown;
            choices?: Array<{ delta?: { content?: unknown }; finish_reason?: unknown }>;
            usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
          };
          if (parsed?.error != null || parsed?.choices?.[0]?.finish_reason === "error") {
            throw new ProviderError("provider_response", label + " interrumpió la respuesta");
          }
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            content += delta;
            yield { type: "delta", text: delta };
          }
          if (typeof parsed?.choices?.[0]?.finish_reason === "string") {
            finishReason = parsed.choices[0].finish_reason;
          }
          if (parsed?.usage) {
            usage = {
              promptTokens: typeof parsed.usage.prompt_tokens === "number" ? parsed.usage.prompt_tokens : undefined,
              completionTokens: typeof parsed.usage.completion_tokens === "number" ? parsed.usage.completion_tokens : undefined,
            };
          }
        }
      } catch (error) {
        if (callerSignal?.aborted) throw error;
        if (signal.aborted) throw new ProviderError("provider_timeout", label + " no respondio a tiempo");
        if (error instanceof ProviderError) throw error;
        throw new ProviderError("provider_response", "Respuesta en streaming no válida de " + label);
      }

      signal.throwIfAborted();
      if (!receivedDone && !finishReason?.trim()) {
        throw new ProviderError("provider_response", label + " interrumpió la respuesta");
      }
      if (!content.trim()) {
        throw new ProviderError("provider_response", label + " devolvió una respuesta vacía");
      }
      yield { type: "done", content, finishReason, usage };
    },
  };
}

export function requireReply(content: unknown, label: string) {
  if (typeof content !== "string" || !content.trim()) {
    throw new ProviderError("provider_response", label + " devolvió una respuesta vacía");
  }
  return content;
}
