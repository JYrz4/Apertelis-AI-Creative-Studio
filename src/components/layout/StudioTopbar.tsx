"use client";

import { ChevronRight, Moon, Sun } from "lucide-react";
import { useAppStore } from "@/store";
import { studioViews } from "./studio-views";

export default function StudioTopbar() {
  const { currentView, user, settings, toggleTheme, setProfileModalOpen } = useAppStore();
  const theme = settings.theme === "dark" ? "claro" : "oscuro";
  const ThemeIcon = settings.theme === "dark" ? Sun : Moon;
  return (
    <header className="studio-topbar">
      <div className="studio-breadcrumb">
        <span className="studio-mobile-logo"><img src="/lumora-logo.svg" alt="" width="20" height="20" /></span>
        <span className="studio-breadcrumb-root">Estudio</span><ChevronRight size={14} aria-hidden="true" />
        <span>{studioViews.find(view => view.id === currentView)?.label}</span>
      </div>
      <div className="studio-top-actions">
        <button type="button" className="studio-icon" aria-label={`Usar tema ${theme}`} title={`Usar tema ${theme}`} onClick={toggleTheme}>
          <ThemeIcon size={18} aria-hidden="true" />
        </button>
        <button type="button" className="studio-account" aria-label="Abrir perfil" onClick={() => setProfileModalOpen(true)}>
          <span className="studio-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
          <span className="studio-account-name">{user.name}</span>
        </button>
      </div>
    </header>
  );
}
