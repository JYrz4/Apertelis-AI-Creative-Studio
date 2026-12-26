import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { ProviderError, type ImageInput, type ImagePollResult, type ImageProvider, type ProviderDiagnostic } from "./contracts";
import { fetchProvider, readBytes, readProviderJson } from "./transport";
import { buildWorkflow, SAVE_NODE } from "./workflow";

const MAX_IMAGE_BYTES = 32_000_000;
const ENGINE = "ComfyUI";

type StoredImage = { filename?: unknown; subfolder?: unknown; type?: unknown };
type QueueResponse = { queue_running?: unknown[]; queue_pending?: unknown[] };

function extractPromptId(entry: unknown): string | null {
  if (Array.isArray(entry) && typeof entry[1] === "string") return entry[1];
  return null;
}

export function comfyUI(base: URL): ImageProvider {
  async function uploadSourceImage(buffer: Buffer, filename: string, signal: AbortSignal): Promise<string> {
    const form = new FormData();
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "lumora-input.png";
    form.append("image", new Blob([new Uint8Array(buffer)], { type: "image/png" }), safeName);
    form.append("overwrite", "true");
    return fetchProvider(new URL("/upload/image", base), {
      method: "POST",
      body: form,
      signal,
    }, async response => {
      const uploaded = await readProviderJson(response) as { name?: unknown } | null;
      if (typeof uploaded?.name !== "string" || !uploaded.name.trim()) {
        throw new ProviderError("provider_response", "ComfyUI no devolvió el nombre de la imagen subida");
      }
      return uploaded.name;
    }, ENGINE);
  }

  async function submitJob(input: ImageInput, callerSignal?: AbortSignal): Promise<{ promptId: string; seed: number }> {
    const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
    const seed = input.seed ?? Math.floor(Math.random() * 999_999_999_999_999);
    let sourceImageName = input.sourceImageName;
    if ((input.operation === "img2img" || input.operation === "upscale") && input.sourceImageBuffer && !sourceImageName) {
      sourceImageName = await uploadSourceImage(input.sourceImageBuffer, `lumora-src-${Date.now()}.png`, signal);
    }
    const workflow = buildWorkflow({ ...input, sourceImageName }, seed);
    const promptId = await fetchProvider(new URL("/prompt", base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow }),
      signal,
    }, async response => {
      const queued = await readProviderJson(response) as { prompt_id?: unknown } | null;
      if (typeof queued?.prompt_id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(queued.prompt_id)) {
        throw new ProviderError("provider_response", "ComfyUI no devolvio un identificador de trabajo valido");
      }
      return queued.prompt_id;
    }, ENGINE);
    return { promptId, seed };
  }

  async function readHistoryEntry(promptId: string, signal: AbortSignal): Promise<{ done: boolean; failed?: string; image?: StoredImage }> {
    return fetchProvider(new URL("/history/" + promptId, base), { signal }, async response => {
      type Entry = {
        status?: { status_str?: string; completed?: boolean };
        outputs?: Record<string, { images?: StoredImage[] }>;
      };
      const history = await readProviderJson(response) as Record<string, Entry> | null;
      if (!history || typeof history !== "object" || Array.isArray(history)) {
        throw new ProviderError("provider_response", "Historial de ComfyUI no valido");
      }
      const job = Object.hasOwn(history, promptId) ? history[promptId] : undefined;
      if (job?.status?.status_str === "error") {
        return { done: true, failed: "ComfyUI no pudo completar la generacion" };
      }
      if (job?.status?.status_str !== "success" && !job?.status?.completed) {
        return { done: false };
      }
      const images = job.outputs?.[SAVE_NODE]?.images;
      if (!Array.isArray(images) || !images[0] || typeof images[0] !== "object") {
        throw new ProviderError("provider_response", "El trabajo de ComfyUI no produjo una imagen");
      }
      return { done: true, image: images[0] };
    }, ENGINE);
  }

  async function fetchOutputImage(image: StoredImage, signal: AbortSignal): Promise<Buffer> {
    if (typeof image.filename !== "string" || !image.filename ||
        typeof image.subfolder !== "string" || image.type !== "output") {
      throw new ProviderError("provider_response", "ComfyUI devolvio una referencia de imagen no valida");
    }
    const view = new URL("/view", base);
    view.search = new URLSearchParams({
      filename: image.filename,
      subfolder: image.subfolder,
      type: image.type,
    }).toString();
    return fetchProvider(view, { signal }, res => readBytes(res, MAX_IMAGE_BYTES), ENGINE);
  }

  async function readQueueState(promptId: string, signal: AbortSignal): Promise<"running" | "pending" | "unknown"> {
    try {
      return await fetchProvider(new URL("/queue", base), { signal }, async response => {
        const q = await readProviderJson(response) as QueueResponse | null;
        const running = Array.isArray(q?.queue_running) && q.queue_running.some(entry => extractPromptId(entry) === promptId);
        if (running) return "running";
        const pending = Array.isArray(q?.queue_pending) && q.queue_pending.some(entry => extractPromptId(entry) === promptId);
        if (pending) return "pending";
        return "unknown";
      }, ENGINE);
    } catch {
      return "unknown";
    }
  }

  async function pollJob(promptId: string, callerSignal?: AbortSignal): Promise<ImagePollResult> {
    const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000);
    const entry = await readHistoryEntry(promptId, signal);
    if (entry.done) {
      if (entry.failed) {
        return { state: "failed", progress: 0, stage: "failed", error: entry.failed };
      }
      if (!entry.image) {
        return { state: "failed", progress: 0, stage: "failed", error: "El trabajo de ComfyUI no produjo una imagen" };
      }
      const imageBuffer = await fetchOutputImage(entry.image, signal);
      return { state: "completed", progress: 100, stage: "completed", imageBuffer };
    }
    const queueState = await readQueueState(promptId, signal);
    if (queueState === "running") {
      return { state: "running", progress: 55, stage: "generating" };
    }
    return { state: "pending", progress: 20, stage: "queued" };
  }

  async function cancelJob(promptId: string, callerSignal?: AbortSignal): Promise<void> {
    const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
    try {
      await fetchProvider(new URL("/queue", base), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delete: [promptId] }),
        signal,
      }, async () => undefined, ENGINE);
    } catch {
      // Best-effort removal from pending queue
    }
    // /interrupt is global on supported ComfyUI versions. Even checking
    // queue_running first races with another producer selecting its next job.
    // Pending jobs can be removed by ID; active work may finish upstream.
    // Local cancel/refund has already committed, and no result is persisted.
  }

  return {
    id: "comfyui",
    label: "ComfyUI (local)",
    simulated: false,
    capabilities: {
      txt2img: true,
      img2img: true,
      upscale: true,
      workflows: ["baseplate", "fast", "img2img", "upscale"],
      cancellation: true,
      progress: true,
      modelDiscovery: true,
    },
    async check(callerSignal) {
      const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
      await fetchProvider(new URL("/system_stats", base), { signal },
        async response => {
          const info = await readProviderJson(response) as { system?: unknown } | null;
          if (!info?.system || typeof info.system !== "object" || Array.isArray(info.system)) {
            throw new ProviderError("provider_response", "ComfyUI devolvio un estado no valido");
          }
        }, ENGINE);
    },
    async diagnose(callerSignal): Promise<ProviderDiagnostic> {
      const start = performance.now();
      const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(5_000)]) : AbortSignal.timeout(5_000);
      try {
        const version = await fetchProvider(new URL("/system_stats", base), { signal },
          async response => {
            const info = await readProviderJson(response) as { system?: { comfyui_version?: unknown } } | null;
            if (!info?.system || typeof info.system !== "object" || Array.isArray(info.system)) {
              throw new ProviderError("provider_response", "ComfyUI devolvio un estado no valido");
            }
            return typeof info.system.comfyui_version === "string" ? info.system.comfyui_version : null;
          }, ENGINE);
        let checkpoints: string[] = [];
        try {
          checkpoints = await fetchProvider(new URL("/object_info/CheckpointLoaderSimple", base), { signal }, async response => {
            const info = await readProviderJson(response) as {
              CheckpointLoaderSimple?: { input?: { required?: { ckpt_name?: unknown[] } } };
            } | null;
            const list = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
            return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
          }, ENGINE);
        } catch {
          // Older or restricted ComfyUI setups may omit /object_info
        }
        return {
          ok: true,
          status: "ready",
          latencyMs: Math.round(performance.now() - start),
          version,
          checkpoints,
          message: checkpoints.length > 0
            ? `ComfyUI disponible${version ? ` (v${version})` : ""} con ${checkpoints.length} checkpoint${checkpoints.length === 1 ? "" : "s"}.`
            : `ComfyUI disponible${version ? ` (v${version})` : ""}. No se detectaron checkpoints en /object_info.`,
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
    submit: submitJob,
    poll: pollJob,
    cancel: cancelJob,
    async generate(input, callerSignal) {
      const total = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(160_000)]) : AbortSignal.timeout(160_000);
      const signal = () => AbortSignal.any([total, AbortSignal.timeout(10_000)]);
      const { promptId, seed } = await submitJob(input, total);

      let image: StoredImage | undefined;
      try {
        while (!image) {
          const entry = await readHistoryEntry(promptId, signal());
          if (entry.done) {
            if (entry.failed) throw new ProviderError("provider_response", entry.failed);
            image = entry.image;
          }
          if (!image) await sleep(2_000, undefined, { signal: total });
        }
      } catch (error) {
        if (total.aborted) throw new ProviderError("provider_timeout", "ComfyUI agoto el tiempo de generacion");
        throw error;
      }

      const imageBuffer = await fetchOutputImage(image, signal());
      return { imageBuffer, seed, promptId };
    },
  };
}
