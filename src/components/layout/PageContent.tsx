"use client";

import dynamic from "next/dynamic";
import { useAppStore, useChatStore } from "@/store";
import DashboardView from "@/components/dashboard/DashboardView";

function LoadingView() {
  return <div className="studio-view-loading" role="status">Abriendo vista…</div>;
}

const ChatView = dynamic(() => import("@/components/chat/ChatView"), { loading: LoadingView });
const ImagineView = dynamic(() => import("@/components/imagine/ImagineView"), { loading: LoadingView });
const GalleryView = dynamic(() => import("@/components/gallery/GalleryView"), { loading: LoadingView });
const ProvidersView = dynamic(() => import("@/components/providers/ProvidersView"), { loading: LoadingView });

const views = {
  dashboard: DashboardView,
  chat: ChatView,
  imagine: ImagineView,
  gallery: GalleryView,
  providers: ProvidersView,
};

export default function PageContent() {
  const view = useAppStore(state => state.currentView);
  const userId = useAppStore(state => state.user.id);
  const sending = useChatStore(state => state.isTyping);
  const View = views[view];
  return (
    <>
      {(view === "chat" || sending) && (
        <div className="studio-view" key={userId + ":chat"} hidden={view !== "chat"}><ChatView /></div>
      )}
      {view !== "chat" && <div className="studio-view" key={userId + ":" + view}><View /></div>}
    </>
  );
}
