import type { ImageMetadata } from "@/lib/server/repositories/images";
import type { ImageParameters } from "@/lib/server/services/images";

export type LibraryImage = {
  id: string;
  url: string;
  createdAt: number | null;
  favorite: boolean;
  tags?: string[];
  collection?: string;
  metadata: ImageMetadata | null;
};

export type GenerationJob = {
  id: string;
  parameters: ImageParameters;
  status: "pending" | "processing" | "completed" | "failed";
  createdAt: number;
  provider?: string;
  simulated?: boolean;
  externalId?: string | null;
  progress?: number;
  stage?: string;
  imageUrl: string | null;
  error: string | null;
  result: ImageMetadata["result"] | null;
};

export type SavedPromptItem = {
  id: string;
  title: string;
  category: "chat" | "imagine" | "system";
  prompt: string;
  negativePrompt: string;
  tags: string[];
  params: Record<string, unknown> | null;
  favorite: boolean;
  useCount: number;
  createdAt: number;
  updatedAt: number;
};

export type ProviderOverviewResponse = {
  chat: {
    activeId: string;
    label: string;
    simulated: boolean;
    local: boolean;
    defaultModel: string | null;
    capabilities: Record<string, boolean> | null;
    models: Array<{ id: string; label: string; simulated?: boolean; ownedBy?: string; sizeBytes?: number }>;
    diagnostic: {
      ok: boolean;
      status: string;
      latencyMs: number | null;
      message: string;
      code?: string;
    } | null;
    configured: boolean;
  };
  image: {
    activeId: string;
    label: string;
    simulated: boolean;
    capabilities: {
      txt2img: boolean;
      img2img: boolean;
      upscale: boolean;
      workflows: string[];
      cancellation: boolean;
      progress: boolean;
      modelDiscovery: boolean;
    } | null;
    diagnostic: {
      ok: boolean;
      status: string;
      latencyMs: number | null;
      message: string;
      checkpoints?: string[];
      version?: string | null;
      code?: string;
    } | null;
    configured: boolean;
  };
  catalog: {
    chat: Array<{ id: string; label: string; local: boolean; streaming: boolean; vision: boolean; discovery: boolean; envKeys: string[] }>;
    image: Array<{ id: string; label: string; local: boolean; operations: string[]; envKeys: string[] }>;
  };
  environment: Array<{ key: string; set: boolean; value?: string }>;
};

export async function readApi<T>(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || "No se pudo completar la solicitud.");
  return body as T;
}

export function sanitizeHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("#") || (trimmed.startsWith("/") && !trimmed.startsWith("//"))) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (["http:", "https:", "mailto:"].includes(parsed.protocol)) return parsed.href;
    return "";
  } catch {
    return "";
  }
}
