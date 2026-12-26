"use client";

import type { CSSProperties } from "react";
import { useAppStore } from "@/store";

export default function AuroraBackground() {
  const intensity = useAppStore(state => state.settings.backgroundIntensity);
  const speed = useAppStore(state => state.settings.backgroundSpeed);
  return (
    <div className="studio-aurora" data-aurora="css" aria-hidden="true"
      style={{ "--aurora-opacity": intensity, "--aurora-period": `${60 - speed * 42}s` } as CSSProperties}>
      <div className="studio-aurora-ribbon" style={{ animationPlayState: speed === 0 ? "paused" : undefined }} />
    </div>
  );
}
