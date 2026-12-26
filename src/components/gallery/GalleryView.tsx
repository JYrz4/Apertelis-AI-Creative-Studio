"use client";

import { useEffect, useRef, useState } from "react";
import {
  Aperture,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Download,
  Grid2X2,
  Heart,
  ImageIcon,
  List,
  MessagesSquare,
  Plus,
  Search,
  Tag,
  Trash2,
  Wand2,
} from "lucide-react";
import { useAppStore, useChatStore, useImageStore } from "@/store";
import { IMAGE_STYLES, STYLE_IDS } from "@/lib/image-options";
import { readApi, type LibraryImage, type SavedPromptItem } from "@/lib/visual-data";
import { StudioDialog, StudioEmpty, StudioHeading, StudioNotice } from "@/components/layout/StudioUI";

export default function GalleryView() {
  const [tab, setTab] = useState<"images" | "prompts">("images");
  const [gallery, setGallery] = useState<LibraryImage[]>([]);
  const [prompts, setPrompts] = useState<SavedPromptItem[]>([]);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [styleFilter, setStyleFilter] = useState("all");
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [broken, setBroken] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<LibraryImage | null>(null);
  const [tagDraft, setTagDraft] = useState("");

  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [pTitle, setPTitle] = useState("");
  const [pCategory, setPCategory] = useState<"chat" | "imagine" | "system">("imagine");
  const [pBody, setPBody] = useState("");
  const [pNeg, setPNeg] = useState("");
  const [pTags, setPTags] = useState("");

  const sessionReady = useAppStore(state => state.sessionReady);
  const account = useAppStore(state => state.user.id);
  const setCurrentView = useAppStore(state => state.setCurrentView);
  const reuseImage = useImageStore(state => state.reuseImage);
  const setPendingPrompt = useChatStore(state => state.setPendingPrompt);
  const lastTrigger = useRef<HTMLButtonElement>(null);

  const normalized = query.trim().toLocaleLowerCase();
  const filteredImages = gallery.filter(image => {
    if (onlyFavorites && !image.favorite) return false;
    if (styleFilter !== "all" && image.metadata?.parameters.style_preset !== styleFilter) return false;
    if (!normalized) return true;
    const hay = [
      promptOf(image),
      image.metadata?.parameters.negative_prompt ?? "",
      String(image.metadata?.result.seed ?? ""),
      ...(image.tags ?? []),
    ].join(" ").toLocaleLowerCase();
    return hay.includes(normalized);
  });

  const filteredPrompts = prompts.filter(p => {
    if (onlyFavorites && !p.favorite) return false;
    if (!normalized) return true;
    return [p.title, p.prompt, p.negativePrompt, ...p.tags].join(" ").toLocaleLowerCase().includes(normalized);
  });

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    async function load() {
      try {
        const [imgRes, prRes] = await Promise.all([
          fetch("/api/gallery", { signal: controller.signal }),
          fetch("/api/prompts", { signal: controller.signal }),
        ]);
        const imgData = await readApi<{ images: LibraryImage[] }>(imgRes);
        const prData = await readApi<{ prompts: SavedPromptItem[] }>(prRes);
        if (!controller.signal.aborted) {
          setGallery(imgData.images);
          setPrompts(prData.prompts);
        }
      } catch {
        if (!controller.signal.aborted) setError("No se pudo cargar la biblioteca.");
      } finally {
        if (!controller.signal.aborted) setReady(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [sessionReady, attempt]);

  async function toggleFavorite(image: LibraryImage) {
    if (saving || useAppStore.getState().user.id !== account) return;
    setSaving(true);
    setError("");
    try {
      const favorite = !image.favorite;
      await readApi(await fetch("/api/gallery", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: image.id, favorite }),
      }));
      setGallery(list => list.map(item => item.id === image.id ? { ...item, favorite } : item));
      setSelected(item => item?.id === image.id ? { ...item, favorite } : item);
    } catch {
      setError("No se pudo guardar el favorito.");
    } finally {
      setSaving(false);
    }
  }

  async function saveImageTags(image: LibraryImage) {
    const tags = tagDraft.split(",").map(t => t.trim()).filter(Boolean).slice(0, 12);
    setSaving(true);
    try {
      await readApi(await fetch("/api/gallery", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: image.id, tags }),
      }));
      setGallery(list => list.map(item => item.id === image.id ? { ...item, tags } : item));
      setSelected(item => item?.id === image.id ? { ...item, tags } : item);
    } catch {
      setError("No se pudieron guardar las etiquetas.");
    } finally {
      setSaving(false);
    }
  }

  async function removeImage(id: string) {
    setError("");
    try {
      await readApi(await fetch("/api/gallery?id=" + encodeURIComponent(id), { method: "DELETE" }));
      setGallery(list => list.filter(i => i.id !== id));
      if (selected?.id === id) setSelected(null);
    } catch {
      setError("No se pudo eliminar la imagen.");
    }
  }

  function exportGalleryMetadata() {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), images: gallery.map(i => ({ id: i.id, favorite: i.favorite, tags: i.tags, metadata: i.metadata })) }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "lumora-biblioteca.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function createPromptTemplate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const data = await readApi<{ prompt: SavedPromptItem }>(await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: pTitle.trim(),
          category: pCategory,
          prompt: pBody.trim(),
          negativePrompt: pNeg.trim(),
          tags: pTags.split(",").map(t => t.trim()).filter(Boolean).slice(0, 12),
        }),
      }));
      setPrompts(prev => [data.prompt, ...prev]);
      setPromptModalOpen(false);
      setPTitle("");
      setPBody("");
      setPNeg("");
      setPTags("");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo crear la plantilla.");
    }
  }

  async function togglePromptFavorite(item: SavedPromptItem) {
    try {
      const res = await readApi<{ prompt: SavedPromptItem }>(await fetch("/api/prompts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, favorite: !item.favorite }),
      }));
      setPrompts(prev => prev.map(p => p.id === item.id ? res.prompt : p));
    } catch {}
  }

  async function removePrompt(id: string) {
    try {
      await readApi(await fetch("/api/prompts?id=" + encodeURIComponent(id), { method: "DELETE" }));
      setPrompts(prev => prev.filter(p => p.id !== id));
    } catch {}
  }

  async function copy(id: string, value: string) {
    setError("");
    try { await navigator.clipboard.writeText(value); setCopied(id); }
    catch { setError("No se pudo copiar."); }
  }

  function actions(image: LibraryImage) {
    return (
      <div className="studio-gallery-actions">
        <button type="button" className="studio-icon" aria-label="Favorito" aria-pressed={image.favorite} title="Favorito" disabled={saving} onClick={() => void toggleFavorite(image)}>
          <Heart size={16} fill={image.favorite ? "currentColor" : "none"} />
        </button>
        <button type="button" className="studio-icon" aria-label="Copiar prompt" title="Copiar prompt" disabled={!image.metadata} onClick={() => void copy(image.id, promptOf(image))}>
          {copied === image.id ? <Check size={16} /> : <Copy size={16} />}
        </button>
        <a className="studio-icon" href={image.url} download={`lumora-${image.id}.png`} aria-label="Descargar imagen" title="Descargar"><Download size={16} /></a>
        <button type="button" className="studio-icon" aria-label="Eliminar imagen" title="Eliminar" onClick={() => void removeImage(image.id)}>
          <Trash2 size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className="studio-page-scroll">
      <div className="studio-page">
        <StudioHeading title="Biblioteca" description="Gestiona tus imágenes generadas, etiquetas y plantillas de prompts reutilizables.">
          {tab === "images" ? (
            <>
              <button type="button" className="studio-pill" onClick={exportGalleryMetadata} disabled={gallery.length === 0}><Download size={16} /> Exportar JSON</button>
              <button type="button" className="studio-button" onClick={() => setCurrentView("imagine")}><Aperture size={17} /> Crear imagen <ArrowUpRight size={16} /></button>
            </>
          ) : (
            <button type="button" className="studio-button" onClick={() => setPromptModalOpen(true)}><Plus size={17} /> Nueva plantilla</button>
          )}
        </StudioHeading>

        <div className="studio-segment studio-library-tabs" role="tablist" aria-label="Secciones de la biblioteca">
          <button type="button" role="tab" aria-selected={tab === "images"} onClick={() => setTab("images")}>
            <ImageIcon size={16} /> Imágenes ({gallery.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === "prompts"} onClick={() => setTab("prompts")}>
            <BookOpen size={16} /> Plantillas ({prompts.length})
          </button>
        </div>

        <div className="studio-gallery-toolbar">
          <label className="studio-gallery-search"><Search size={17} aria-hidden="true" />
            <input type="search" className="studio-field" aria-label="Buscar en biblioteca" placeholder={tab === "images" ? "Buscar por prompt, etiqueta o semilla…" : "Buscar plantillas…"} value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          {tab === "images" && (
            <select className="studio-field studio-style-filter" aria-label="Filtrar por estilo" value={styleFilter} onChange={e => setStyleFilter(e.target.value)}>
              <option value="all">Todos los estilos</option>
              {STYLE_IDS.map(id => <option key={id} value={id}>{IMAGE_STYLES[id].label}</option>)}
            </select>
          )}
          <button type="button" className="studio-pill" aria-pressed={onlyFavorites} onClick={() => setOnlyFavorites(!onlyFavorites)}><Heart size={16} /> Favoritos</button>
          {tab === "images" && (
            <div className="studio-gallery-layout" role="group" aria-label="Presentación">
              <button type="button" className="studio-icon" aria-label="Cuadrícula" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid2X2 size={18} /></button>
              <button type="button" className="studio-icon" aria-label="Lista" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={18} /></button>
            </div>
          )}
        </div>

        {error && !selected && (
          <>
            <StudioNotice>{error}</StudioNotice>
            <button type="button" className="studio-pill" onClick={() => { setError(""); setReady(false); setAttempt(v => v + 1); }}>Volver a cargar</button>
          </>
        )}

        {!ready ? <p className="studio-view-loading" role="status">Cargando biblioteca…</p> : tab === "images" ? (
          <>
            <p className="studio-gallery-count" role="status">{filteredImages.length} {filteredImages.length === 1 ? "creación" : "creaciones"}</p>
            {filteredImages.length === 0 ? (
              <section className="studio-panel studio-gallery-empty">
                <StudioEmpty icon={ImageIcon} title={normalized || onlyFavorites || styleFilter !== "all" ? "Sin coincidencias" : "Aún no tienes imágenes"}
                  description={normalized || onlyFavorites || styleFilter !== "all" ? "Ajusta los filtros para ver otros resultados." : "Las imágenes que generes en Imagine aparecerán aquí."}>
                  {normalized || onlyFavorites || styleFilter !== "all"
                    ? <button type="button" className="studio-button alt" onClick={() => { setQuery(""); setOnlyFavorites(false); setStyleFilter("all"); }}>Limpiar filtros</button>
                    : <button type="button" className="studio-button alt" onClick={() => setCurrentView("imagine")}>Abrir Imagine <ArrowUpRight size={17} /></button>}
                </StudioEmpty>
              </section>
            ) : (
              <ul className="studio-gallery-grid" data-layout={layout}>
                {filteredImages.map(image => (
                  <li className="studio-panel studio-gallery-card" key={image.id}>
                    <button type="button" className="studio-gallery-thumbnail" aria-label={`Ampliar imagen: ${promptOf(image)}`}
                      onClick={event => {
                        lastTrigger.current = event.currentTarget;
                        setError("");
                        setTagDraft((image.tags ?? []).join(", "));
                        setSelected(image);
                      }}>
                      {broken.has(image.id)
                        ? <span className="studio-hint">Imagen no disponible</span>
                        : <img src={image.url} alt={promptOf(image)} loading="lazy" onError={() => setBroken(curr => new Set([...curr, image.id]))} />}
                    </button>
                    <div className="studio-gallery-caption">
                      <div>
                        <h2>{promptOf(image)}</h2>
                        <p className="studio-hint">
                          {displayDate(image)}
                          {image.metadata?.result.simulated && " · Simulación"}
                        </p>
                        {image.tags && image.tags.length > 0 && (
                          <div className="studio-pill-list">
                            {image.tags.map(tag => <span key={tag} className="studio-tag-chip">{tag}</span>)}
                          </div>
                        )}
                      </div>
                      {actions(image)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="studio-gallery-count" role="status">{filteredPrompts.length} {filteredPrompts.length === 1 ? "plantilla" : "plantillas"}</p>
            {filteredPrompts.length === 0 ? (
              <section className="studio-panel studio-gallery-empty">
                <StudioEmpty icon={BookOpen} title="Sin plantillas todavía" description="Guarda prompts reutilizables para Chat o Imagine.">
                  <button type="button" className="studio-button alt" onClick={() => setPromptModalOpen(true)}><Plus size={16} /> Crear plantilla</button>
                </StudioEmpty>
              </section>
            ) : (
              <ul className="studio-prompts-grid">
                {filteredPrompts.map(item => (
                  <li key={item.id} className="studio-panel studio-prompt-card">
                    <header>
                      <div>
                        <span className="studio-tag-chip">{item.category}</span>
                        <h3>{item.title}</h3>
                      </div>
                      <button type="button" className="studio-icon" aria-label="Favorito" aria-pressed={item.favorite} onClick={() => void togglePromptFavorite(item)}>
                        <Heart size={15} fill={item.favorite ? "currentColor" : "none"} />
                      </button>
                    </header>
                    <p className="studio-hint">{item.prompt}</p>
                    {item.tags.length > 0 && (
                      <div className="studio-pill-list">{item.tags.map(t => <span key={t} className="studio-tag-chip">{t}</span>)}</div>
                    )}
                    <div className="studio-result-actions">
                      {item.category === "imagine" ? (
                        <button type="button" className="studio-pill" onClick={() => {
                          reuseImage({ prompt: item.prompt, negative_prompt: item.negativePrompt });
                          setCurrentView("imagine");
                        }}><Wand2 size={14} /> Usar en Imagine</button>
                      ) : (
                        <button type="button" className="studio-pill" onClick={() => {
                          setPendingPrompt(item.prompt);
                          setCurrentView("chat");
                        }}><MessagesSquare size={14} /> Usar en Chat</button>
                      )}
                      <button type="button" className="studio-icon" aria-label="Copiar plantilla" onClick={() => void copy(item.id, item.prompt)}>
                        {copied === item.id ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      <button type="button" className="studio-icon" aria-label="Eliminar plantilla" onClick={() => void removePrompt(item.id)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <StudioDialog open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}
        title="Detalles de la imagen" description="Inspecciona los parámetros, edita etiquetas o reutiliza en Imagine."
        closeLabel="Cerrar ventana" className="studio-gallery-dialog" restoreFocus={() => lastTrigger.current?.focus()}>
        {selected && <>
          <img className="studio-gallery-full" src={selected.url} alt={promptOf(selected)} />
          <div className="studio-result-details">
            <p>{promptOf(selected)}</p>
            <span className="studio-hint">
              {displayDate(selected)}
              {selected.metadata && ` · ${selected.metadata.result.styleLabel} · ${selected.metadata.result.size} px · Semilla ${selected.metadata.result.seed ?? "desconocida"}`}
              {selected.metadata?.result.simulated ? " · Simulación offline" : " · ComfyUI real"}
            </span>
          </div>
          <label className="studio-label">Etiquetas (separadas por comas)
            <div className="studio-inline-form">
              <Tag size={15} aria-hidden="true" />
              <input className="studio-field" value={tagDraft} onChange={e => setTagDraft(e.target.value)} placeholder="paisaje, noche, prueba" />
              <button type="button" className="studio-pill" disabled={saving} onClick={() => void saveImageTags(selected)}>Guardar</button>
            </div>
          </label>
          {selected.metadata && (
            <div className="studio-result-actions">
              <button type="button" className="studio-button alt" onClick={() => {
                reuseImage({ ...selected.metadata!.parameters, seed: selected.metadata!.result.seed ?? undefined, operation: "txt2img" });
                setSelected(null);
                setCurrentView("imagine");
              }}>Reutilizar parámetros</button>
              <button type="button" className="studio-pill" onClick={() => {
                reuseImage({ prompt: selected.metadata!.parameters.prompt, operation: "img2img", workflow: "img2img", source_image_id: selected.id });
                setSelected(null);
                setCurrentView("imagine");
              }}>Usar en Img2Img</button>
              <button type="button" className="studio-pill" onClick={() => {
                reuseImage({ prompt: selected.metadata!.parameters.prompt, operation: "upscale", workflow: "upscale", source_image_id: selected.id });
                setSelected(null);
                setCurrentView("imagine");
              }}>Escalar</button>
            </div>
          )}
          {actions(selected)}
          {error && <StudioNotice>{error}</StudioNotice>}
        </>}
      </StudioDialog>

      <StudioDialog open={promptModalOpen} onOpenChange={setPromptModalOpen}
        title="Nueva plantilla de prompt" description="Guarda un prompt para reutilizarlo en Chat o Imagine." closeLabel="Cerrar">
        <form className="studio-dialog-form" onSubmit={e => void createPromptTemplate(e)}>
          <label className="studio-label">Título
            <input className="studio-field" value={pTitle} onChange={e => setPTitle(e.target.value)} required maxLength={120} />
          </label>
          <label className="studio-label">Categoría
            <select className="studio-field" value={pCategory} onChange={e => setPCategory(e.target.value as "chat" | "imagine" | "system")}>
              <option value="imagine">Imagine</option>
              <option value="chat">Chat</option>
              <option value="system">Sistema</option>
            </select>
          </label>
          <label className="studio-label">Prompt
            <textarea className="studio-field" rows={4} value={pBody} onChange={e => setPBody(e.target.value)} required maxLength={4000} />
          </label>
          {pCategory === "imagine" && (
            <label className="studio-label">Prompt negativo (opcional)
              <input className="studio-field" value={pNeg} onChange={e => setPNeg(e.target.value)} maxLength={4000} />
            </label>
          )}
          <label className="studio-label">Etiquetas (opcional, separadas por comas)
            <input className="studio-field" value={pTags} onChange={e => setPTags(e.target.value)} placeholder="arquitectura, editorial" />
          </label>
          <button type="submit" className="studio-button">Guardar plantilla</button>
        </form>
      </StudioDialog>
    </div>
  );
}

function promptOf(image: LibraryImage) { return image.metadata?.parameters.prompt ?? "Imagen anterior sin prompt registrado"; }
function displayDate(image: LibraryImage) { return image.createdAt === null ? "Fecha sin registrar" : new Date(image.createdAt).toLocaleDateString("es-ES"); }
