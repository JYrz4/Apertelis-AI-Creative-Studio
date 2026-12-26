import { performance } from "node:perf_hooks";
import sharp from "sharp";
import { z } from "zod";
import { IMAGE_FORMATS, IMAGE_STYLES, STYLE_IDS } from "../../image-options";
import { imageProvider } from "../ai";
import { ProviderError, type ImageProvider } from "../ai/contracts";
import type { Principal } from "../auth";
import { detectNSFWContent } from "../contentFilter";
import { HttpError } from "../errors";
import { limit } from "../rate-limit";
import { ownedImage, saveImage } from "../repositories/images";
import { withCredits } from "../tokens";
import { shareablePng } from "../png-privacy";

const input = z.object({
  prompt: z.string().trim().min(1).max(4000),
  negative_prompt: z.string().trim().max(4000).default(""),
  style_preset: z.enum(STYLE_IDS).default("default"),
  width: z.number().int().positive().max(1440).default(1024),
  height: z.number().int().positive().max(1440).default(1024),
  seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  steps: z.number().int().min(1).max(40).optional(),
  cfg: z.number().min(1).max(15).optional(),
  sampler_name: z.enum(["euler", "euler_ancestral", "dpmpp_2m", "dpmpp_2m_sde"]).optional(),
  scheduler: z.enum(["normal", "karras", "simple"]).optional(),
  operation: z.enum(["txt2img", "img2img", "upscale"]).default("txt2img"),
  workflow: z.enum(["baseplate", "fast", "img2img", "upscale"]).default("baseplate"),
  denoise: z.number().min(0.1).max(0.95).optional(),
  source_image_id: z.string().uuid().optional(),
});

export function parseImageInput(body: unknown) {
  const parsed = input.safeParse(body);
  if (!parsed.success) throw new HttpError(400, "Parametros de imagen no validos");
  const { prompt, negative_prompt, width, height, operation, source_image_id } = parsed.data;
  if (!IMAGE_FORMATS.some(size => size.width === width && size.height === height)) {
    throw new HttpError(400, "Formato de imagen no compatible");
  }
  if ((operation === "img2img" || operation === "upscale") && !source_image_id) {
    throw new HttpError(400, "Esta operación requiere una imagen de origen");
  }
  if (detectNSFWContent(prompt, negative_prompt).blocked) throw new HttpError(400, "Contenido no permitido");
  return parsed.data;
}

export type ImageParameters = ReturnType<typeof parseImageInput>;

export function resolveSourceImageBuffer(owner: number, parameters: ImageParameters): Buffer | undefined {
  if (parameters.operation === "txt2img" || !parameters.source_image_id) return undefined;
  const raw = ownedImage(owner, parameters.source_image_id);
  if (!raw) throw new HttpError(404, "Imagen de origen no encontrada");
  return Buffer.from(raw);
}

export async function createImage(principal: Principal, body: unknown) {
  const parameters = parseImageInput(body);
  const sourceImageBuffer = resolveSourceImageBuffer(principal.id, parameters);
  const provider = imageProvider();
  limit("image:" + principal.id, 4);
  limit("image-global", 12);
  await provider.check();
  return withCredits(principal, "image", provider.simulated, () => renderImage(provider, parameters, sourceImageBuffer),
    (db, { bytes, metadata }) => {
      const id = saveImage(principal.id, bytes, metadata, db);
      return { imageUrl: "/api/images/" + id, ...metadata.result };
    });
}

export async function buildImageMetadata(
  provider: ImageProvider,
  parameters: ImageParameters,
  bytes: Buffer,
  seed: number | null,
  promptId: string | null,
  elapsedSeconds: number,
) {
  const dimensions = await pngDimensions(bytes);
  return {
    bytes,
    metadata: {
      parameters,
      result: {
        stylePreset: parameters.style_preset,
        styleLabel: IMAGE_STYLES[parameters.style_preset].label,
        operation: parameters.operation,
        workflow: parameters.workflow,
        provider: provider.id,
        size: `${dimensions.width}x${dimensions.height}`,
        ...dimensions,
        seed,
        promptId,
        generationTime: elapsedSeconds,
        simulated: provider.simulated,
      },
    },
  };
}

export async function renderImage(provider: ImageProvider, parameters: ImageParameters, sourceImageBuffer?: Buffer) {
  const { prompt, negative_prompt, style_preset, width, height, seed, steps, cfg, sampler_name, scheduler, operation, workflow, denoise } = parameters;
  const start = performance.now();
  const result = await provider.generate({
    positivePrompt: prompt,
    negativePrompt: negative_prompt,
    width,
    height,
    stylePreset: style_preset,
    seed,
    steps,
    cfg,
    samplerName: sampler_name,
    scheduler,
    operation,
    workflow,
    denoise,
    sourceImageBuffer,
  });
  return buildImageMetadata(provider, parameters, result.imageBuffer, result.seed, result.promptId, (performance.now() - start) / 1000);
}

export async function pngDimensions(bytes: Buffer) {
  try {
    // Match the provider byte ceiling. Check the same PNG container that users
    // receive before committing an image or its final debit. IHDR/metadata()
    // alone does not decode IDAT and accepts corrupt pixel streams.
    if (bytes.length > 32_000_000) throw new Error("Output too large");
    const shared = shareablePng(bytes);
    // The generation contract is a still PNG. Do not silently validate only
    // the first frame if a provider unexpectedly returns APNG.
    for (let offset = 8; offset < shared.length; offset += shared.readUInt32BE(offset) + 12) {
      if (["acTL", "fcTL", "fdAT"].includes(shared.toString("ascii", offset + 4, offset + 8))) {
        throw new Error("Animated PNG is not a still image");
      }
    }
    const image = sharp(shared, { limitInputPixels: 25_000_000, sequentialRead: true, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== "png" || !metadata.width || !metadata.height ||
        metadata.width * metadata.height > 25_000_000 || (metadata.pages ?? 1) !== 1) {
      throw new Error("Invalid image dimensions or format");
    }
    // stats() must read all pixels in libvips but returns only bounded
    // per-channel statistics, rather than a potentially huge JS raw buffer.
    // Strict failOn turns decoding errors/warnings into a refundable failure.
    await image.stats();
    return { width: metadata.width, height: metadata.height };
  } catch {
    throw new ProviderError("provider_response", "Salida de imagen no valida");
  }
}
