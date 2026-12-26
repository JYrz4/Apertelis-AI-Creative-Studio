"use client";

import { useState, type FormEvent } from "react";
import { readApi } from "@/lib/visual-data";
import { LogIn, LogOut, Moon, Sun, UserPlus } from "lucide-react";
import { useAppStore } from "@/store";
import { CreditMeter, focusProfile, StudioDialog, StudioNotice } from "./StudioUI";

function DisplayName({ id, name }: { id: string; name: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  const value = draft ?? name;
  const disabled = state === "saving" || !value.trim() || value.trim() === name;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setState("saving");
    setError("");
    try {
      const result = await readApi<{ name: string }>(await fetch("/api/me", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUserId: id, name: value.trim() }),
      }));
      const current = useAppStore.getState();
      if (current.user.id !== id) return;
      current.updateUser({ name: result.name });
      setDraft(null);
      setState("saved");
    } catch (issue) {
      setState("idle");
      setError(issue instanceof Error ? issue.message : "No se pudo guardar el nombre.");
    }
  }

  return (
    <form className="studio-dialog-form" onSubmit={save} aria-busy={state === "saving"}>
      <label className="studio-label">Nombre visible
        <input className="studio-field" value={value} required maxLength={80} disabled={state === "saving"}
          onChange={event => { setDraft(event.target.value); setState("idle"); setError(""); }} />
      </label>
      <button className="studio-button alt" type="submit" disabled={disabled}>
        {state === "saving" ? "Guardando…" : "Guardar nombre"}
      </button>
      {state === "saved" && <p className="studio-hint" role="status">Nombre guardado.</p>}
      {error && <StudioNotice>{error}</StudioNotice>}
    </form>
  );
}

export default function ProfileModal() {
  const { isProfileModalOpen, setProfileModalOpen, user, isGuest,
    settings, updateSettings, logout, logoutAll, openAuthModal } = useAppStore();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function openAccess(mode: "login" | "register") {
    setProfileModalOpen(false);
    openAuthModal(mode);
  }

  async function closeSession(all = false) {
    setBusy(true);
    setError("");
    try {
      if (all) await logoutAll();
      else await logout();
      setProfileModalOpen(false);
    } catch {
      setError("No se pudo cerrar la sesión. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <StudioDialog open={isProfileModalOpen} onOpenChange={open => { setError(""); setProfileModalOpen(open); }}
      title="Perfil y ajustes" description="Consulta tu saldo y ajusta la apariencia del estudio."
      closeLabel="Cerrar perfil" restoreFocus={() => { if (!useAppStore.getState().isAuthModalOpen) focusProfile(); }}>
      <div className="studio-profile-identity">
        <span className="studio-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
        <div><strong>{user.name || "Tu perfil"}</strong><small className="studio-hint">{isGuest ? "Sesión de invitado" : user.email}</small></div>
      </div>
      <CreditMeter />
      {isProfileModalOpen && !isGuest && <DisplayName key={user.id} id={user.id} name={user.name} />}
      <div className="studio-profile-controls">
        <div className="studio-segment" role="group" aria-label="Tema">
          <button type="button" aria-pressed={settings.theme === "light"} onClick={() => updateSettings({ theme: "light" })}><Sun size={16} aria-hidden="true" /> Tema claro</button>
          <button type="button" aria-pressed={settings.theme === "dark"} onClick={() => updateSettings({ theme: "dark" })}><Moon size={16} aria-hidden="true" /> Tema oscuro</button>
        </div>
        <label className="studio-label">
          <span className="studio-range-title">Intensidad de la aurora <output>{Math.round(settings.backgroundIntensity * 100)} %</output></span>
          <input type="range" className="studio-range" min="0" max="100" value={Math.round(settings.backgroundIntensity * 100)}
            onChange={event => updateSettings({ backgroundIntensity: Number(event.target.value) / 100 })} />
        </label>
        <label className="studio-label">
          <span className="studio-range-title">Velocidad de la aurora <output>{Math.round(settings.backgroundSpeed * 100)} %</output></span>
          <input type="range" className="studio-range" min="10" max="100" value={Math.round(settings.backgroundSpeed * 100)}
            onChange={event => updateSettings({ backgroundSpeed: Number(event.target.value) / 100 })} />
        </label>
        <p className="studio-hint">La aurora es estática en pantallas estrechas y con movimiento reducido.</p>
      </div>
      {error && <StudioNotice>{error}</StudioNotice>}
      <div className="studio-profile-actions">
        {isGuest ? <>
          <button type="button" className="studio-button" onClick={() => openAccess("login")}><LogIn size={17} /> Iniciar sesión</button>
          <button type="button" className="studio-button alt" onClick={() => openAccess("register")}><UserPlus size={17} /> Crear cuenta</button>
        </> : <>
          <button type="button" className="studio-button danger" disabled={busy} onClick={() => void closeSession(false)}><LogOut size={17} /> {busy ? "Cerrando sesión…" : "Cerrar sesión"}</button>
          <button type="button" className="studio-button alt" disabled={busy} onClick={() => void closeSession(true)}>Cerrar todas las sesiones</button>
        </>}
      </div>
    </StudioDialog>
  );
}
