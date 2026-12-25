import { useId, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { useDialog } from "../ledger/useDialog";

/** Centred dialog in the Ledger look (same scrim, radius, shadow and close button as SidePanel). `locked` = something is being saved: Esc and the close button do nothing. */
export function Modal({ open, onClose, title, children, wide, locked }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; locked?: boolean }) {
  const dialog = useDialog(open, onClose, locked);
  const titleId = useId();
  if (!open) return null;
  return (
    <div className="lg-panelscrim lg-modalscrim">
      <div {...dialog} aria-labelledby={titleId} className="lg-modal" data-wide={wide}>
        <div className="lg-panelhead">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="lg-icon-btn" aria-label="Close" title="Close" disabled={locked} onClick={onClose}><X size={16} /></button>
        </div>
        <div className="lg-panelbody">{children}</div>
      </div>
    </div>
  );
}
