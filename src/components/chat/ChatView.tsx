"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Folder,
  History,
  ImageIcon,
  Lightbulb,
  LoaderCircle,
  MessagesSquare,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { useAppStore, useChatStore, useImageStore, TOKEN_COSTS } from "@/store";
import type { ChatMode, ChatParams, Conversation, Message, MessageAttachment, MessageMetadata } from "@/types";
import { readApi, type ProviderOverviewResponse, type SavedPromptItem } from "@/lib/visual-data";
import { StudioEmpty, StudioNotice } from "@/components/layout/StudioUI";
import MarkdownContent from "./MarkdownContent";

const modes: Record<ChatMode, string> = {
  general: "General",
  prompt_build: "Crear prompt",
  prompt_improve: "Mejorar prompt",
  prompt_explain: "Explicar prompt",
  prompt_generate: "Generar prompt",
  troubleshoot: "Resolver problemas",
  creative: "Creativo",
};

const suggestions: { text: string; mode: ChatMode }[] = [
  { text: "Escribe un relato sobre una ciudad flotante", mode: "creative" },
  { text: "Crea un prompt para un observatorio cubierto de nieve", mode: "prompt_build" },
  { text: "Explícame cómo funciona la generación de imágenes", mode: "general" },
  { text: "Ayúdame a explorar ideas para una ilustración", mode: "creative" },
];

function persistedId(id: string) { return /^[1-9]\d*$/.test(id); }

