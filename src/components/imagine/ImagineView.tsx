"use client";

import { useEffect, useRef, useState } from "react";
import {
  Aperture,
  ArrowUpRight,
  BookmarkPlus,
  ChevronDown,
  Dices,
  Download,
  ImageIcon,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
} from "lucide-react";
import { useAppStore, useImageStore, TOKEN_COSTS } from "@/store";
import { IMAGE_FORMATS, IMAGE_STYLES, STYLE_IDS } from "@/lib/image-options";
import { readApi, type GenerationJob, type LibraryImage } from "@/lib/visual-data";
import type { ImageParameters } from "@/lib/server/services/images";
import { StudioEmpty, StudioHeading, StudioNotice } from "@/components/layout/StudioUI";

const suggestions = [
  "Una ciudad de neón bajo la lluvia",
  "Un bosque de criaturas bioluminiscentes",
  "Arte abstracto en oro líquido",
  "Un guerrero futurista en una catedral en ruinas",
  "Una nebulosa en el espacio profundo",
  "Una ciudad de cristal bajo el mar",
];

const STAGE_LABELS: Record<string, string> = {
  queued: "En cola",
  starting: "Preparando",
  submitting: "Enviando al motor",
  generating: "Generando imagen",
  completed: "Completada",
  cancelled: "Cancelada",
  failed: "Fallida",
};

