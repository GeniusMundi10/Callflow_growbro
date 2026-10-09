import { NavLink } from "react-router-dom";
import { LayoutDashboard, Activity, Users, Hash, History, UserRound, Workflow } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Logo } from "./Logo";

const adminLinks = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/admin/numbers", label: "Numbers & routing", icon: Hash },
  { to: "/admin/agents", label: "Agents", icon: Users },
  { to: "/admin/calls", label: "Call logs", icon: History },
  { to: "/admin/clients", label: "Clients", icon: UserRound },
  { to: "/admin/zoho", label: "Zoho CRM", icon: Workflow },
];

const agentLinks = [
  { to: "/agent", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/agent/calls", label: "Call logs", icon: History },
  { to: "/agent/contacts", label: "Contacts", icon: UserRound },
];

export function Sidebar() {
  const { user } = useAuth();
  const links = user?.role === "admin" ? adminLinks : agentLinks;

  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white text-ink md:flex">
      <div className="flex h-16 items-center gap-2 px-6">
        <Logo />
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4">
        {links.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                isActive
                      ? "bg-cobalt/[0.08] text-cobalt"
                      : "text-slate-500 hover:bg-slate-50 hover:text-ink"
              }`
            }
          >
            <Icon size={17} />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mx-3 mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-500">
        <p className="flex items-center gap-1.5 font-semibold text-ink">
          <Activity size={13} className="text-accent" /> Call operations
        </p>
        <p className="mt-1 leading-relaxed">
          Monitor calls, recordings, numbers, and your sales team in one place.
        </p>
      </div>
    </aside>
  );
}
