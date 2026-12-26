import { localChatProvider } from "./local-chat";
import { comfyUI } from "./comfyui";
import { ProviderError, type ChatProvider, type ChatProviderId, type ImageProvider, type ProviderDiagnostic } from "./contracts";
import { mockChat, mockImage } from "./mock";
import { cloudChatProvider } from "./cloud-chat";
import { validateLoopbackUrl } from "./transport";

function mode(override: string | undefined) {
  const selected = override ?? process.env.LUMORA_AI_MODE ?? "mock";
  if (selected === "mock" || selected === "live") return selected;
  throw new ProviderError("provider_config", "Modo de integracion no valido");
}

function chatKind(): Exclude<ChatProviderId, "mock"> {
  const kind = process.env.LUMORA_CHAT_PROVIDER ?? "groq";
  if (kind === "groq" || kind === "gemini" || kind === "openrouter" || kind === "ollama" || kind === "openai-compatible") {
    return kind;
  }
  throw new ProviderError("provider_config", "Proveedor de chat no válido");
}

function requireSeparateGpuModes() {
  if (process.env.LUMORA_ALLOW_CONCURRENT_LOCAL_GPU === "1") return;
  if (mode(process.env.LUMORA_CHAT_MODE) === "live" && ["ollama", "openai-compatible"].includes(chatKind()) &&
      mode(process.env.LUMORA_IMAGE_MODE) === "live") {
    throw new ProviderError("provider_config", "Usa chat local o ComfyUI real por separado para evitar competencia de VRAM");
  }
}

export function chatProvider(): ChatProvider {
  if (mode(process.env.LUMORA_CHAT_MODE) === "mock") return mockChat;
  requireSeparateGpuModes();
  const kind = chatKind();
  if (kind === "ollama" || kind === "openai-compatible") return localChatProvider(kind);
  return cloudChatProvider(kind);
}

export function imageProvider(): ImageProvider {
  if (mode(process.env.LUMORA_IMAGE_MODE) === "mock") return mockImage;
  requireSeparateGpuModes();
  const url = validateLoopbackUrl(
    process.env.COMFYUI_URL ?? "http://127.0.0.1:8188",
    ["/"],
    "ComfyUI",
  );
  return comfyUI(url);
}

export async function imageProviderStatus() {
  let provider: ImageProvider | undefined;
  try {
    provider = imageProvider();
    await provider.check();
    return {
      status: provider.simulated ? "simulated" : "ready",
      provider: provider.id,
      label: provider.label,
      simulated: provider.simulated,
      reachable: true,
      capabilities: provider.capabilities,
      error: null,
    };
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    return {
      status: error.code === "provider_config" ? "misconfigured" : "unavailable",
      provider: provider?.id ?? "comfyui",
      label: provider?.label ?? "ComfyUI",
      simulated: provider?.simulated ?? false,
      reachable: false,
      capabilities: provider?.capabilities ?? null,
      error: error.message,
      code: error.code,
    };
  }
}

function envPresence() {
  const configured = (name: string) => Boolean(process.env[name]?.trim());
  return [
    { key: "LUMORA_AI_MODE", set: configured("LUMORA_AI_MODE"), value: process.env.LUMORA_AI_MODE ?? "mock" },
    { key: "LUMORA_CHAT_MODE", set: configured("LUMORA_CHAT_MODE"), value: modeSafe(process.env.LUMORA_CHAT_MODE) },
    { key: "LUMORA_IMAGE_MODE", set: configured("LUMORA_IMAGE_MODE"), value: modeSafe(process.env.LUMORA_IMAGE_MODE) },
    { key: "LUMORA_CHAT_PROVIDER", set: configured("LUMORA_CHAT_PROVIDER"), value: process.env.LUMORA_CHAT_PROVIDER ?? "groq" },
    { key: "GROQ_API_KEY", set: configured("GROQ_API_KEY") },
    { key: "GROQ_MODEL", set: configured("GROQ_MODEL") },
    { key: "GEMINI_API_KEY", set: configured("GEMINI_API_KEY") },
    { key: "GEMINI_MODEL", set: configured("GEMINI_MODEL") },
    { key: "OPENROUTER_API_KEY", set: configured("OPENROUTER_API_KEY") },
    { key: "OPENROUTER_MODEL", set: configured("OPENROUTER_MODEL") },
    { key: "LOCAL_CHAT_URL", set: configured("LOCAL_CHAT_URL") },
    { key: "LOCAL_CHAT_MODEL", set: configured("LOCAL_CHAT_MODEL") },
    { key: "LOCAL_CHAT_API_KEY", set: configured("LOCAL_CHAT_API_KEY") },
    { key: "COMFYUI_URL", set: configured("COMFYUI_URL") },
  ];
}