export default function ChatView() {
  const { settings, updateSettings, user, updateUser, canAfford, sessionReady, hydrateAuth, setCurrentView } = useAppStore();
  const {
    conversations, activeConversationId, isTyping, pendingPrompt, setPendingPrompt,
    addConversation, setActiveConversation, setConversationId, updateConversationMeta,
    addMessage, setMessageId, updateMessageContent, setMessageStatus, setTyping, deleteConversation,
  } = useChatStore();
  const reuseImage = useImageStore(state => state.reuseImage);

  const active = conversations.find(c => c.id === activeConversationId);
  const activeId = active?.id;

  const [input, setInput] = useState(() => pendingPrompt ?? "");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyState, setHistoryState] = useState<"loading" | "ready" | "error">("loading");
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<"active" | "pinned" | "archived">("active");
  const [folderFilter, setFolderFilter] = useState("");
  const [folders, setFolders] = useState<string[]>([]);

  const [messagePage, setMessagePage] = useState<{ id: string; cursor: number | null; failed?: boolean } | null>(null);
  const [messageAttempt, setMessageAttempt] = useState(0);
  const [paging, setPaging] = useState(false);

  const [providerInfo, setProviderInfo] = useState<ProviderOverviewResponse["chat"] | null>(null);
  const [selectedModel, setSelectedModel] = useState("");
  const [paramsOpen, setParamsOpen] = useState(false);
  const [temperature, setTemperature] = useState(0.7);
  const [maxTokens, setMaxTokens] = useState(1500);
  const [contextMessages, setContextMessages] = useState(16);
  const [systemPrompt, setSystemPrompt] = useState("");

  const [draftAttachments, setDraftAttachments] = useState<MessageAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [chatTemplates, setChatTemplates] = useState<SavedPromptItem[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [renamingConv, setRenamingConv] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");

  const [error, setError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [contextInfo, setContextInfo] = useState<{ estimatedTokens: number; maxEstimatedTokens: number; truncated: boolean } | null>(null);

  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const keepScroll = useRef<number | null>(null);
  const stickBottom = useRef(true);

  const messageReady = (!sessionReady || historyState !== "loading") &&
    (!activeId || !persistedId(activeId) || (messagePage?.id === activeId && !messagePage.failed));

  useEffect(() => {
    if (pendingPrompt) {
      setPendingPrompt(null);
      composer.current?.focus();
    }
  }, [pendingPrompt, setPendingPrompt]);

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    fetch("/api/providers", { signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then((data: ProviderOverviewResponse | null) => {
        if (!controller.signal.aborted && data?.chat) {
          setProviderInfo(data.chat);
          if (!selectedModel && data.chat.defaultModel) setSelectedModel(data.chat.defaultModel);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [sessionReady, user.id]);

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const page = await fetchHistory({
          q: searchQuery.trim() || undefined,
          archived: filterTab === "archived" ? "1" : "0",
          pinned: filterTab === "pinned",
          folder: folderFilter || undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted || useAppStore.getState().user.id !== user.id) return;
        useChatStore.setState(previous => {
          const drafts = previous.conversations.filter(item => !persistedId(item.id));
          const list = [...drafts, ...page.conversations];
          const current = list.some(item => item.id === previous.activeConversationId)
            ? previous.activeConversationId
            : (list[0]?.id ?? null);
          return { conversations: list, activeConversationId: current };
        });
        setFolders(page.folders);
        setHistoryCursor(page.nextCursor);
        setHistoryState("ready");
      } catch {
        if (!controller.signal.aborted) setHistoryState("error");
      }
    }, searchQuery ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [historyAttempt, sessionReady, user.id, searchQuery, filterTab, folderFilter]);

  useEffect(() => {
    if (historyState === "loading" || !activeId || !persistedId(activeId)) return;
    const controller = new AbortController();
    async function load() {
      try {
        const page = await fetchMessages(activeId as string, undefined, controller.signal);
        if (controller.signal.aborted) return;
        useChatStore.setState(state => ({
          conversations: state.conversations.map(item => item.id === activeId ? { ...item, messages: page.messages } : item),
        }));
        setMessagePage({ id: activeId as string, cursor: page.nextCursor });
        const conv = useChatStore.getState().conversations.find(c => c.id === activeId);
        if (conv?.params) {
          if (typeof conv.params.temperature === "number") setTemperature(conv.params.temperature);
          if (typeof conv.params.maxTokens === "number") setMaxTokens(conv.params.maxTokens);
          if (typeof conv.params.contextMessages === "number") setContextMessages(conv.params.contextMessages);
        }
        setSystemPrompt(conv?.systemPrompt ?? "");
        if (conv?.model) setSelectedModel(conv.model);
      } catch {
        if (!controller.signal.aborted) setMessagePage({ id: activeId as string, cursor: null, failed: true });
      }
    }
    void load();
    return () => controller.abort();
  }, [activeId, historyState, messageAttempt]);

  useLayoutEffect(() => {
    if (!scroll.current) return;
    if (keepScroll.current !== null) {
      scroll.current.scrollTop = scroll.current.scrollHeight - keepScroll.current;
      keepScroll.current = null;
    } else if (stickBottom.current) {
      scroll.current.scrollTop = scroll.current.scrollHeight;
    }
  }, [active?.messages, isTyping]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  async function loadTemplates() {
    setPromptsOpen(v => !v);
    if (!promptsOpen) {
      try {
        const data = await readApi<{ prompts: SavedPromptItem[] }>(await fetch("/api/prompts?category=chat"));
        setChatTemplates(data.prompts);
      } catch {}
    }
  }

  async function loadOlder() {
    if (paging || !activeId || messagePage?.id !== activeId || messagePage.cursor === null) return;
    setPaging(true);
    try {
      const page = await fetchMessages(activeId, messagePage.cursor);
      if (useAppStore.getState().user.id !== user.id || useChatStore.getState().activeConversationId !== activeId) return;
      if (scroll.current) keepScroll.current = scroll.current.scrollHeight - scroll.current.scrollTop;
      useChatStore.setState(state => ({
        conversations: state.conversations.map(item => item.id === activeId
          ? { ...item, messages: [...page.messages, ...item.messages] } : item),
      }));
      setMessagePage({ id: activeId, cursor: page.nextCursor });
    } catch {
      setError("No se pudieron cargar los mensajes anteriores.");
    } finally {
      setPaging(false);
    }
  }

  async function loadMoreHistory() {
    if (paging || historyCursor === null) return;
    setPaging(true);
    try {
      const page = await fetchHistory({
        before: historyCursor,
        q: searchQuery.trim() || undefined,
        archived: filterTab === "archived" ? "1" : "0",
        pinned: filterTab === "pinned",
        folder: folderFilter || undefined,
      });
      if (useAppStore.getState().user.id !== user.id) return;
      useChatStore.setState(state => ({
        conversations: [...state.conversations, ...page.conversations.filter(item => !state.conversations.some(e => e.id === item.id))],
      }));
      setHistoryCursor(page.nextCursor);
    } catch {
      setError("No se pudieron cargar más conversaciones.");
    } finally {
      setPaging(false);
    }
  }

  function newConversation() {
    addConversation(settings.chatMode);
    setHistoryOpen(false);
    setError("");
    setDraftAttachments([]);
    setContextInfo(null);
    composer.current?.focus();
  }

  function currentParams(): ChatParams {
    return { temperature, maxTokens, contextMessages };
  }

  async function uploadFile(file: File) {
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/attachments", { method: "POST", body: form });
      const data = await readApi<{ attachment: MessageAttachment }>(res);
      setDraftAttachments(prev => [...prev.slice(0, 3), data.attachment]);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo adjuntar el archivo.");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function removeDraftAttachment(id: string) {
    setDraftAttachments(prev => prev.filter(a => a.id !== id));
    try {
      await fetch("/api/attachments?id=" + encodeURIComponent(id), { method: "DELETE" });
    } catch {}
  }

  async function send(text = input, mode = settings.chatMode) {
    const message = text.trim();
    if (!messageReady || !message || useChatStore.getState().isTyping) return;
    if (!sessionReady) {
      await hydrateAuth();
      if (!useAppStore.getState().sessionReady) { setError("No se pudo iniciar la sesión."); return; }
    }
    if (!canAfford(TOKEN_COSTS.CHAT_MESSAGE)) { setError("No tienes suficientes créditos."); return; }
    setError("");
    stickBottom.current = true;

    const id = activeConversationId || addConversation(mode);
    const attached = [...draftAttachments];
    const userMsgId = addMessage(id, { role: "user", content: message, status: "sending", attachments: attached });
    const assistantMsgId = addMessage(id, { role: "assistant", content: "", status: "streaming" });
    const controller = new AbortController();
    activeRequest.current = controller;
    setInput("");
    setDraftAttachments([]);
    setTyping(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          message,
          mode,
          stream: true,
          conversationId: persistedId(id) ? id : undefined,
          model: selectedModel || undefined,
          params: currentParams(),
          systemPrompt: systemPrompt.trim() || undefined,
          attachmentIds: attached.map(a => a.id),
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(errBody.error || "No se pudo enviar el mensaje.");
      }

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream") || !response.body) {
        const result = await response.json();
        if (!result.message || !result.conversationId) throw new Error("Apertelis devolvió una respuesta incompleta.");
        setMessageStatus(id, userMsgId, "sent");
        updateMessageContent(id, assistantMsgId, result.message, {
          provider: result.provider,
          model: result.model,
          simulated: result.simulated,
          promptPack: result.promptPack ?? undefined,
        });
        setMessageStatus(id, assistantMsgId, "sent");
        if (result.userMessageId) setMessageId(id, userMsgId, String(result.userMessageId));
        if (result.assistantMessageId) setMessageId(id, assistantMsgId, String(result.assistantMessageId));
        setConversationId(id, String(result.conversationId));
        updateUser({ tokens: result.tokensRemaining, maxTokens: result.maxTokens, plan: result.plan });
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let accumulated = "";
      let doneReceived = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          let eventName = "message";
          let dataLine = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          if (!dataLine) {
            boundary = buffer.indexOf("\n\n");
            continue;
          }
          const payload = JSON.parse(dataLine) as Record<string, unknown>;
          if (eventName === "delta" && typeof payload.text === "string") {
            accumulated += payload.text;
            updateMessageContent(id, assistantMsgId, accumulated);
          } else if (eventName === "error") {
            throw new Error(typeof payload.error === "string" ? payload.error : "Error durante la respuesta");
          } else if (eventName === "done") {
            doneReceived = true;
            const finalText = typeof payload.message === "string" ? payload.message : accumulated;
            const meta: MessageMetadata = {
              provider: typeof payload.provider === "string" ? payload.provider : undefined,
              model: typeof payload.model === "string" ? payload.model : undefined,
              simulated: typeof payload.simulated === "boolean" ? payload.simulated : undefined,
              promptPack: payload.promptPack ? payload.promptPack as MessageMetadata["promptPack"] : undefined,
            };
            setMessageStatus(id, userMsgId, "sent");
            updateMessageContent(id, assistantMsgId, finalText, meta);
            setMessageStatus(id, assistantMsgId, "sent");
            if (payload.userMessageId) setMessageId(id, userMsgId, String(payload.userMessageId));
            if (payload.assistantMessageId) setMessageId(id, assistantMsgId, String(payload.assistantMessageId));
            if (payload.conversationId) setConversationId(id, String(payload.conversationId));
            if (typeof payload.tokensRemaining === "number") {
              updateUser({
                tokens: payload.tokensRemaining,
                maxTokens: typeof payload.maxTokens === "number" ? payload.maxTokens : user.maxTokens,
                plan: (payload.plan as typeof user.plan) ?? user.plan,
              });
            }
            if (payload.contextInfo) {
              setContextInfo(payload.contextInfo as { estimatedTokens: number; maxEstimatedTokens: number; truncated: boolean });
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }

      if (!doneReceived && !controller.signal.aborted) {
        throw new Error("La conexión se cerró antes de completar la respuesta.");
      }
    } catch (issue) {
      if (useAppStore.getState().user.id !== user.id) return;
      if (controller.signal.aborted) {
        setMessageStatus(id, userMsgId, "error");
        setMessageStatus(id, assistantMsgId, "error");
        setError("Respuesta cancelada.");
      } else {
        setMessageStatus(id, userMsgId, "error");
        setMessageStatus(id, assistantMsgId, "error");
        setError(issue instanceof Error ? issue.message : "No se pudo enviar el mensaje.");
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (useAppStore.getState().user.id === user.id) setTyping(false);
      }
    }
  }

  async function regenerate(messageId: string, newUserContent?: string) {
    if (!activeId || !persistedId(activeId) || !persistedId(messageId) || isTyping) return;
    setError("");
    setTyping(true);
    try {
      const response = await fetch("/api/chat/regenerate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeId,
          messageId,
          newUserContent,
          model: selectedModel || undefined,
          params: currentParams(),
          systemPrompt: systemPrompt.trim() || null,
        }),
      });
      const result = await readApi<{
        message: string;
        assistantMessageId: number;
        tokensRemaining: number;
        maxTokens: number;
        plan: typeof user.plan;
        simulated: boolean;
        provider: string;
        model: string;
        promptPack?: MessageMetadata["promptPack"];
      }>(response);
      updateUser({ tokens: result.tokensRemaining, maxTokens: result.maxTokens, plan: result.plan });
      setEditingId(null);
      setMessageAttempt(v => v + 1);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo regenerar la respuesta.");
    } finally {
      setTyping(false);
    }
  }

  async function saveEditInPlace(messageId: string) {
    if (!activeId || !persistedId(activeId) || !editingDraft.trim()) return;
    setError("");
    try {
      await readApi(await fetch("/api/conversations/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: activeId, messageId, content: editingDraft.trim() }),
      }));
      updateMessageContent(activeId, messageId, editingDraft.trim());
      setEditingId(null);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo editar el mensaje.");
    }
  }

  async function patchConversation(id: string, patch: Record<string, unknown>) {
    if (!persistedId(id)) return;
    try {
      const res = await readApi<{ conversation: { title: string; mode: ChatMode; pinned: boolean; archived: boolean; folder: string } }>(
        await fetch("/api/conversations", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...patch }),
        }),
      );
      updateConversationMeta(id, res.conversation);
      if (patch.archived !== undefined || patch.pinned !== undefined || patch.folder !== undefined) {
        setHistoryAttempt(v => v + 1);
      }
    } catch {
      setError("No se pudo actualizar la conversación.");
    }
  }

  async function remove(id: string) {
    setError("");
    try {
      if (persistedId(id)) {
        const response = await fetch("/api/conversations?id=" + encodeURIComponent(id), { method: "DELETE" });
        if (!response.ok) throw new Error();
      }
      if (useAppStore.getState().user.id === user.id) deleteConversation(id);
    } catch {
      setError("No se pudo eliminar la conversación.");
    }
  }

  async function importFile(file: File) {
    setError("");
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await readApi(await fetch("/api/conversations/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(json),
      }));
      setHistoryAttempt(v => v + 1);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo importar la conversación.");
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  }

  async function copy(id: string, value: string) {
    try { await navigator.clipboard.writeText(value); setCopied(id); }
    catch { setError("No se pudo copiar el mensaje."); }
  }

  function openPromptPackInImagine(pack: NonNullable<MessageMetadata["promptPack"]>) {
    reuseImage({
      prompt: pack.positiveFinal,
      negative_prompt: pack.negativeFinal,
      steps: Math.min(40, Math.max(1, pack.params.steps || 28)),
      cfg: Math.min(15, Math.max(1, pack.params.cfg || 6.5)),
      style_preset: "default",
    });
    setCurrentView("imagine");
  }

  const contextRatio = contextInfo
    ? Math.min(100, Math.round(contextInfo.estimatedTokens / Math.max(1, contextInfo.maxEstimatedTokens) * 100))
    : 0;

  return (
    <div className="studio-chat">
      <aside className="studio-chat-history">
        <div className="studio-chat-history-top">
          <h2>Conversaciones</h2>
          <div className="studio-chat-history-actions">
            <button type="button" className="studio-icon" onClick={() => importInput.current?.click()} aria-label="Importar conversaciones" title="Importar JSON">
              <Upload size={16} />
            </button>
            <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void importFile(f); }} />
            <button type="button" className="studio-icon" onClick={newConversation} aria-label="Nueva conversación"><Plus size={19} /></button>
          </div>
          <button type="button" className="studio-pill studio-history-toggle" onClick={() => setHistoryOpen(!historyOpen)}
            aria-expanded={historyOpen} aria-controls="studio-history-list"><History size={17} /> Conversaciones <ChevronDown size={15} /></button>
        </div>

        <div className="studio-chat-filters" data-expanded={historyOpen}>
          <label className="studio-chat-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" className="studio-field" placeholder="Buscar…" aria-label="Buscar conversaciones"
              value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
          </label>
          <div className="studio-segment studio-chat-tabs" role="group" aria-label="Filtrar conversaciones">
            <button type="button" aria-pressed={filterTab === "active"} onClick={() => setFilterTab("active")}>Activas</button>
            <button type="button" aria-pressed={filterTab === "pinned"} onClick={() => setFilterTab("pinned")}>Fijadas</button>
            <button type="button" aria-pressed={filterTab === "archived"} onClick={() => setFilterTab("archived")}>Archivo</button>
          </div>
          {folders.length > 0 && (
            <label className="studio-folder-filter">
              <Folder size={13} aria-hidden="true" />
              <select className="studio-field" aria-label="Filtrar por carpeta" value={folderFilter} onChange={e => setFolderFilter(e.target.value)}>
                <option value="">Todas las carpetas</option>
                {folders.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>
          )}
        </div>

        <div className="studio-chat-list" id="studio-history-list" data-expanded={historyOpen}>
          {historyState === "loading" && <p className="studio-hint" role="status">Cargando historial…</p>}
          {historyState === "error" && (
            <>
              <StudioNotice>No se pudo cargar el historial.</StudioNotice>
              <button className="studio-pill" type="button" onClick={() => { setHistoryState("loading"); setHistoryAttempt(v => v + 1); }}>Reintentar</button>
            </>
          )}
          {historyState === "ready" && conversations.length === 0 && <p className="studio-hint">Sin conversaciones en esta vista.</p>}
          <ul>{conversations.map(item => (
            <li key={item.id} data-active={item.id === activeConversationId}>
              <button type="button" className="studio-conversation" aria-current={item.id === activeConversationId ? "true" : undefined}
                onClick={() => { setActiveConversation(item.id); updateSettings({ chatMode: item.mode }); setHistoryOpen(false); setError(""); setRenamingConv(false); }}>
                {item.pinned ? <Pin size={14} aria-hidden="true" /> : <MessagesSquare size={15} aria-hidden="true" />}
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.folder ? `${item.folder} · ` : ""}{item.lastMessage || modes[item.mode]}</small>
                </span>
              </button>
              {persistedId(item.id) && (
                <button type="button" className="studio-icon studio-delete" aria-label={item.pinned ? "Desfijar" : "Fijar"} title={item.pinned ? "Desfijar" : "Fijar"}
                  onClick={() => void patchConversation(item.id, { pinned: !item.pinned })}>
                  {item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                </button>
              )}
              <button type="button" className="studio-icon studio-delete" aria-label={`Eliminar: ${item.title}`} title="Eliminar conversación"
                disabled={isTyping} onClick={() => void remove(item.id)}><Trash2 size={15} /></button>
            </li>
          ))}</ul>
          {historyCursor !== null && <button className="studio-pill" type="button" disabled={paging} onClick={() => void loadMoreHistory()}>Más conversaciones</button>}
        </div>
      </aside>

      <section className="studio-chat-workspace" aria-label="Chat">
        <header className="studio-chat-head">
          <div className="studio-chat-title-wrap">
            {renamingConv && active && persistedId(active.id) ? (
              <form className="studio-inline-form" onSubmit={e => {
                e.preventDefault();
                if (renameDraft.trim()) void patchConversation(active.id, { title: renameDraft.trim() });
                setRenamingConv(false);
              }}>
                <input className="studio-field" value={renameDraft} maxLength={120} aria-label="Nuevo título" autoFocus
                  onChange={e => setRenameDraft(e.target.value)} />
                <button className="studio-icon" type="submit" aria-label="Guardar título"><Check size={16} /></button>
                <button className="studio-icon" type="button" aria-label="Cancelar" onClick={() => setRenamingConv(false)}><X size={16} /></button>
              </form>
            ) : (
              <h1>
                {active?.title || "Chat con Apertelis"}
                {active && persistedId(active.id) && (
                  <button type="button" className="studio-icon studio-inline-edit" aria-label="Renombrar conversación" title="Renombrar"
                    onClick={() => { setRenameDraft(active.title); setRenamingConv(true); }}>
                    <Pencil size={14} />
                  </button>
                )}
              </h1>
            )}
            <p className="studio-hint">
              {active ? modes[active.mode] : "Explora ideas, escribe o prepara un prompt."}
              {providerInfo && ` · ${providerInfo.simulated ? "Simulación offline" : providerInfo.label}`}
            </p>
          </div>
          <div className="studio-chat-head-controls">
            <label className="studio-label studio-chat-mode">
              <span className="sr-only">Modo</span>
              <select className="studio-field" value={settings.chatMode} onChange={event => {
                const next = event.target.value as ChatMode;
                updateSettings({ chatMode: next });
                if (active && persistedId(active.id)) void patchConversation(active.id, { mode: next });
              }}>
                {Object.entries(modes).map(([key, title]) => <option value={key} key={key}>{title}</option>)}
              </select>
            </label>
            <button type="button" className="studio-icon" aria-expanded={paramsOpen} aria-label="Parámetros y contexto" title="Parámetros y contexto"
              onClick={() => setParamsOpen(v => !v)}>
              <SlidersHorizontal size={17} />
            </button>
            {active && persistedId(active.id) && (
              <>
                <button type="button" className="studio-icon" aria-label={active.archived ? "Restaurar conversación" : "Archivar conversación"}
                  title={active.archived ? "Restaurar" : "Archivar"}
                  onClick={() => void patchConversation(active.id, { archived: !active.archived })}>
                  {active.archived ? <ArchiveRestore size={17} /> : <Archive size={17} />}
                </button>
                <a className="studio-icon" href={`/api/conversations/export?id=${active.id}&format=json`} aria-label="Exportar JSON" title="Exportar JSON">
                  <Download size={17} />
                </a>
                <a className="studio-icon" href={`/api/conversations/export?id=${active.id}&format=md`} aria-label="Exportar Markdown" title="Exportar Markdown">
                  <FileText size={17} />
                </a>
              </>
            )}
          </div>
        </header>

        {paramsOpen && (
          <div className="studio-chat-params">
            <div className="studio-chat-params-grid">
              <label className="studio-label">Modelo
                <select className="studio-field" value={selectedModel} onChange={e => {
                  setSelectedModel(e.target.value);
                  if (active && persistedId(active.id)) void patchConversation(active.id, { model: e.target.value || null });
                }}>
                  {(providerInfo?.models?.length ? providerInfo.models : [{ id: providerInfo?.defaultModel || "lumora-demo-sim", label: "Modelo activo" }]).map(m => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>
              <label className="studio-label">
                <span className="studio-range-title">Temperatura <output>{temperature.toFixed(1)}</output></span>
                <input type="range" className="studio-range" min="0" max="2" step="0.1" value={temperature}
                  onChange={e => setTemperature(Number(e.target.value))} />
              </label>
              <label className="studio-label">
                <span className="studio-range-title">Máx. tokens <output>{maxTokens}</output></span>
                <input type="range" className="studio-range" min="128" max="4096" step="128" value={maxTokens}
                  onChange={e => setMaxTokens(Number(e.target.value))} />
              </label>
              <label className="studio-label">
                <span className="studio-range-title">Contexto (mensajes) <output>{contextMessages}</output></span>
                <input type="range" className="studio-range" min="2" max="40" step="2" value={contextMessages}
                  onChange={e => setContextMessages(Number(e.target.value))} />
              </label>
            </div>
            <label className="studio-label">Instrucciones de sistema opcionales
              <input className="studio-field" maxLength={2000} placeholder="Ej.: Responde siempre en listas breves…"
                value={systemPrompt} onChange={e => setSystemPrompt(e.target.value)} />
            </label>
            {active && persistedId(active.id) && (
              <label className="studio-label">Carpeta
                <input className="studio-field" maxLength={48} placeholder="Ej.: Arquitectura, Prompts…"
                  defaultValue={active.folder ?? ""} onBlur={e => {
                    const next = e.target.value.trim();
                    if (next !== (active.folder ?? "")) void patchConversation(active.id, { folder: next });
                  }} />
              </label>
            )}
            {contextInfo && (
              <div className="studio-context-meter">
                <span className="studio-hint">
                  Contexto estimado: {contextInfo.estimatedTokens} / {contextInfo.maxEstimatedTokens} tokens
                  {contextInfo.truncated ? " (recortado)" : ""}
                </span>
                <div className="studio-meter"><span style={{ width: `${contextRatio}%` }} /></div>
              </div>
            )}
          </div>
        )}

        <div
          className="studio-chat-thread"
          ref={scroll}
          role="log"
          aria-label="Mensajes de la conversación"
          onScroll={e => {
            const el = e.currentTarget;
            stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
          }}
        >
          {!messageReady ? (messagePage?.id === activeId && messagePage?.failed
            ? <div className="studio-view-loading"><StudioNotice>No se pudieron cargar los mensajes.</StudioNotice><button className="studio-pill" type="button" onClick={() => { setMessagePage(null); setMessageAttempt(v => v + 1); }}>Reintentar</button></div>
            : <div className="studio-view-loading" role="status">Cargando mensajes…</div>) : active?.messages.length ? (
            <div className="studio-chat-messages">
              {messagePage?.id === activeId && messagePage?.cursor != null && (
                <button className="studio-pill" type="button" disabled={paging} onClick={() => void loadOlder()}>Mensajes anteriores</button>
              )}
              {active.messages.map(message => (
                <article className="studio-message" key={message.id} data-own={message.role === "user"}>
                  <header>
                    <span>
                      {message.role === "user" ? "Tú" : "Apertelis"}
                      {message.metadata?.simulated && <em className="studio-badge-inline">Simulación</em>}
                      {message.metadata?.editedAt && <em className="studio-badge-inline">Editado</em>}
                    </span>
                    <time dateTime={message.timestamp.toISOString()}>
                      {message.timestamp.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}
                    </time>
                  </header>

                  {message.attachments && message.attachments.length > 0 && (
                    <div className="studio-attachments-list">
                      {message.attachments.map(att => att.kind === "image" ? (
                        <img key={att.id} src={att.url} alt={att.filename} className="studio-attachment-thumb" />
                      ) : (
                        <a key={att.id} href={att.url} target="_blank" rel="noopener noreferrer" className="studio-attachment-chip">
                          <FileText size={13} /> {att.filename}
                        </a>
                      ))}
                    </div>
                  )}

                  {editingId === message.id ? (
                    <div className="studio-edit-box">
                      <textarea className="studio-field" rows={3} maxLength={4000} value={editingDraft}
                        onChange={e => setEditingDraft(e.target.value)} aria-label="Editar mensaje" />
                      <div className="studio-edit-actions">
                        <button type="button" className="studio-pill" onClick={() => void saveEditInPlace(message.id)}>Guardar</button>
                        <button type="button" className="studio-button" onClick={() => void regenerate(message.id, editingDraft)}>Guardar y regenerar</button>
                        <button type="button" className="studio-icon" aria-label="Cancelar edición" onClick={() => setEditingId(null)}><X size={16} /></button>
                      </div>
                    </div>
                  ) : message.status === "streaming" && !message.content ? (
                    <span className="studio-meta" role="status"><LoaderCircle size={15} className="animate-spin" /> Pensando…</span>
                  ) : (
                    <MarkdownContent content={message.content} />
                  )}

                  {message.metadata?.promptPack && (
                    <div className="studio-prompt-pack-card">
                      <strong>Prompt preparado para Imagine</strong>
                      <p className="studio-hint">{message.metadata.promptPack.positiveFinal}</p>
                      <button type="button" className="studio-pill" onClick={() => openPromptPackInImagine(message.metadata!.promptPack!)}>
                        <Wand2 size={14} /> Abrir en Imagine
                      </button>
                    </div>
                  )}

                  {message.status === "error" && <p className="studio-hint">Envío interrumpido</p>}

                  {editingId !== message.id && (
                    <div className="studio-message-actions">
                      <button className="studio-icon" type="button" aria-label="Copiar mensaje" title="Copiar"
                        onClick={() => void copy(message.id, message.content)}>
                        {copied === message.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      {message.role === "user" && persistedId(message.id) && !isTyping && (
                        <button className="studio-icon" type="button" aria-label="Editar mensaje" title="Editar"
                          onClick={() => { setEditingId(message.id); setEditingDraft(message.content); }}>
                          <Pencil size={14} />
                        </button>
                      )}
                      {message.role === "assistant" && persistedId(message.id) && !isTyping && (
                        <button className="studio-icon" type="button" aria-label="Regenerar respuesta" title="Regenerar"
                          onClick={() => void regenerate(message.id)}>
                          <RefreshCw size={14} />
                        </button>
                      )}
                      {message.role === "assistant" && active.mode === "prompt_build" && (
                        <button className="studio-icon" type="button" aria-label="Reutilizar respuesta" title="Reutilizar respuesta"
                          onClick={() => { setInput(message.content); composer.current?.focus(); }}>
                          <Wand2 size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : historyState === "loading" && sessionReady
            ? <div className="studio-view-loading" role="status">Cargando conversación…</div>
            : <StudioEmpty icon={MessagesSquare} title="¿Qué tienes en mente?" description="Escribe un mensaje, adjunta contexto o empieza con una de estas ideas.">
                <div className="studio-chat-suggestions">
                  {suggestions.map(item => (
                    <button type="button" className="studio-pill" key={item.text}
                      onClick={() => { updateSettings({ chatMode: item.mode }); void send(item.text, item.mode); }}>
                      <Lightbulb size={15} aria-hidden="true" /> {item.text}
                    </button>
                  ))}
                </div>
              </StudioEmpty>}
        </div>

        <div className="studio-compose">
          {error && <StudioNotice>{error}</StudioNotice>}
          {draftAttachments.length > 0 && (
            <div className="studio-draft-attachments">
              {draftAttachments.map(att => (
                <span key={att.id} className="studio-attachment-chip">
                  {att.kind === "image" ? <ImageIcon size={13} /> : <FileText size={13} />}
                  {att.filename}
                  <button type="button" aria-label={`Quitar ${att.filename}`} onClick={() => void removeDraftAttachment(att.id)}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {promptsOpen && (
            <div className="studio-template-picker">
              {chatTemplates.length === 0
                ? <p className="studio-hint">Aún no tienes plantillas de chat. Créalas en Biblioteca → Plantillas.</p>
                : chatTemplates.map(tpl => (
                  <button key={tpl.id} type="button" className="studio-pill"
                    onClick={() => { setInput(prev => prev ? `${prev}\n${tpl.prompt}` : tpl.prompt); setPromptsOpen(false); composer.current?.focus(); }}>
                    {tpl.title}
                  </button>
                ))}
            </div>
          )}
          <form onSubmit={event => { event.preventDefault(); void send(); }}>
            <input ref={fileInput} type="file" hidden
              accept=".txt,.md,.json,.csv,.ts,.tsx,.js,.jsx,.py,.sql,.css,.html,.xml,.yml,.yaml,.log,image/png,image/jpeg,image/webp"
              onChange={e => { const f = e.target.files?.[0]; if (f) void uploadFile(f); }} />
            <button type="button" className="studio-icon" disabled={uploading || isTyping || draftAttachments.length >= 4}
              aria-label="Adjuntar archivo o imagen" title="Adjuntar texto, código o imagen"
              onClick={() => fileInput.current?.click()}>
              {uploading ? <LoaderCircle size={17} className="animate-spin" /> : <Paperclip size={17} />}
            </button>
            <button type="button" className="studio-icon" aria-label="Insertar plantilla de prompt" title="Plantillas"
              aria-expanded={promptsOpen} onClick={() => void loadTemplates()}>
              <BookOpen size={17} />
            </button>
            <textarea className="studio-field" ref={composer} value={input} rows={2} maxLength={4000} placeholder="Escribe a Apertelis…"
              aria-label="Mensaje para Apertelis" onChange={event => setInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
              }} />
            {isTyping
              ? <button className="studio-button alt" type="button" onClick={() => activeRequest.current?.abort()} aria-label="Cancelar envío"><Square size={17} /></button>
              : <button className="studio-button" type="submit" disabled={!messageReady || !input.trim()} aria-label="Enviar mensaje"><ArrowUp size={21} /></button>}
          </form>
          <p className="studio-hint">
            <span>Intro para enviar · Mayús + Intro para saltar línea</span>
            <span>{user.chatSimulated ? "Simulación offline · " : `${selectedModel || providerInfo?.defaultModel || "Live"} · `}{TOKEN_COSTS.CHAT_MESSAGE} créditos</span>
          </p>
          <div className="sr-only" role="status">{copied && "Mensaje copiado."}</div>
        </div>
      </section>
    </div>
  );
}

async function fetchHistory(opts: { before?: number; q?: string; archived?: "0" | "1" | "all"; pinned?: boolean; folder?: string; signal?: AbortSignal }) {
  const qs = new URLSearchParams({ summary: "1" });
  if (opts.before) qs.set("before", String(opts.before));
  if (opts.q) qs.set("q", opts.q);
  if (opts.archived) qs.set("archived", opts.archived);
  if (opts.pinned) qs.set("pinned", "1");
  if (opts.folder) qs.set("folder", opts.folder);
  const response = await fetch("/api/conversations?" + qs.toString(), { signal: opts.signal });
  if (!response.ok) throw new Error();
  const data = await response.json() as {
    nextCursor: number | null;
    folders?: string[];
    conversations: Array<{
      id: number; title: string; mode: ChatMode; pinned?: boolean; archived?: boolean; folder?: string;
      model?: string | null; system_prompt?: string | null; params?: ChatParams | null; message_count?: number;
      updated_at: string; last_message: string | null;
    }>;
  };
  const conversations: Conversation[] = data.conversations.map(row => ({
    id: String(row.id),
    title: row.title,
    mode: Object.hasOwn(modes, row.mode) ? row.mode : "general",
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    folder: row.folder ?? "",
    model: row.model ?? null,
    systemPrompt: row.system_prompt ?? null,
    params: row.params ?? null,
    messageCount: row.message_count ?? 0,
    lastMessage: row.last_message ?? "",
    updatedAt: new Date(row.updated_at),
    messages: [],
  }));
  return { conversations, nextCursor: data.nextCursor, folders: data.folders ?? [] };
}

async function fetchMessages(id: string, before?: number, signal?: AbortSignal) {
  const response = await fetch("/api/conversations/messages?id=" + id + (before ? "&before=" + before : ""), { signal });
  if (!response.ok) throw new Error();
  const data = await response.json() as {
    nextCursor: number | null;
    messages: Array<{
      id: number;
      role: "user" | "assistant";
      content: string;
      created_at: string;
      metadata?: MessageMetadata | null;
      attachments?: MessageAttachment[];
    }>;
  };
  const messages: Message[] = data.messages.map(row => ({
    id: String(row.id),
    role: row.role,
    content: row.content,
    timestamp: new Date(row.created_at),
    status: "sent",
    metadata: row.metadata ?? null,
    attachments: row.attachments ?? [],
  }));
  return { messages, nextCursor: data.nextCursor };
}
