import { PoweredBy } from "./AppearanceToggle";
const ELT_URL = "https://eltcorporate.com/in/";

export function CorporateFooter({ className = "" }: { className?: string }) {
  return <footer className={`corporate-footer flex flex-col items-start justify-between gap-1 sm:flex-row sm:items-center sm:gap-0 ${className}`} style={{ fontSize: 12, color: "var(--l-faint)" }}>
    <span>© 2026 <a href={ELT_URL} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>ELT Corporate</a>. All rights reserved.</span>
    <PoweredBy />
  </footer>;
}
export { ELT_URL };
