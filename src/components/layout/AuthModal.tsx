"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
import { useAppStore } from "@/store";
import { focusProfile, StudioDialog, StudioNotice } from "./StudioUI";

type Mode = "login" | "register";

function CredentialsForm({ mode, changeMode, close }: { mode: Mode; changeMode: (mode: Mode) => void; close: () => void }) {
  const login = useAppStore(state => state.login);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [registered, setRegistered] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const credentials = { email: String(values.get("email")).trim(), password: String(values.get("password")) };
    const request = async (endpoint: string, input: object) => {
      const response = await fetch("/api/auth/" + endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "No se pudo completar la solicitud.");
      return data;
    };
    setBusy(true);
    setError("");
    try {
      if (mode === "register" && !registered) {
        await request("register", { ...credentials, name: String(values.get("name")).trim() });
        setRegistered(true);
      }
      const result = await request("login", credentials);
      if (!result.user) throw new Error("No se pudo recuperar tu perfil.");
      login(result.user);
      close();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "No se pudo acceder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="studio-segment" role="group" aria-label="Tipo de acceso">
        {(["login", "register"] as const).map(item => (
          <button type="button" key={item} aria-pressed={mode === item} disabled={busy}
            onClick={() => { setError(""); changeMode(item); }}>
            {item === "login" ? "Iniciar sesión" : "Crear cuenta"}
          </button>
        ))}
      </div>
      <form className="studio-dialog-form" onSubmit={submit} aria-busy={busy}>
        {mode === "register" && !registered && (
          <label className="studio-label">Nombre
            <input name="name" autoComplete="name" className="studio-field" placeholder="Tu nombre" required maxLength={80} disabled={busy} />
          </label>
        )}
        <label className="studio-label">Correo electrónico
          <input name="email" type="email" autoComplete="email" className="studio-field" placeholder="tu@email.com" required disabled={busy} />
        </label>
        <label className="studio-label">Contraseña
          <input name="password" type="password" autoComplete={mode === "register" ? "new-password" : "current-password"}
            className="studio-field" required minLength={mode === "register" ? 10 : undefined} disabled={busy}
            aria-describedby={mode === "register" ? "studio-password-hint" : undefined} />
          {mode === "register" && <span id="studio-password-hint" className="studio-hint">Usa al menos 10 caracteres.</span>}
        </label>
        {error && <StudioNotice>{error}</StudioNotice>}
        <button type="submit" className="studio-button" disabled={busy}>
          {busy ? <><LoaderCircle size={17} className="animate-spin" /> Procesando…</> : <>{mode === "login" || registered ? "Entrar al estudio" : "Crear mi cuenta"} <ArrowUpRight size={17} /></>}
        </button>
      </form>
    </>
  );
}

export default function AuthModal() {
  const { isAuthModalOpen, setAuthModalOpen, authMode } = useAppStore();
  const [selection, setSelection] = useState<{ requested: Mode; mode: Mode } | null>(null);
  const mode = selection?.requested === authMode ? selection.mode : authMode;
  function changeOpen(open: boolean) {
    if (!open) setSelection(null);
    setAuthModalOpen(open);
  }
  return (
    <StudioDialog open={isAuthModalOpen} onOpenChange={changeOpen} closeLabel="Cerrar acceso" restoreFocus={focusProfile}
      title={mode === "register" ? "Crear cuenta" : "Iniciar sesión"}
      description="Accede a tu historial y conserva tus créditos.">
      {isAuthModalOpen && <CredentialsForm mode={mode} changeMode={value => setSelection({ requested: authMode, mode: value })} close={() => changeOpen(false)} />}
    </StudioDialog>
  );
}