export default function ImagineView() {
  const {
    currentPrompt, currentNegativePrompt, selectedStylePreset, comfyuiStatus,
    setPrompt, setNegativePrompt, setStylePreset, setComfyUIStatus, restoreParameters,
  } = useImageStore();
  const { user, isGuest, updateUser, sessionReady, canAfford, setCurrentView } = useAppStore();

  const [ratio, setRatio] = useState(() => {
    const saved = restoreParameters;
    return IMAGE_FORMATS.find(item => item.width === saved?.width && item.height === saved.height)?.label ?? "1:1";
  });
  const [operation, setOperation] = useState<"txt2img" | "img2img" | "upscale">(
    restoreParameters?.operation ?? "txt2img",
  );
  const [workflow, setWorkflow] = useState<"baseplate" | "fast" | "img2img" | "upscale">(
    restoreParameters?.workflow ?? "baseplate",
  );
  const [sourceImageId, setSourceImageId] = useState<string>(restoreParameters?.source_image_id ?? "");
  const [denoise, setDenoise] = useState<number>(restoreParameters?.denoise ?? 0.6);
  const [steps, setSteps] = useState<string>(restoreParameters?.steps ? String(restoreParameters.steps) : "");
  const [cfg, setCfg] = useState<string>(restoreParameters?.cfg ? String(restoreParameters.cfg) : "");
  const [seedInput, setSeedInput] = useState<string>(restoreParameters?.seed !== undefined ? String(restoreParameters.seed) : "");
  const [samplerName, setSamplerName] = useState<string>(restoreParameters?.sampler_name ?? "");
  const [scheduler, setScheduler] = useState<string>(restoreParameters?.scheduler ?? "");

  const [gallerySources, setGallerySources] = useState<LibraryImage[]>([]);
  const [advanced, setAdvanced] = useState(Boolean(restoreParameters?.negative_prompt || restoreParameters?.steps || restoreParameters?.seed !== undefined));
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [jobsReady, setJobsReady] = useState(false);
  const [jobError, setJobError] = useState("");
  const [previewError, setPreviewError] = useState("");

  const refresh = useRef<(() => Promise<void>) | null>(null);
  const request = useRef(false);
  const owner = useRef(new AbortController());
  const promptField = useRef<HTMLTextAreaElement>(null);

  const cost = isGuest ? 25 : TOKEN_COSTS.IMAGE_GENERATION;
  const enough = canAfford(cost);
  const format = IMAGE_FORMATS.find(item => item.label === ratio) ?? IMAGE_FORMATS[0];
  const latest = jobs[0];
  const active = latest?.status === "pending" || latest?.status === "processing";
  const isGenerating = submitting || active;
  const completed = jobs.find(job => job.status === "completed" && job.imageUrl);
  const previous = jobs.filter(job => job.id !== completed?.id).slice(0, 4);
  const engineReady = comfyuiStatus?.reachable === true && (comfyuiStatus.status === "simulated" || comfyuiStatus.status === "ready");
  const stateText = !comfyuiStatus
    ? "Comprobando motor"
    : comfyuiStatus.simulated
      ? "Simulación offline"
      : comfyuiStatus.reachable
        ? "ComfyUI disponible"
        : "Motor no disponible";

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch("/api/comfyui", { signal: controller.signal });
        if (!response.ok) throw new Error();
        const status = await response.json();
        if (!controller.signal.aborted) setComfyUIStatus(status);
      } catch {
        if (!controller.signal.aborted) {
          setComfyUIStatus({ reachable: false, error: "No pudimos comprobar el motor de imágenes." });
        }
      }
    }
    void check();
    const timer = setInterval(check, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [sessionReady, attempt, setComfyUIStatus]);

  useEffect(() => {
    if (!sessionReady) return;
    fetch("/api/gallery")
      .then(r => r.ok ? r.json() : null)
      .then((d: { images?: LibraryImage[] } | null) => { if (d?.images) setGallerySources(d.images); })
      .catch(() => undefined);
  }, [sessionReady, completed?.id]);

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    owner.current = controller;
    let inFlight = false;
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const data = await readApi<{ jobs: GenerationJob[]; tokensRemaining: number }>(
          await fetch("/api/image-jobs", { signal: controller.signal }),
        );
        if (controller.signal.aborted || useAppStore.getState().user.id !== user.id) return;
        setJobs(data.jobs);
        updateUser({ tokens: data.tokensRemaining });
        setJobError("");
        setJobsReady(true);
      } catch {
        if (!controller.signal.aborted) setJobError("No se pudieron consultar las generaciones. Reintentando…");
      } finally { inFlight = false; }
    }
    refresh.current = load;
    void load();
    const timer = setInterval(load, 1500);
    return () => { controller.abort(); clearInterval(timer); refresh.current = null; };
  }, [sessionReady, updateUser, user.id]);

  function buildParameters(): ImageParameters {
    const parsedSteps = Number(steps);
    const parsedCfg = Number(cfg);
    const parsedSeed = seedInput.trim() === "" ? undefined : Number(seedInput);
    const effectiveWorkflow = operation === "img2img" ? "img2img" : operation === "upscale" ? "upscale" : (workflow === "fast" ? "fast" : "baseplate");
    return {
      prompt: currentPrompt.trim() || (operation === "upscale" ? "Escalado de imagen" : ""),
      negative_prompt: currentNegativePrompt.trim(),
      style_preset: selectedStylePreset,
      width: format.width,
      height: format.height,
      operation,
      workflow: effectiveWorkflow,
      ...(operation === "img2img" ? { denoise } : {}),
      ...(operation !== "txt2img" && sourceImageId ? { source_image_id: sourceImageId } : {}),
      ...(Number.isInteger(parsedSteps) && parsedSteps >= 1 && parsedSteps <= 40 ? { steps: parsedSteps } : {}),
      ...(Number.isFinite(parsedCfg) && parsedCfg >= 1 && parsedCfg <= 15 ? { cfg: parsedCfg } : {}),
      ...(parsedSeed !== undefined && Number.isSafeInteger(parsedSeed) && parsedSeed >= 0 ? { seed: parsedSeed } : {}),
      ...(samplerName ? { sampler_name: samplerName as ImageParameters["sampler_name"] } : {}),
      ...(scheduler ? { scheduler: scheduler as ImageParameters["scheduler"] } : {}),
    };
  }

  async function generate(retry?: GenerationJob) {
    const parameters: ImageParameters = retry?.parameters ?? buildParameters();
    if (!parameters.prompt || request.current || !jobsReady || active || !enough || !engineReady) return;
    if ((parameters.operation === "img2img" || parameters.operation === "upscale") && !parameters.source_image_id) {
      setError("Selecciona una imagen de origen de tu biblioteca.");
      return;
    }

    const signal = owner.current.signal;
    request.current = true;
    setSubmitting(true);
    setError("");
    setNotice("");
    setPreviewError("");
    const slot = "lumora-image-request:" + user.id;
    const payload = JSON.stringify(parameters);
    let key = crypto.randomUUID();
    try {
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload))))
        .map(byte => byte.toString(16).padStart(2, "0")).join("");
      const prev = JSON.parse(sessionStorage.getItem(slot) ?? "null") as { key: string; hash: string } | null;
      if (prev?.hash === hash) key = prev.key;
      sessionStorage.setItem(slot, JSON.stringify({ key, hash }));
      const response = await fetch("/api/image-jobs", {
        method: "POST", signal, headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: payload,
      });
      if (response.status < 500 && response.status !== 202) sessionStorage.removeItem(slot);
      const accepted = await readApi<{ id: string }>(response);
      if (signal.aborted) return;
      sessionStorage.removeItem(slot);
      const newJob: GenerationJob = {
        id: accepted.id,
        parameters,
        status: "pending",
        createdAt: Date.now(),
        provider: comfyuiStatus?.provider ?? "mock",
        simulated: comfyuiStatus?.simulated ?? true,
        progress: 0,
        stage: "queued",
        imageUrl: null,
        error: null,
        result: null,
      };
      setJobs(list => list.some(item => item.id === accepted.id) ? list : [newJob, ...list]);
      await refresh.current?.();
    } catch (issue) {
      if (!signal.aborted) setError(issue instanceof Error ? issue.message : "No se pudo solicitar la imagen.");
    } finally {
      request.current = false;
      if (!signal.aborted) setSubmitting(false);
    }
  }

  async function saveTemplate() {
    const prompt = currentPrompt.trim();
    if (!prompt) return;
    setError("");
    setNotice("");
    try {
      await readApi(await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: prompt.slice(0, 60),
          category: "imagine",
          prompt,
          negativePrompt: currentNegativePrompt.trim(),
          params: buildParameters(),
        }),
      }));
      setNotice("Plantilla guardada en Biblioteca → Plantillas.");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo guardar la plantilla.");
    }
  }

  async function cancel() {
    if (!latest) return;
    try {
      await readApi(await fetch("/api/image-jobs?id=" + encodeURIComponent(latest.id), { method: "DELETE", signal: owner.current.signal }));
      await refresh.current?.();
    } catch {
      setError("No se pudo cancelar. Comprueba el estado del trabajo.");
      await refresh.current?.();
    }
  }

  return (
    <div className="studio-page-scroll">
      <div className="studio-page">
        <StudioHeading title="Imagine" description="Define el flujo, el estilo, los parámetros y sigue la cola persistente.">
          <span className="studio-engine" data-available={engineReady && !comfyuiStatus?.simulated} role="status">
            <i aria-hidden="true" />{stateText}
          </span>
        </StudioHeading>

        <div className="studio-imagine">
          <form className="studio-panel studio-imagine-controls" onSubmit={event => { event.preventDefault(); void generate(); }}>
            <div className="studio-section-title"><Aperture size={19} aria-hidden="true" /><h2>Parámetros</h2></div>

            <div className="studio-segment" role="group" aria-label="Operación de imagen">
              <button type="button" aria-pressed={operation === "txt2img"} disabled={isGenerating} onClick={() => { setOperation("txt2img"); setWorkflow("baseplate"); }}>Texto → Imagen</button>
              <button type="button" aria-pressed={operation === "img2img"} disabled={isGenerating} onClick={() => { setOperation("img2img"); setWorkflow("img2img"); }}>Img → Img</button>
              <button type="button" aria-pressed={operation === "upscale"} disabled={isGenerating} onClick={() => { setOperation("upscale"); setWorkflow("upscale"); }}>Escalar</button>
            </div>

            {operation !== "txt2img" && (
              <label className="studio-label">Imagen de origen (de tu biblioteca)
                <select className="studio-field" value={sourceImageId} disabled={isGenerating} onChange={e => setSourceImageId(e.target.value)}>
                  <option value="">Selecciona una imagen…</option>
                  {gallerySources.map(img => (
                    <option key={img.id} value={img.id}>
                      {(img.metadata?.parameters.prompt ?? img.id).slice(0, 48)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {operation === "img2img" && (
              <label className="studio-label">
                <span className="studio-range-title">Intensidad de cambio (denoise) <output>{denoise.toFixed(2)}</output></span>
                <input type="range" className="studio-range" min="0.1" max="0.95" step="0.05" value={denoise} disabled={isGenerating}
                  onChange={e => setDenoise(Number(e.target.value))} />
              </label>
            )}

            <label className="studio-label">Prompt
              <textarea className="studio-field" ref={promptField} placeholder={operation === "upscale" ? "Descripción opcional del escalado…" : "Describe la imagen que quieres crear…"} rows={4} maxLength={4000}
                value={currentPrompt} onChange={event => setPrompt(event.target.value)} required={operation !== "upscale"} disabled={isGenerating} />
            </label>

            {operation === "txt2img" && (
              <div className="studio-prompt-pills" aria-label="Ideas para empezar">
                {suggestions.map(value => (
                  <button key={value} type="button" className="studio-pill" disabled={isGenerating}
                    onClick={() => { setPrompt(value); promptField.current?.focus(); }}>{value}</button>
                ))}
              </div>
            )}

            <div className="studio-imagine-row">
              <label className="studio-label">Estilo
                <select className="studio-field" value={selectedStylePreset} disabled={isGenerating}
                  onChange={event => setStylePreset(event.target.value as typeof selectedStylePreset)}>
                  {STYLE_IDS.map(id => <option value={id} key={id}>{IMAGE_STYLES[id].label}</option>)}
                </select>
              </label>
              {operation === "txt2img" && (
                <label className="studio-label">Perfil de workflow
                  <select className="studio-field" value={workflow} disabled={isGenerating}
                    onChange={event => setWorkflow(event.target.value as "baseplate" | "fast")}>
                    <option value="baseplate">BasePlate (2 pasos + escalado)</option>
                    <option value="fast">FastPlate (1 paso)</option>
                  </select>
                </label>
              )}
            </div>

            {operation !== "upscale" && (
              <fieldset disabled={isGenerating}><legend>Proporción</legend>
                <div className="studio-ratios">
                  {IMAGE_FORMATS.map(item => (
                    <button type="button" key={item.label} className="studio-pill" onClick={() => setRatio(item.label)}
                      aria-pressed={item.label === ratio} title={`${item.width} × ${item.height}`}>{item.label}</button>
                  ))}
                </div>
              </fieldset>
            )}

            <div>
              <button type="button" className="studio-pill studio-advanced" aria-expanded={advanced} aria-controls="studio-advanced" onClick={() => setAdvanced(!advanced)}>
                <SlidersHorizontal size={17} /> Ajustes avanzados <ChevronDown size={16} />
              </button>
              {advanced && (
                <div id="studio-advanced" className="studio-imagine-advanced">
                  <label className="studio-label">Prompt negativo
                    <textarea rows={2} className="studio-field" placeholder="Elementos que quieres evitar…" maxLength={4000}
                      value={currentNegativePrompt} onChange={event => setNegativePrompt(event.target.value)} disabled={isGenerating} />
                  </label>
                  <div className="studio-imagine-row">
                    <label className="studio-label">Pasos (1–40)
                      <input type="number" className="studio-field" min={1} max={40} placeholder="Auto" value={steps} disabled={isGenerating}
                        onChange={e => setSteps(e.target.value)} />
                    </label>
                    <label className="studio-label">CFG (1–15)
                      <input type="number" className="studio-field" min={1} max={15} step={0.5} placeholder="Auto" value={cfg} disabled={isGenerating}
                        onChange={e => setCfg(e.target.value)} />
                    </label>
                  </div>
                  <div className="studio-imagine-row">
                    <label className="studio-label">Sampler
                      <select className="studio-field" value={samplerName} disabled={isGenerating} onChange={e => setSamplerName(e.target.value)}>
                        <option value="">Por defecto del workflow</option>
                        <option value="euler">euler</option>
                        <option value="euler_ancestral">euler_ancestral</option>
                        <option value="dpmpp_2m">dpmpp_2m</option>
                        <option value="dpmpp_2m_sde">dpmpp_2m_sde</option>
                      </select>
                    </label>
                    <label className="studio-label">Scheduler
                      <select className="studio-field" value={scheduler} disabled={isGenerating} onChange={e => setScheduler(e.target.value)}>
                        <option value="">Por defecto del workflow</option>
                        <option value="normal">normal</option>
                        <option value="karras">karras</option>
                        <option value="simple">simple</option>
                      </select>
                    </label>
                  </div>
                  <label className="studio-label">Semilla (vacío = aleatoria)
                    <div className="studio-inline-form">
                      <input type="number" className="studio-field" min={0} placeholder="Aleatoria" value={seedInput} disabled={isGenerating}
                        onChange={e => setSeedInput(e.target.value)} />
                      <button type="button" className="studio-icon" aria-label="Generar semilla aleatoria" title="Semilla aleatoria" disabled={isGenerating}
                        onClick={() => setSeedInput(String(Math.floor(Math.random() * 999_999_999)))}>
                        <Dices size={16} />
                      </button>
                    </div>
                  </label>
                  <span className="studio-hint">Tamaño de entrada: {format.width} × {format.height} píxeles</span>
                </div>
              )}
            </div>

            {comfyuiStatus && !comfyuiStatus.reachable && (
              <>
                <StudioNotice>{comfyuiStatus.error || "El motor de imágenes no está disponible."}</StudioNotice>
                <button className="studio-pill" type="button" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={17} /> Comprobar de nuevo</button>
              </>
            )}
            {!enough && <StudioNotice>Necesitas {cost} créditos para generar otra imagen.</StudioNotice>}
            {error && <StudioNotice>{error}</StudioNotice>}
            {notice && <p className="studio-hint" role="status">{notice}</p>}
            {jobError && <StudioNotice>{jobError}</StudioNotice>}
            {latest?.status === "failed" && latest.error && <StudioNotice>{latest.error}</StudioNotice>}

            <div className="studio-result-actions">
              <button type="submit" className="studio-button studio-generate" style={{ flex: 1 }}
                disabled={!jobsReady || (operation !== "upscale" && !currentPrompt.trim()) || !enough || isGenerating || !engineReady}>
                {isGenerating
                  ? <><LoaderCircle size={18} className="animate-spin" /> Generando…</>
                  : <><Sparkles size={18} /> Generar imagen <span>{cost} créditos</span></>}
              </button>
              <button type="button" className="studio-icon" aria-label="Guardar como plantilla" title="Guardar en plantillas"
                disabled={!currentPrompt.trim()} onClick={() => void saveTemplate()}>
                <BookmarkPlus size={18} />
              </button>
            </div>
            <p className="studio-hint">{user.tokens === -1 ? "Saldo ilimitado" : `${user.tokens} créditos disponibles`}</p>
          </form>

          <section className="studio-panel studio-imagine-output" aria-label="Resultado de la generación" aria-busy={isGenerating}>
            <div className="studio-section-title">
              <ImageIcon size={19} aria-hidden="true" />
              <h2>Vista previa</h2>
              {completed?.result && (
                <span className="studio-badge-inline">
                  {completed.result.simulated ? "Simulación offline (prueba)" : "ComfyUI real"}
                </span>
              )}
            </div>
            <p className="sr-only" role="status">{!isGenerating && latest?.status === "completed" ? "Imagen generada." : ""}</p>
            {isGenerating ? (
              <div className="studio-image-stage">
                <StudioEmpty icon={LoaderCircle} title={STAGE_LABELS[latest?.stage ?? "queued"] ?? "Generación en curso"} description="Puedes cambiar de vista y recuperar el trabajo al volver.">
                  <div className="studio-progress-wrap">
                    <div className="studio-meter" role="progressbar" aria-valuenow={latest?.progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
                      <span style={{ width: `${Math.max(5, latest?.progress ?? 5)}%` }} />
                    </div>
                    <small className="studio-hint">{latest?.progress ?? 0}% · {latest?.provider === "comfyui" ? "ComfyUI" : "Simulación offline"}</small>
                  </div>
                  {active && (
                    <button type="button" className="studio-button alt" onClick={() => void cancel()}><Square size={16} /> Cancelar trabajo</button>
                  )}
                </StudioEmpty>
              </div>
            ) : completed?.imageUrl ? (
              <>
                <figure className="studio-image-stage studio-image-render">
                  <img key={completed.id} src={completed.imageUrl} alt={completed.parameters.prompt} onError={() => setPreviewError(completed.id)} />
                </figure>
                {previewError === completed.id && <StudioNotice>No se pudo cargar la vista previa.</StudioNotice>}
                <div className="studio-result-details">
                  <p>{completed.parameters.prompt}</p>
                  <span className="studio-hint">
                    {completed.result?.width} × {completed.result?.height} · {completed.result?.styleLabel}
                    {completed.result?.workflow && ` · ${completed.result.workflow}`}
                    {completed.result?.seed !== undefined && ` · Semilla ${completed.result?.seed ?? "desconocida"}`}
                    {completed.result?.generationTime !== undefined && ` · ${completed.result?.generationTime.toFixed(2)} s`}
                  </span>
                  {completed.parameters.negative_prompt && <span className="studio-hint">Evitar: {completed.parameters.negative_prompt}</span>}
                </div>
                <div className="studio-result-actions">
                  <a className="studio-button alt" href={completed.imageUrl} download={`lumora-${completed.id}.png`}><Download size={17} /> Descargar</a>
                  <button type="button" className="studio-button alt" onClick={() => setCurrentView("gallery")}>Ver en biblioteca <ArrowUpRight size={17} /></button>
                  <button type="button" className="studio-pill" disabled={!enough || !engineReady} onClick={() => void generate(latest?.status === "failed" ? latest : completed)}><RefreshCw size={16} /> Repetir</button>
                </div>
              </>
            ) : (
              <div className="studio-image-stage">
                <StudioEmpty icon={Aperture} title={latest?.status === "failed" ? "La generación no terminó" : "La imagen aparecerá aquí"}
                  description={latest?.status === "failed" ? "Puedes volver a intentar el último trabajo." : "Describe una escena y pulsa Generar imagen para verla en el estudio."}>
                  {latest?.status === "failed" && (
                    <button type="button" className="studio-button alt" disabled={!enough || !engineReady} onClick={() => void generate(latest)}>
                      <RefreshCw size={17} /> Reintentar
                    </button>
                  )}
                </StudioEmpty>
              </div>
            )}

            {previous.length > 0 && (
              <div className="studio-image-history">
                <h3>Generaciones anteriores</h3>
                <ul>{previous.map(job => (
                  <li key={job.id}>
                    {job.imageUrl
                      ? <img src={job.imageUrl} alt={job.parameters.prompt} loading="lazy" />
                      : <span className="studio-hint">{job.status === "failed" ? "Cancelada / Error" : "En espera"}</span>}
                  </li>
                ))}</ul>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
