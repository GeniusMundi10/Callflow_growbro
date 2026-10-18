import { Moon, Sun } from "@phosphor-icons/react";
import { useAppearance } from "../context/AppearanceContext";
import { IconButton } from "../ledger/ui";

export function AppearanceToggle() {
  const { appearance, toggleAppearance } = useAppearance();
  const dark = appearance === "dark";
  return <IconButton label={dark ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={dark} onClick={toggleAppearance} className="appearance-toggle">{dark ? <Sun size={16} /> : <Moon size={16} />}</IconButton>;
}

export function PoweredBy() {
  return <span style={{ fontSize: 12, color: "var(--l-faint)" }}>Powered by <a href="https://growbro.ai" target="_blank" rel="noreferrer" style={{ color: "var(--accent-text)", textDecoration: "none" }}>growbro.ai<span className="sr-only"> (opens in a new tab)</span></a></span>;
}
