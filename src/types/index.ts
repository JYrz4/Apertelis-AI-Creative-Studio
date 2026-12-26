export type { StylePresetId } from "@/lib/image-options";

export type ViewType = 'dashboard' | 'chat' | 'imagine' | 'gallery' | 'providers';

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  chatSimulated?: boolean;
  imageSimulated?: boolean;
  chatProvider?: string;
  tokens: number;
  maxTokens: number;
  plan: 'guest' | 'free' | 'admin';
}

export type ChatMode = 'general' | 'prompt_build' | 'prompt_improve' | 'prompt_explain' | 'prompt_generate' | 'troubleshoot' | 'creative';

export interface ChatParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  contextMessages?: number;
}

export interface MessageAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'text' | 'image';
  url: string;
}

export interface PromptPack {
  positiveFinal: string;
  negativeFinal: string;
  params: { aspect_ratio: string; steps: number; cfg: number };
  notes: string;
}

export interface MessageMetadata {
  provider?: string;
  model?: string;
  simulated?: boolean;
  finishReason?: string;
  editedAt?: string;
  regeneratedAt?: string;
  imported?: boolean;
  promptPack?: PromptPack;
}

export interface Conversation {
  id: string;
  title: string;
  mode: ChatMode;
  pinned?: boolean;
  archived?: boolean;
  folder?: string;
  model?: string | null;
  systemPrompt?: string | null;
  params?: ChatParams | null;
  messageCount?: number;
  lastMessage: string;
  updatedAt: Date;
  messages: Message[];
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  status?: 'sending' | 'sent' | 'streaming' | 'error';
  metadata?: MessageMetadata | null;
  attachments?: MessageAttachment[];
}

export interface ComfyUIStatus {
  reachable: boolean;
  simulated?: boolean;
  provider?: string;
  label?: string;
  status?: "simulated" | "ready" | "unavailable" | "misconfigured";
  capabilities?: {
    txt2img: boolean;
    img2img: boolean;
    upscale: boolean;
    workflows: Array<"baseplate" | "fast" | "img2img" | "upscale">;
    cancellation: boolean;
    progress: boolean;
    modelDiscovery: boolean;
  } | null;
  error?: string | null;
}

export interface AppSettings {
  theme: 'dark' | 'light' | 'system';
  sidebarCollapsed: boolean;
  chatMode: ChatMode;
  backgroundIntensity: number;
  backgroundSpeed: number;
}
