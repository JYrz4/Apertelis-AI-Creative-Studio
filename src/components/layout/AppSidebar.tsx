"use client";

import { PanelLeftClose, PanelLeftOpen, Zap } from "lucide-react";
import { useAppStore } from "@/store";
import { studioViews } from "./studio-views";
import { CreditMeter } from "./StudioUI";

export default function AppSidebar() {
  const { currentView, setCurrentView, settings, toggleSidebar } = useAppStore();
  const collapsed = settings.sidebarCollapsed;
  const CollapseIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <aside className="studio-sidebar">
      <button type="button" className="studio-brand" onClick={() => setCurrentView("dashboard")} aria-label="Apertelis, ir al inicio">
        <span className="studio-brand-icon"><img src="/lumora-logo.svg" alt="" width="24" height="24" /></span>
        <span className="studio-brand-text">Apertelis<span>AI Creative Studio</span></span>
      </button>
      <nav className="studio-nav" aria-label="Vistas del estudio">
        {studioViews.map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} onClick={() => setCurrentView(id)}
            aria-current={currentView === id ? "page" : undefined} aria-label={label} title={collapsed ? label : undefined}>
            <Icon size={19} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="studio-sidebar-bottom">
        <div className="studio-sidebar-credits"><CreditMeter /></div>
        <button type="button" className="studio-icon studio-collapsed-credit" onClick={() => useAppStore.getState().setProfileModalOpen(true)}
          aria-label="Ver créditos" title="Ver créditos"><Zap size={18} /></button>
        <button type="button" className="studio-collapse" onClick={toggleSidebar}
          aria-label={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"}>
          <CollapseIcon size={17} aria-hidden="true" /><span>Contraer</span>
        </button>
      </div>
    </aside>
  );
}
