import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { APPEARANCE_KEY, applyAppearance, readAppearance, saveAppearance, type Appearance } from "../lib/appearance";

const AppearanceContext = createContext<{ appearance: Appearance; toggleAppearance: () => void } | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance>(() => readAppearance(window.localStorage));
  useEffect(() => {
    applyAppearance(document.documentElement, appearance);
    saveAppearance(window.localStorage, appearance);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", appearance === "dark" ? "#141311" : "#F6F4EF");
  }, [appearance]);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === APPEARANCE_KEY) setAppearance(event.newValue === "dark" ? "dark" : "light"); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return <AppearanceContext.Provider value={{ appearance, toggleAppearance: () => setAppearance((current) => current === "light" ? "dark" : "light") }}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error("AppearanceProvider is required");
  return value;
}
