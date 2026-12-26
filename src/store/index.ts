import type { ImageParameters } from "@/lib/server/services/images";
import { create } from 'zustand';
import type {
  ViewType,
  User,
  Conversation,
  Message,
  AppSettings,
  StylePresetId,
  ComfyUIStatus,
} from '@/types';

// ─── Token Costs ──────────────────────────────────────────────
export const TOKEN_COSTS = {
  IMAGE_GENERATION: 50,
  CHAT_MESSAGE: 10,
} as const;

// ─── Constants ────────────────────────────────────────────────
const GUEST_USER: User = {
  id: 'guest',
  name: 'Invitado',
  email: '',
  avatar: '',
  tokens: 100,
  maxTokens: 100,
  plan: 'guest',
};

type AuthMode = 'login' | 'register';
let sessionRevision = 0;

function clearPrivateState() {
  useChatStore.setState({
    conversations: [], activeConversationId: null, isTyping: false,
    isStreaming: false, streamingMessageId: null, pendingPrompt: null,
  });
  useImageStore.setState({
    currentPrompt: '', currentNegativePrompt: '',
    comfyuiStatus: null, restoreParameters: null,
  });
}

// ─── App Store ───────────────────────────────────────────────
interface AppStore {
  currentView: ViewType;
  setCurrentView: (view: ViewType) => void;

  user: User;
  updateUser: (updates: Partial<User>) => void;

  settings: AppSettings;
  updateSettings: (updates: Partial<AppSettings>) => void;
  toggleSidebar: () => void;
  toggleTheme: () => void;

  isAuthenticated: boolean;
  isGuest: boolean;
  sessionReady: boolean;
  isAuthModalOpen: boolean;
  authMode: AuthMode;
  setAuthModalOpen: (open: boolean) => void;
  openAuthModal: (mode: AuthMode) => void;
  login: (user: User) => void;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  hydrateAuth: () => Promise<void>;

  isProfileModalOpen: boolean;
  setProfileModalOpen: (open: boolean) => void;

  canAfford: (amount: number) => boolean;
}

export const useAppStore = create<AppStore>((set, get) => ({
  currentView: 'dashboard',
  setCurrentView: (view) => set({ currentView: view }),

  user: GUEST_USER,
  updateUser: (updates) =>
    set((s) => ({
      user: { ...s.user, ...updates },
    })),

  settings: {
    theme: 'dark',
    sidebarCollapsed: false,
    chatMode: 'general',
    backgroundIntensity: 0.75,
    backgroundSpeed: 0.5,
  },

  updateSettings: (updates) =>
    set((s) => ({
      settings: { ...s.settings, ...updates },
    })),

  toggleSidebar: () =>
    set((s) => ({
      settings: {
        ...s.settings,
        sidebarCollapsed: !s.settings.sidebarCollapsed,
      },
    })),

  toggleTheme: () =>
    set((s) => ({
      settings: {
        ...s.settings,
        theme: s.settings.theme === 'dark' ? 'light' : 'dark',
      },
    })),

  isAuthenticated: false,
  isGuest: true,
  sessionReady: false,
  isAuthModalOpen: false,
  authMode: 'login',

  setAuthModalOpen: (open) => set({ isAuthModalOpen: open }),
  openAuthModal: (mode) => set({ authMode: mode, isAuthModalOpen: true }),

  login: (user) => {
    sessionRevision++;
    clearPrivateState();
    set({ isAuthenticated: true, isGuest: false, sessionReady: true, isAuthModalOpen: false, user });
  },

  logout: async () => {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) throw new Error('No se pudo cerrar la sesion');
    sessionRevision++;
    clearPrivateState();
    set({ isAuthenticated: false, isGuest: true, sessionReady: false, user: GUEST_USER, authMode: 'login' });
    await get().hydrateAuth();
  },

  logoutAll: async () => {
    const response = await fetch('/api/auth/logout-all', { method: 'POST' });
    if (!response.ok) throw new Error('No se pudieron revocar todas las sesiones');
    sessionRevision++;
    clearPrivateState();
    set({ isAuthenticated: false, isGuest: true, sessionReady: false, user: GUEST_USER, authMode: 'login' });
    await get().hydrateAuth();
  },

  hydrateAuth: async () => {
    const revision = sessionRevision;
    try {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('guest_id');
      const response = await fetch('/api/me', { cache: 'no-store' });
      if (!response.ok || revision !== sessionRevision) return;
      const { user } = await response.json() as { user: User };
      if (revision !== sessionRevision) return;
      if (get().user.id !== user.id) clearPrivateState();
      set({ user, isAuthenticated: user.id !== 'guest', isGuest: user.id === 'guest', sessionReady: true });
    } catch (error) {
      console.error('[Lumora] No se pudo recuperar la sesion', error);
    }
  },

  isProfileModalOpen: false,
  setProfileModalOpen: (open) => set({ isProfileModalOpen: open }),

  canAfford: (amount: number) => {
    const currentUser = get().user;
    if (currentUser.tokens === -1 || currentUser.maxTokens === -1) return true;
    return currentUser.tokens >= amount;
  },
}));

// ─── Chat Store ──────────────────────────────────────────────
interface ChatStore {
  conversations: Conversation[];
  activeConversationId: string | null;
  isTyping: boolean;
  isStreaming: boolean;
  streamingMessageId: string | null;
  pendingPrompt: string | null;