function modeSafe(override: string | undefined) {
  const v = override ?? process.env.LUMORA_AI_MODE ?? "mock";
  return v === "mock" || v === "live" ? v : "invalid";
}

export async function providerOverview(runDiagnostics: boolean) {
  let activeChat: ChatProvider | undefined;
  let chatError: ProviderDiagnostic | null = null;
  let chatModels = [] as Awaited<ReturnType<ChatProvider["listModels"]>>;
  let chatDiag: ProviderDiagnostic | null = null;

  try {
    activeChat = chatProvider();
    if (runDiagnostics) {
      chatDiag = await activeChat.diagnose();
      chatModels = chatDiag.models ?? await activeChat.listModels();
    } else {
      chatModels = activeChat.simulated
        ? await activeChat.listModels()
        : [{ id: activeChat.defaultModel, label: activeChat.defaultModel, simulated: false }];
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      chatError = {
        ok: false,
        status: error.code === "provider_config" ? "misconfigured" : "unavailable",
        latencyMs: null,
        message: error.message,
        code: error.code,
      };
    } else {
      throw error;
    }
  }

  let activeImage: ImageProvider | undefined;
  let imageError: ProviderDiagnostic | null = null;
  let imageDiag: ProviderDiagnostic | null = null;

  try {
    activeImage = imageProvider();
    if (runDiagnostics) {
      imageDiag = await activeImage.diagnose();
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      imageError = {
        ok: false,
        status: error.code === "provider_config" ? "misconfigured" : "unavailable",
        latencyMs: null,
        message: error.message,
        code: error.code,
      };
    } else {
      throw error;
    }
  }

  const chatCatalog = [
    { id: "mock", label: "Simulación local (Demo)", local: true, streaming: true, vision: false, discovery: true, envKeys: [] as string[] },
    { id: "groq", label: "Groq", local: false, streaming: true, vision: false, discovery: true, envKeys: ["GROQ_API_KEY", "GROQ_MODEL"] },
    { id: "gemini", label: "Gemini (OpenAI-compat)", local: false, streaming: true, vision: true, discovery: true, envKeys: ["GEMINI_API_KEY", "GEMINI_MODEL"] },
    { id: "openrouter", label: "OpenRouter", local: false, streaming: true, vision: true, discovery: true, envKeys: ["OPENROUTER_API_KEY", "OPENROUTER_MODEL"] },
    { id: "ollama", label: "Ollama (nativo local)", local: true, streaming: true, vision: true, discovery: true, envKeys: ["LOCAL_CHAT_URL", "LOCAL_CHAT_MODEL"] },
    { id: "openai-compatible", label: "LM Studio / OpenAI local", local: true, streaming: true, vision: false, discovery: true, envKeys: ["LOCAL_CHAT_URL", "LOCAL_CHAT_MODEL"] },
  ];

  const imageCatalog = [
    { id: "mock", label: "Simulación local (Demo)", local: true, operations: ["txt2img", "img2img", "upscale"], envKeys: [] as string[] },
    { id: "comfyui", label: "ComfyUI (local)", local: true, operations: ["txt2img", "img2img", "upscale"], envKeys: ["COMFYUI_URL"] },
  ];

  return {
    chat: {
      activeId: activeChat?.id ?? (modeSafe(process.env.LUMORA_CHAT_MODE) === "mock" ? "mock" : process.env.LUMORA_CHAT_PROVIDER ?? "groq"),
      label: activeChat?.label ?? "No configurado",
      simulated: activeChat?.simulated ?? false,
      local: activeChat?.local ?? false,
      defaultModel: activeChat?.defaultModel ?? null,
      capabilities: activeChat?.capabilities ?? null,
      models: chatModels,
      diagnostic: chatDiag ?? chatError,
      configured: !chatError,
    },
    image: {
      activeId: activeImage?.id ?? (modeSafe(process.env.LUMORA_IMAGE_MODE) === "mock" ? "mock" : "comfyui"),
      label: activeImage?.label ?? "No configurado",
      simulated: activeImage?.simulated ?? false,
      capabilities: activeImage?.capabilities ?? null,
      diagnostic: imageDiag ?? imageError,
      configured: !imageError,
    },
    catalog: { chat: chatCatalog, image: imageCatalog },
    environment: envPresence(),
  };
}
