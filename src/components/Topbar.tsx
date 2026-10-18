import { useAuth } from "../context/AuthContext";
import { AccountActions } from "./AccountActions";
import { Avatar } from "../ledger/ui";
import { BrandLogo } from "./Sidebar";

/** Mobile header only (desktop has no top bar): logo 24px + wordmark left, account actions + avatar right. */
export function Topbar() {
  const { user } = useAuth();
  if (!user) return null;
  return <header className="flex shrink-0 items-center justify-between md:hidden" style={{ padding: "18px 20px 14px", background: "var(--bg)" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}><BrandLogo height={24} /><span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em", color: "var(--ink)" }}>CallingFlow</span></div>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}><AccountActions /><Avatar name={user.name} /></div>
  </header>;
}
