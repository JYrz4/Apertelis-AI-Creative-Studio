"use client";

import { useEffect } from "react";
import AuroraBackground from "@/components/background/AuroraBackground";
import AppSidebar from "@/components/layout/AppSidebar";
import StudioTopbar from "@/components/layout/StudioTopbar";
import PageContent from "@/components/layout/PageContent";
import ProfileModal from "@/components/layout/ProfileModal";
import AuthModal from "@/components/layout/AuthModal";
import ThemeProvider from "@/components/layout/ThemeProvider";
import { useAppStore } from "@/store";

export default function Home() {
  const hydrateAuth = useAppStore(state => state.hydrateAuth);
  const collapsed = useAppStore(state => state.settings.sidebarCollapsed);
  useEffect(() => { void hydrateAuth(); }, [hydrateAuth]);

  return (
    <ThemeProvider>
      <div className="studio-shell" data-collapsed={collapsed}>
        <a className="studio-skip" href="#lumora-main" onClick={() => document.getElementById("lumora-main")?.focus()}>
          Saltar al contenido
        </a>
        <AuroraBackground />
        <AppSidebar />
        <StudioTopbar />
        <main className="studio-main" id="lumora-main" tabIndex={-1}><PageContent /></main>
        <ProfileModal />
        <AuthModal />
      </div>
    </ThemeProvider>
  );
}