  setPendingPrompt: (text: string | null) => void;
  addConversation: (mode?: Conversation['mode']) => string;
  setActiveConversation: (id: string | null) => void;
  setConversationId: (localId: string, savedId: string) => void;
  updateConversationMeta: (id: string, updates: Partial<Conversation>) => void;
  addMessage: (conversationId: string, message: Omit<Message, 'id' | 'timestamp'>) => string;
  setMessageId: (conversationId: string, localId: string, savedId: string) => void;
  updateMessageContent: (conversationId: string, messageId: string, content: string, metadata?: Message['metadata']) => void;
  setMessageStatus: (conversationId: string, messageId: string, status: Message['status']) => void;
  setTyping: (typing: boolean) => void;
  setStreaming: (streaming: boolean, messageId?: string | null) => void;
  deleteConversation: (id: string) => void;
  getActiveConversation: () => Conversation | undefined;
}

export const useChatStore = create<ChatStore>((set, get) => ({
  conversations: [],
  activeConversationId: null,
  isTyping: false,
  isStreaming: false,
  streamingMessageId: null,
  pendingPrompt: null,

  setPendingPrompt: (text) => set({ pendingPrompt: text }),

  addConversation: (mode = 'general') => {
    const id = 'conv-' + crypto.randomUUID();
    const newConv: Conversation = {
      id,
      title: 'Nueva conversación',
      mode,
      pinned: false,
      archived: false,
      folder: '',
      lastMessage: '',
      updatedAt: new Date(),
      messages: [],
    };
    set((s) => ({
      conversations: [newConv, ...s.conversations],
      activeConversationId: id,
    }));
    return id;
  },

  setActiveConversation: (id) => set({ activeConversationId: id }),

  setConversationId: (localId, savedId) => set(s => ({
    conversations: s.conversations.map(c => c.id === localId ? { ...c, id: savedId } : c),
    activeConversationId: s.activeConversationId === localId ? savedId : s.activeConversationId,
  })),

  updateConversationMeta: (id, updates) => set(s => ({
    conversations: s.conversations.map(c => c.id === id ? { ...c, ...updates } : c),
  })),

  addMessage: (conversationId, message) => {
    const msgId = `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              messages: [...c.messages, { ...message, id: msgId, timestamp: new Date() }],
              lastMessage: message.content.slice(0, 80),
              updatedAt: new Date(),
              title: c.messages.length === 0 ? message.content.slice(0, 48) : c.title,
            }
          : c
      ),
    }));
    return msgId;
  },

  setMessageId: (conversationId, localId, savedId) => set(s => ({
    conversations: s.conversations.map(c => c.id === conversationId
      ? { ...c, messages: c.messages.map(m => m.id === localId ? { ...m, id: savedId } : m) }
      : c),
  })),

  updateMessageContent: (conversationId, messageId, content, metadata) =>
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === messageId ? { ...m, content, ...(metadata !== undefined ? { metadata } : {}) } : m
              ),
              lastMessage: content.slice(0, 80),
            }
          : c
      ),
    })),

  setMessageStatus: (conversationId, messageId, status) =>
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              messages: c.messages.map((m) =>
                m.id === messageId ? { ...m, status } : m
              ),
            }
          : c
      ),
    })),

  setTyping: (typing) => set({ isTyping: typing }),

  setStreaming: (streaming, messageId = null) =>
    set({
      isStreaming: streaming,
      streamingMessageId: streaming ? messageId : null,
    }),

  deleteConversation: (id) =>
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      activeConversationId:
        s.activeConversationId === id
          ? s.conversations.find((c) => c.id !== id)?.id ?? null
          : s.activeConversationId,
    })),

  getActiveConversation: () => {
    const { conversations, activeConversationId } = get();
    return conversations.find((c) => c.id === activeConversationId);
  },
}));

// ─── Image Store ─────────────────────────────────────────────
interface ImageStore {
  currentPrompt: string;
  currentNegativePrompt: string;
  selectedStylePreset: StylePresetId;
  comfyuiStatus: ComfyUIStatus | null;
  restoreParameters: Partial<ImageParameters> | null;
  reuseImage: (parameters: Partial<ImageParameters>) => void;
  clearRestore: () => void;

  setPrompt: (prompt: string) => void;
  setNegativePrompt: (prompt: string) => void;
  setStylePreset: (preset: StylePresetId) => void;
  setComfyUIStatus: (status: ComfyUIStatus) => void;
}

export const useImageStore = create<ImageStore>((set) => ({
  currentPrompt: '',
  currentNegativePrompt: '',
  selectedStylePreset: 'default' as StylePresetId,
  comfyuiStatus: null,
  restoreParameters: null,
  reuseImage: parameters => set({
    restoreParameters: parameters,
    currentPrompt: parameters.prompt ?? '',
    currentNegativePrompt: parameters.negative_prompt ?? '',
    selectedStylePreset: parameters.style_preset ?? 'default',
  }),
  clearRestore: () => set({ restoreParameters: null }),
  setPrompt: (prompt) => set({ currentPrompt: prompt }),
  setNegativePrompt: (prompt) => set({ currentNegativePrompt: prompt }),
  setStylePreset: (preset) => set({ selectedStylePreset: preset }),
  setComfyUIStatus: (status) => set({ comfyuiStatus: status }),
}));
