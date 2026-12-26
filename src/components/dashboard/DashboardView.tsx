"use client";

import { Aperture, ArrowUpRight, Cpu, ImageIcon, MessagesSquare, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { readApi, type LibraryImage } from "@/lib/visual-data";
import { useAppStore, useChatStore } from "@/store";
import { CreditMeter } from "@/components/layout/StudioUI";

type HistoryPreview = { conversations: { id: number; title: string }[]; nextCursor: number | null };

export default function DashboardView() {
  const { setCurrentView, user } = useAppStore();
  const drafts = useChatStore(state => state.conversations);
  const sending = useChatStore(state => state.isTyping);
  const [preview, setPreview] = useState<HistoryPreview | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const conversations = preview?.conversations ?? drafts;
  const count = preview ? String(conversations.length) + (preview.nextCursor === null ? "" : "+") : "—";
  const [gallery, setGallery] = useState<LibraryImage[]>([]);
  const ready = useAppStore(state => state.sessionReady);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    async function load() {
      try {
        const { images } = await readApi<{ images: LibraryImage[] }>(await fetch("/api/gallery", { signal: controller.signal }));
        if (!controller.signal.aborted) setGallery(images);
      } catch {}
    }
    void load();
    return () => controller.abort();
  }, [ready]);

  useEffect(() => {
    if (!ready || sending) return;
    const controller = new AbortController();
    async function loadHistory() {
      try {
        const response = await fetch("/api/conversations?summary=1", { signal: controller.signal });
        const page = await readApi<HistoryPreview>(response);
        if (!controller.signal.aborted) { setPreview(page); setHistoryFailed(false); }
      } catch {
        if (!controller.signal.aborted) setHistoryFailed(true);
      }
    }
    void loadHistory();
    return () => controller.abort();
  }, [ready, sending]);

  const setActiveConversation = useChatStore(state => state.setActiveConversation);

  return (
    <div className="studio-page-scroll">
      <div className="studio-page studio-home">
        <section className="studio-hero">
          <img src="/lumora-horizon.webp" alt="" fetchPriority="high" />
          <div className="studio-hero-copy">
            <p className="studio-hero-greeting"><Sparkles size={16} aria-hidden="true" /> Hola, {user.name.split(" ")[0]}</p>
            <h1>Dale forma<br /> a tus ideas.</h1>
            <p className="studio-hero-description">Conversa con Apertelis, organiza tus prompts y genera imágenes desde un estudio unificado.</p>
            <div className="studio-hero-actions">
              <button type="button" className="studio-button" onClick={() => setCurrentView("imagine")}><Aperture size={17} /> Crear imagen <ArrowUpRight size={16} /></button>
              <button type="button" className="studio-button alt" onClick={() => setCurrentView("chat")}><MessagesSquare size={17} /> Abrir chat</button>
              <button type="button" className="studio-button alt" onClick={() => setCurrentView("providers")}><Cpu size={17} /> Proveedores</button>
            </div>
          </div>
        </section>

        <div className="studio-home-grid">
          <section className="studio-panel studio-activity">
            <header><h2>Conversaciones</h2><button type="button" onClick={() => setCurrentView("chat")} aria-label="Abrir conversaciones"><ArrowUpRight size={18} /></button></header>
            {historyFailed ? <p className="studio-hint" role="alert">No se pudo cargar el historial.</p>
              : conversations.length > 0 ? (
              <ul>
                {conversations.slice(0, 3).map(conversation => (
                  <li key={conversation.id}><button type="button" onClick={() => { setActiveConversation(String(conversation.id)); setCurrentView("chat"); }}>
                    <MessagesSquare size={15} aria-hidden="true" /><span>{conversation.title}</span><ArrowUpRight size={14} aria-hidden="true" />
                  </button></li>
                ))}
              </ul>
            ) : <p className="studio-hint">{preview ? "Tus conversaciones aparecerán aquí." : "Cargando historial…"}</p>}
            <p className="studio-activity-count"><strong>{count}</strong><span>en el historial</span></p>
          </section>

          <section className="studio-panel studio-activity studio-activity-images">
            <header><h2>Biblioteca</h2><button type="button" onClick={() => setCurrentView("gallery")} aria-label="Abrir biblioteca"><ArrowUpRight size={18} /></button></header>
            {gallery.length > 0
              ? <div className="studio-recent-images">{gallery.slice(0, 3).map(image => <button key={image.id} type="button" onClick={() => setCurrentView("gallery")}><img src={image.url} alt={image.metadata?.parameters.prompt ?? "Imagen guardada"} loading="lazy" /></button>)}</div>
              : <p className="studio-hint"><ImageIcon size={16} aria-hidden="true" /> Tus imágenes aparecerán aquí.</p>}
            <p className="studio-activity-count"><strong>{gallery.length}</strong><span>guardadas</span></p>
          </section>

          <section className="studio-panel studio-activity studio-home-credits">
            <header><h2>Saldo y modo</h2><button type="button" onClick={() => useAppStore.getState().setProfileModalOpen(true)} aria-label="Ver saldo en perfil"><ArrowUpRight size={18} /></button></header>
            <CreditMeter />
            <p className="studio-hint">
              Chat: {user.chatSimulated ? "Simulación offline" : user.chatProvider || "Live"} · Imágenes: {user.imageSimulated ? "Simulación offline" : "ComfyUI"}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
