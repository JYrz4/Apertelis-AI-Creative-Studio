import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";
import type { ChatProvider, ChatStreamEvent, ImageProvider } from "./contracts";

const SIMULATED_MODEL = "lumora-demo-sim";

function buildMockReply(promptMode: boolean, lastMessage: string): string {
  if (promptMode) {
    return JSON.stringify({
      positive_user: lastMessage.slice(0, 120) || "a quiet mountain landscape",
      positive_enriched: "crisp morning light, balanced composition, fine architectural detail, atmospheric depth",
      negative_extra: "blur, noise, low contrast",
      params: { aspect_ratio: "16:9", steps: 28, cfg: 6.5 },
      notes: "Respuesta generada en modo de simulación local offline.",
    });
  }
  return "Respuesta simulada de Apertelis para validar el chat local.";
}

export const mockChat: ChatProvider = {
  id: "mock",
  label: "Simulación local (Demo)",
  simulated: true,
  local: true,
  defaultModel: SIMULATED_MODEL,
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
  async listModels() {
    return [{ id: SIMULATED_MODEL, label: "Simulación local (Demo)", simulated: true }];
  },
  async diagnose() {
    return {
      ok: true,
      status: "simulated",
      latencyMs: 0,
      message: "Modo de simulación offline activo. No se realizan llamadas externas ni se consumen claves.",
      models: [{ id: SIMULATED_MODEL, label: "Simulación local (Demo)", simulated: true }],
    };
  },
  async complete({ promptMode, messages }) {
    const last = messages.at(-1)?.content ?? "";
    return buildMockReply(promptMode, last);
  },
  async *stream({ promptMode, messages }, signal): AsyncGenerator<ChatStreamEvent, void, void> {
    const last = messages.at(-1)?.content ?? "";
    const text = buildMockReply(promptMode, last);
    const words = text.split(/(\s+)/);
    let out = "";
    for (let i = 0; i < words.length; i += 2) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const chunk = words[i] + (words[i + 1] ?? "");
      out += chunk;
      yield { type: "delta", text: chunk };
      await sleep(12, undefined, signal ? { signal } : undefined);
    }
    yield {
      type: "done",
      content: out,
      finishReason: "stop",
      usage: {
        promptTokens: Math.ceil(messages.reduce((acc, m) => acc + m.content.length, 0) / 4),
        completionTokens: Math.ceil(out.length / 4),
      },
    };
  },
};

export const mockImage: ImageProvider = {
  id: "mock",
  label: "Simulación local (Demo)",
  simulated: true,
  capabilities: {
    txt2img: true,
    img2img: true,
    upscale: true,
    workflows: ["baseplate", "fast", "img2img", "upscale"],
    cancellation: true,
    progress: true,
    modelDiscovery: false,
  },
  async check() {},
  async diagnose() {
    return {
      ok: true,
      status: "simulated",
      latencyMs: 0,
      message: "Generador simulado offline activo. Produce imágenes PNG de prueba, no inferencia real.",
      checkpoints: [],
    };
  },
  async generate({ width, height, seed, operation, sourceImageBuffer }) {
    let buffer: Buffer;
    if (operation === "upscale" && sourceImageBuffer) {
      const meta = await sharp(sourceImageBuffer).metadata();
      const targetW = Math.min(2048, Math.max(256, (meta.width ?? width) * 2));
      const targetH = Math.min(2048, Math.max(256, (meta.height ?? height) * 2));
      buffer = await sharp(sourceImageBuffer).resize(targetW, targetH, { kernel: "lanczos3" }).png().toBuffer();
    } else if (operation === "img2img" && sourceImageBuffer) {
      buffer = await sharp(sourceImageBuffer)
        .resize(width, height, { fit: "cover" })
        .modulate({ saturation: 1.12, brightness: 1.04 })
        .png()
        .toBuffer();
    } else {
      buffer = await sharp({ create: { width, height, channels: 3, background: "#14253b" } }).png().toBuffer();
    }
    return {
      imageBuffer: buffer,
      seed: seed ?? 0,
      promptId: null,
    };
  },
};
