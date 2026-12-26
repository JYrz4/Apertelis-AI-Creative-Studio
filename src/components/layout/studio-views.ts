import { Aperture, Cpu, Images, LayoutGrid, MessagesSquare } from "lucide-react";
import type { ViewType } from "@/types";

export const studioViews = [
  { id: "dashboard", label: "Inicio", icon: LayoutGrid },
  { id: "chat", label: "Chat", icon: MessagesSquare },
  { id: "imagine", label: "Imagine", icon: Aperture },
  { id: "gallery", label: "Biblioteca", icon: Images },
  { id: "providers", label: "Proveedores", icon: Cpu },
] satisfies { id: ViewType; label: string; icon: typeof LayoutGrid }[];
