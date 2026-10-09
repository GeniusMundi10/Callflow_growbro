import { PoweredBy } from "./AppearanceToggle";
const ELT_URL = "https://eltcorporate.com/in/";

export function CorporateFooter({ className = "" }: { className?: string }) {
  return <footer className={`corporate-footer flex flex-col items-center justify-between gap-2 text-center sm:flex-row sm:text-left ${className}`}>
    <p className="text-[10px] text-muted">© 2026 <a href={ELT_URL} target="_blank" rel="noreferrer" className="font-medium hover:text-primary">ELT Corporate</a>. All rights reserved.</p>
    <PoweredBy />
  </footer>;
}
export { ELT_URL };
