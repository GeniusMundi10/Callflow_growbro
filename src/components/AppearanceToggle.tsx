import { Moon, Sun } from "lucide-react";
import { useAppearance } from "../context/AppearanceContext";

export function AppearanceToggle() {
  const { appearance, toggleAppearance } = useAppearance();
  const dark = appearance === "dark";
  return <button type="button" onClick={toggleAppearance} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={dark} className="appearance-toggle inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-muted transition hover:border-cobalt/40 hover:text-cobalt">{dark ? <Sun size={16} /> : <Moon size={16} />}</button>;
}

export function PoweredBy() {
  return <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] text-muted">Powered by <a href="https://growbro.ai" target="_blank" rel="noreferrer" className="font-semibold text-cobalt transition hover:underline">growbro.ai<span className="sr-only"> (opens in a new tab)</span></a></span>;
}
