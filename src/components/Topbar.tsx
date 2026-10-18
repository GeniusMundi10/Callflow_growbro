import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { AccountActions } from "./AccountActions";
import { Avatar } from "../ledger/ui";
import { BrandLogo } from "./Sidebar";

/** Mobile header only (desktop has no top bar). Agent Calling desk shows its page name and the Available chip (reference desk-mobile); every other page shows the wordmark. */
export function Topbar() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (!user) return null;
  const desk = user.role === "sales_agent" && pathname.replace(/\/$/, "") === "/agent";
  return <header className="flex md:hidden" style={{ position: "sticky", top: 0, zIndex: 2, flex: "none", alignItems: "center", justifyContent: "space-between", padding: "18px 20px 14px", background: "var(--bg)", borderBottom: "1px solid var(--hairline)" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}><BrandLogo height={desk ? 22 : 24} /><span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", color: "var(--ink)" }}>{desk ? "Calling desk" : "CallingFlow"}</span></div>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      {user.role === "sales_agent" && user.presence === "available" && <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, padding: "5px 10px", border: "1px solid var(--border)", borderRadius: 99, color: "var(--ink)" }}><span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--success-dot)" }} />Available</span>}
      <AccountActions menuAvatar={<Avatar name={user.name} size={desk || user.role === "sales_agent" ? 32 : 34} />} />
    </div>
  </header>;
}
