import { Link, useLocation } from "react-router-dom";
import { SignOut } from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { Avatar, IconButton } from "../ledger/ui";
import { isHere, linksFor } from "../routes/nav";
import { AccountActions } from "./AccountActions";

export function Sidebar() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  if (!user) return null;
  const company = user.role === "platform" ? "GrowBro console" : user.workspace.company?.name;
  return <aside className="hidden md:flex" style={{ width: 232, flex: "none", flexDirection: "column", gap: 28, padding: "26px 18px", borderRight: "1px solid var(--hairline)", background: "var(--bg)", color: "var(--ink)" }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 6px" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em" }}>Callflow</span><span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--l-muted)", overflowWrap: "anywhere" }}>{company}</span></div>
    </div>
    <nav aria-label="Workspace navigation" className="lg-nav" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {linksFor(user).map((item) => { const here = isHere(item, pathname), I = item.icon; return (
        <Link key={item.to} to={item.to} aria-current={here ? "page" : undefined}><I size={18} weight={here ? "fill" : "regular"} />{item.label}</Link>
      ); })}
    </nav>
    <div style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 6 }}>
      <div style={{ flex: 1, minWidth: 0 }}><AccountActions up menuAvatar={<div style={{ display: "flex", alignItems: "center", gap: 10, padding: "0 6px" }}>
        <Avatar name={user.name} />
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><span style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.name}</span><span style={{ fontSize: 11, color: "var(--l-faint)" }}>Powered by growbro.ai</span></div>
      </div>} /></div>
      <IconButton label="Log out" onClick={() => void logout()}><SignOut size={16} /></IconButton>
    </div>
  </aside>;
}
