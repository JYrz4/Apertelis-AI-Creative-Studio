import { ProviderError } from "./contracts";
import { completionProvider } from "./chat-completions";

const configurations = {
  groq: {
    label: "Groq",
    prefix: "GROQ",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    modelsEndpoint: "https://api.groq.com/openai/v1/models",
    tokenField: "max_completion_tokens" as const,
  },
  gemini: {
    label: "Gemini",
    prefix: "GEMINI",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    modelsEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    tokenField: "max_tokens" as const,
  },
  openrouter: {
    label: "OpenRouter",
    prefix: "OPENROUTER",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    modelsEndpoint: "https://openrouter.ai/api/v1/models",
    tokenField: "max_tokens" as const,
  },
};

export function cloudChatProvider(kind: keyof typeof configurations) {
  const { label, prefix, endpoint, modelsEndpoint, tokenField } = configurations[kind];
  const key = process.env[prefix + "_API_KEY"]?.trim();
  const model = process.env[prefix + "_MODEL"]?.trim();
  if (!key || !model) {
    throw new ProviderError("provider_config", label + " requiere una clave y un modelo configurados");
  }
  return completionProvider({
    id: kind,
    endpoint,
    modelsEndpoint,
    model,
    label,
    key,
    tokenField,
    local: false,
    timeoutMs: 30_000,
    capabilities: {
      streaming: true,
      modelDiscovery: true,
      vision: kind === "gemini" || kind === "openrouter",
      jsonMode: true,
      systemPrompt: true,
      temperature: true,
      maxTokens: true,
      topP: true,
    },
  });
}
