import { NavLink } from "react-router-dom";
import { AddressBook, Headset, PhoneList, PlugsConnected, Signpost, SquaresFour } from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import { SignOut } from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { Avatar, IconButton } from "../ledger/ui";
import { AccountActions } from "./AccountActions";
import logo from "../assets/elt-logo.png";

export type NavItem = { to: string; label: string; short?: string; icon: Icon; end?: boolean };
export const adminLinks: NavItem[] = [
  { to: "/admin", label: "Overview", icon: SquaresFour, end: true },
  { to: "/admin/calls", label: "Call logs", icon: PhoneList },
  { to: "/admin/numbers", label: "Numbers & routing", short: "Routing", icon: Signpost },
  { to: "/admin/agents", label: "Agents", icon: Headset },
  { to: "/admin/clients", label: "Clients", icon: AddressBook },
  { to: "/admin/zoho", label: "Zoho CRM", icon: PlugsConnected },
];
export const agentLinks: NavItem[] = [
  { to: "/agent", label: "Calling desk", icon: Headset, end: true },
  { to: "/agent/calls", label: "Call logs", icon: PhoneList },
  { to: "/agent/contacts", label: "Contacts", icon: AddressBook },
];

export function BrandLogo({ height }: { height: number }) {
  return <img src={logo} alt="ELT Corporate" className="lg-logo" style={{ height, width: "auto", alignSelf: "flex-start" }} />;
}

export function Sidebar() {
  const { user, logout } = useAuth();
  if (!user) return null;
  const admin = user.role === "admin";
  return <aside className="hidden md:flex" style={{ width: 232, flex: "none", flexDirection: "column", gap: 28, padding: "26px 18px", borderRight: "1px solid var(--hairline)", background: "var(--bg)", color: "var(--ink)" }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "0 6px" }}>
      <BrandLogo height={30} />
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em" }}>CallingFlow</span><span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--l-faint)" }}>ELT Corporate</span></div>
    </div>
    <nav aria-label="Workspace navigation" className="lg-nav" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {(admin ? adminLinks : agentLinks).map(({ to, label, icon: I, end }) => (
        <NavLink key={to} to={to} end={end}>{({ isActive }) => <><I size={18} weight={isActive ? "fill" : "regular"} />{label}{to === "/admin/zoho" && <span aria-hidden style={{ marginLeft: "auto", width: 6, height: 6, borderRadius: "50%", background: "var(--success-dot)" }} />}</>}</NavLink>
      ))}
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
