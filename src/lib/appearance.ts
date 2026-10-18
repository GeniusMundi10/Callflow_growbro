export type Appearance = "light" | "dark";
export const APPEARANCE_KEY = "callingflow.appearance.v1";

export function readAppearance(storage: Pick<Storage, "getItem"> | undefined): Appearance {
  try {
    const stored = storage?.getItem(APPEARANCE_KEY);
    if (stored === "dark" || stored === "light") return stored;
    if (stored == null && typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
    return "light";
  } catch { return "light"; }
}

export function saveAppearance(storage: Pick<Storage, "setItem"> | undefined, appearance: Appearance) {
  try { storage?.setItem(APPEARANCE_KEY, appearance); }
  catch { /* Restricted storage must not interfere with the workspace. */ }
}

export function applyAppearance(root: HTMLElement, appearance: Appearance) {
  root.classList.toggle("dark", appearance === "dark");
  root.style.colorScheme = appearance;
  root.dataset.appearance = appearance;
  root.dataset.theme = appearance;
}
