import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

const FOCUSABLE = "a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex='0']";

/** Keyboard behaviour shared by Modal and SidePanel: focus moves in, Tab stays in, Esc closes, focus goes back. Spread the result on the dialog element.
 * `locked` (while something is being saved) turns Esc off; the caller disables its own close buttons. */
export function useDialog(open: boolean, onClose: () => void, locked?: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    // A field marked data-autofocus (the reason in a confirm dialog) gets the keyboard first.
    if (!ref.current?.contains(before)) (ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? ref.current)?.focus();
    return () => before?.focus?.();
  }, [open]);
  // On the element, not the document, so a dialog opened from a side panel closes alone.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.stopPropagation(); if (!locked) onClose(); return; }
    if (event.key !== "Tab" || !ref.current) return;
    event.stopPropagation();
    const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    const first = items[0], last = items[items.length - 1];
    if (!first) { event.preventDefault(); return; }
    const at = document.activeElement;
    if (event.shiftKey ? at === first || at === ref.current : at === last) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  };
  return { ref, onKeyDown, tabIndex: -1, role: "dialog", "aria-modal": true } as const;
}
