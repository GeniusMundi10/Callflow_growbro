import { NavLink } from "react-router-dom";
import { LayoutDashboard, Headphones, Users, Hash, History, UserRound, Workflow } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Logo } from "./Logo";
import { PoweredBy } from "./AppearanceToggle";

const adminLinks = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/calls", label: "Call logs", icon: History },
  { to: "/admin/numbers", label: "Numbers & routing", icon: Hash },
  { to: "/admin/agents", label: "Agents", icon: Users },
  { to: "/admin/clients", label: "Clients", icon: UserRound },
  { to: "/admin/zoho", label: "Zoho CRM", icon: Workflow },
];
const agentLinks = [
  { to: "/agent", label: "Calling desk", icon: Headphones, end: true },
  { to: "/agent/calls", label: "Call logs", icon: History },
  { to: "/agent/contacts", label: "Contacts", icon: UserRound },
];

export function Sidebar() {
  const { user } = useAuth();
  const admin = user?.role === "admin";
  return <aside className="workspace-sidebar hidden w-56 shrink-0 flex-col border-r border-line md:flex xl:w-60">
    <div className="flex h-20 shrink-0 items-center px-5"><Logo /></div>
    <div className="mx-4 mb-4 flex items-center gap-2 rounded-xl border border-soft bg-subtle px-3 py-2.5"><Headphones size={14} className="text-brand" /><span className="text-[11px] font-medium text-secondary">{admin ? "Team operations" : "Sales workspace"}</span></div>
    <p className="px-7 pb-2 text-[10px] font-semibold uppercase tracking-[.18em] text-muted">Workspace</p>
    <nav aria-label="Workspace navigation" className="flex-1 space-y-1 overflow-y-auto px-3">
      {(admin ? adminLinks : agentLinks).map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-item flex items-center gap-3 rounded-xl border px-3.5 py-3 text-[13px] font-medium transition-colors ${isActive ? "border-brand/15 bg-brand/[0.07] text-brand" : "border-transparent text-secondary hover:bg-subtle hover:text-primary"}`}><Icon size={17} strokeWidth={1.8} />{label}</NavLink>)}
    </nav>
    <div className="mx-5 mb-5 mt-6 border-t border-soft pt-4"><p className="mb-1.5 text-[10px] font-semibold tracking-[.08em] text-muted">ELT CORPORATE</p><PoweredBy /></div>
  </aside>;
}
