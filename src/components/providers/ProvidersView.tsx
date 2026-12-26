"use client";

import { useEffect, useState } from "react";
import { Activity, CheckCircle2, Cpu, LoaderCircle, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { useAppStore } from "@/store";
import { readApi, type ProviderOverviewResponse } from "@/lib/visual-data";
import { StudioHeading, StudioNotice } from "@/components/layout/StudioUI";

export default function ProvidersView() {
  const sessionReady = useAppStore(state => state.sessionReady);
  const [data, setData] = useState<ProviderOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [diagnosing, setDiagnosing] = useState(false);
  const [error, setError] = useState("");

  async function load(diagnose = false) {
    if (diagnose) setDiagnosing(true);
    else setLoading(true);
    setError("");
    try {
      const result = await readApi<ProviderOverviewResponse>(
        await fetch(diagnose ? "/api/providers?diagnose=1" : "/api/providers", { cache: "no-store" }),
      );
      setData(result);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo consultar el estado de los proveedores.");
    } finally {
      setLoading(false);
      setDiagnosing(false);
    }
  }

  useEffect(() => {
    if (!sessionReady) return;
    const controller = new AbortController();
    fetch("/api/providers", { cache: "no-store", signal: controller.signal })
      .then(res => readApi<ProviderOverviewResponse>(res))
      .then(result => {
        if (!controller.signal.aborted) {
          setData(result);
          setError("");
        }
      })
      .catch(issue => {
        if (!controller.signal.aborted) {
          setError(issue instanceof Error ? issue.message : "No se pudo consultar el estado de los proveedores.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionReady]);

  return (
    <div className="studio-page-scroll">
      <div className="studio-page">
        <StudioHeading
          title="Proveedores"
          description="Arquitectura extensible, capacidades detectadas y diagnóstico del servidor. Los secretos permanecen siempre fuera del navegador."
        >
          <button type="button" className="studio-button" disabled={diagnosing || !sessionReady} onClick={() => void load(true)}>
            {diagnosing ? <LoaderCircle size={17} className="animate-spin" /> : <Activity size={17} />}
            {diagnosing ? "Diagnosticando…" : "Ejecutar diagnóstico"}
          </button>
          <button type="button" className="studio-icon" aria-label="Recargar estado" onClick={() => void load(false)}>
            <RefreshCw size={17} />
          </button>
        </StudioHeading>

        {error && <StudioNotice>{error}</StudioNotice>}

        {loading ? (
          <p className="studio-view-loading" role="status">Cargando proveedores…</p>
        ) : data && (
          <div className="studio-providers-grid">
            <section className="studio-panel studio-provider-card">
              <header className="studio-section-title">
                <Cpu size={19} aria-hidden="true" />
                <h2>Motor de Chat activo</h2>
                <span className="studio-engine" data-available={data.chat.configured && !data.chat.simulated}>
                  <i aria-hidden="true" />{data.chat.simulated ? "Simulación offline" : data.chat.configured ? "Live" : "Sin configurar"}
                </span>
              </header>
              <p className="studio-provider-name">{data.chat.label}</p>
              <p className="studio-hint">
                Proveedor: <code>{data.chat.activeId}</code>
                {data.chat.defaultModel && <> · Modelo: <code>{data.chat.defaultModel}</code></>}
              </p>
              {data.chat.diagnostic && (
                <div className={`studio-diag-box ${data.chat.diagnostic.ok ? "ok" : "err"}`} role="status">
                  {data.chat.diagnostic.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                  <div>
                    <p>{data.chat.diagnostic.message}</p>
                    {data.chat.diagnostic.latencyMs !== null && <small>{data.chat.diagnostic.latencyMs} ms</small>}
                  </div>
                </div>
              )}
              {data.chat.models.length > 0 && (
                <div className="studio-pill-list">
                  {data.chat.models.slice(0, 12).map(m => (
                    <span key={m.id} className="studio-tag-chip">{m.id}{m.simulated ? " (demo)" : ""}</span>
                  ))}
                </div>
              )}
            </section>

            <section className="studio-panel studio-provider-card">
              <header className="studio-section-title">
                <Cpu size={19} aria-hidden="true" />
                <h2>Motor de Imágenes activo</h2>
                <span className="studio-engine" data-available={data.image.configured && !data.image.simulated}>
                  <i aria-hidden="true" />{data.image.simulated ? "Simulación offline" : data.image.configured ? "Live" : "Sin configurar"}
                </span>
              </header>
              <p className="studio-provider-name">{data.image.label}</p>
              <p className="studio-hint">Proveedor: <code>{data.image.activeId}</code></p>
              {data.image.diagnostic && (
                <div className={`studio-diag-box ${data.image.diagnostic.ok ? "ok" : "err"}`} role="status">
                  {data.image.diagnostic.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                  <div>
                    <p>{data.image.diagnostic.message}</p>
                    {data.image.diagnostic.latencyMs !== null && <small>{data.image.diagnostic.latencyMs} ms</small>}
                  </div>
                </div>
              )}
              {data.image.diagnostic?.checkpoints && data.image.diagnostic.checkpoints.length > 0 && (
                <div className="studio-pill-list">
                  {data.image.diagnostic.checkpoints.slice(0, 10).map(ckpt => (
                    <span key={ckpt} className="studio-tag-chip">{ckpt}</span>
                  ))}
                </div>
              )}
              {data.image.capabilities && (
                <p className="studio-hint">
                  Workflows: {data.image.capabilities.workflows.join(", ")} · Progreso y cancelación activos
                </p>
              )}
            </section>

            <section className="studio-panel studio-provider-card studio-span-full">
              <header className="studio-section-title"><h2>Matriz de proveedores soportados</h2></header>
              <div className="studio-table-wrap">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>Proveedor</th>
                      <th>Ubicación</th>
                      <th>Streaming</th>
                      <th>Visión</th>
                      <th>Descubrimiento</th>
                      <th>Variables de servidor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.catalog.chat.map(item => (
                      <tr key={item.id}>
                        <td><strong>{item.label}</strong> <code>({item.id})</code></td>
                        <td>{item.local ? "Local / Loopback" : "Nube HTTPS"}</td>
                        <td>{item.streaming ? "Sí" : "No"}</td>
                        <td>{item.vision ? "Sí" : "No"}</td>
                        <td>{item.discovery ? "Sí" : "No"}</td>
                        <td>{item.envKeys.length ? item.envKeys.map(k => <code key={k} className="studio-env-key">{k}</code>) : "Sin claves"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="studio-panel studio-provider-card studio-span-full">
              <header className="studio-section-title">
                <ShieldCheck size={19} aria-hidden="true" />
                <h2>Variables de servidor (solo presencia)</h2>
              </header>
              <p className="studio-hint">Por seguridad, Apertelis nunca devuelve ni expone valores de claves API al cliente.</p>
              <div className="studio-env-grid">
                {data.environment.map(item => (
                  <div key={item.key} className="studio-env-item">
                    <code>{item.key}</code>
                    <span className={item.set ? "is-set" : ""}>
                      {item.value ? item.value : item.set ? "Configurada" : "Sin definir"}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
