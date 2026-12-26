import type { StylePresetId } from "../../image-options";

export type ProviderErrorCode = "provider_config" | "provider_unavailable" | "provider_timeout" | "provider_response";

export class ProviderError extends Error {
  constructor(public readonly code: ProviderErrorCode, message: string) { super(message); }
}

export type ChatProviderId = "mock" | "groq" | "gemini" | "openrouter" | "ollama" | "openai-compatible";
export type ImageProviderId = "mock" | "comfyui";
export type ImageOperation = "txt2img" | "img2img" | "upscale";
export type ImageWorkflowId = "baseplate" | "fast" | "img2img" | "upscale";

export type ChatParams = {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  contextMessages?: number;
};

export type ChatAttachmentInput = {
  id: string;
  filename: string;
  kind: "text" | "image";
  mimeType: string;
  extractedText?: string;
  imageBase64?: string;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachmentInput[];
};

export type ChatInput = {
  system: string;
  messages: ChatMessage[];
  promptMode: boolean;
  model?: string;
  params?: ChatParams;
};

export type ChatStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; content: string; finishReason?: string; usage?: { promptTokens?: number; completionTokens?: number } };

export type ChatCapabilities = {
  streaming: boolean;
  modelDiscovery: boolean;
  vision: boolean;
  jsonMode: boolean;
  systemPrompt: boolean;
  temperature: boolean;
  maxTokens: boolean;
  topP: boolean;
};

export type ImageCapabilities = {
  txt2img: boolean;
  img2img: boolean;
  upscale: boolean;
  workflows: ImageWorkflowId[];
  cancellation: boolean;
  progress: boolean;
  modelDiscovery: boolean;
};

export type DiscoveredModel = {
  id: string;
  label: string;
  simulated?: boolean;
  ownedBy?: string;
  sizeBytes?: number;
};

export type ProviderDiagnostic = {
  ok: boolean;
  status: "simulated" | "ready" | "unavailable" | "misconfigured";
  latencyMs: number | null;
  message: string;
  models?: DiscoveredModel[];
  checkpoints?: string[];
  version?: string | null;
  code?: ProviderErrorCode;
};

export type ImageInput = {
  positivePrompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  stylePreset: StylePresetId;
  seed?: number;
  steps?: number;
  cfg?: number;
  samplerName?: string;
  scheduler?: string;
  operation?: ImageOperation;
  workflow?: ImageWorkflowId;
  denoise?: number;
  sourceImageBuffer?: Buffer;
  sourceImageName?: string;
};

export type ImagePollResult = {
  state: "pending" | "running" | "completed" | "failed";
  progress: number;
  stage: string;
  imageBuffer?: Buffer;
  error?: string;
};

export type ChatProvider = {
  id: ChatProviderId;
  label: string;
  simulated: boolean;
  local: boolean;
  defaultModel: string;
  capabilities: ChatCapabilities;
  complete(input: ChatInput, signal?: AbortSignal): Promise<string>;
  stream(input: ChatInput, signal?: AbortSignal): AsyncGenerator<ChatStreamEvent, void, void>;
  listModels(signal?: AbortSignal): Promise<DiscoveredModel[]>;
  diagnose(signal?: AbortSignal): Promise<ProviderDiagnostic>;
};

export type ImageProvider = {
  id: ImageProviderId;
  label: string;
  simulated: boolean;
  capabilities: ImageCapabilities;
  check(signal?: AbortSignal): Promise<void>;
  diagnose(signal?: AbortSignal): Promise<ProviderDiagnostic>;
  generate(input: ImageInput, signal?: AbortSignal): Promise<{ imageBuffer: Buffer; seed: number; promptId: string | null }>;
  submit?(input: ImageInput, signal?: AbortSignal): Promise<{ promptId: string; seed: number }>;
  poll?(promptId: string, signal?: AbortSignal): Promise<ImagePollResult>;
  cancel?(promptId: string, signal?: AbortSignal): Promise<void>;
};

export function clampChatParams(params?: ChatParams) {
  const temperature = typeof params?.temperature === "number" && Number.isFinite(params.temperature)
    ? Math.min(2, Math.max(0, params.temperature))
    : 0.7;
  const maxTokens = typeof params?.maxTokens === "number" && Number.isFinite(params.maxTokens)
    ? Math.min(8192, Math.max(64, Math.round(params.maxTokens)))
    : 1500;
  const topP = typeof params?.topP === "number" && Number.isFinite(params.topP)
    ? Math.min(1, Math.max(0.05, params.topP))
    : undefined;
  const contextMessages = typeof params?.contextMessages === "number" && Number.isFinite(params.contextMessages)
    ? Math.min(40, Math.max(2, Math.round(params.contextMessages)))
    : 16;
  return { temperature, maxTokens, topP, contextMessages };
}
