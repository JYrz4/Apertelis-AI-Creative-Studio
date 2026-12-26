"use client";

import { AlertCircle, X, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAppStore } from "@/store";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { ReactNode } from "react";

export function CreditMeter() {
  const user = useAppStore(state => state.user);
  const ready = useAppStore(state => state.sessionReady);
  const unlimited = user.tokens === -1;
  const max = Math.max(1, user.maxTokens);
  const pct = Math.min(100, Math.max(0, user.tokens / max * 100));
  return (
    <div className="studio-credits">
      <span className="studio-meta"><Zap size={14} aria-hidden="true" /> Créditos</span>
      <div className="studio-credits-value">
        <strong>{ready ? unlimited ? "∞" : user.tokens : "—"}</strong>
        <span>{ready ? unlimited ? "Ilimitados" : `/ ${max}` : "Comprobando saldo"}</span>
      </div>
      {ready && !unlimited && (
        <div className="studio-meter" role="progressbar" aria-label="Créditos disponibles" aria-valuenow={Math.max(0, user.tokens)} aria-valuemin={0} aria-valuemax={max}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function StudioHeading({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return (
    <header className="studio-heading">
      <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
      {children && <div className="studio-heading-actions">{children}</div>}
    </header>
  );
}

export function StudioEmpty({ icon: Icon, title, description, children }: {
  icon: LucideIcon; title: string; description: string; children?: ReactNode;
}) {
  return (
    <div className="studio-empty">
      <span className="studio-empty-icon"><Icon size={26} strokeWidth={1.5} aria-hidden="true" /></span>
      <div><h2>{title}</h2><p>{description}</p></div>
      {children}
    </div>
  );
}

export function StudioNotice({ children }: { children: ReactNode }) {
  return <div className="studio-notice" role="alert"><AlertCircle size={18} aria-hidden="true" /> <span>{children}</span></div>;
}

export function StudioDialog({ open, onOpenChange, title, description, children, className = "", closeLabel, restoreFocus }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string;
  children: ReactNode; className?: string; closeLabel: string; restoreFocus?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className={`studio-dialog ${className}`}
        onCloseAutoFocus={restoreFocus ? event => { event.preventDefault(); restoreFocus(); } : undefined}>
        <header className="studio-dialog-heading">
          <div><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></div>
          <DialogClose asChild><button type="button" className="studio-icon" aria-label={closeLabel}><X size={20} /></button></DialogClose>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function focusProfile() {
  document.querySelector<HTMLElement>('[aria-label="Abrir perfil"]')?.focus();
}
