import { NavLink } from "react-router-dom";
import { LayoutDashboard, Activity, PhoneCall, Users, Hash, Mic, History, UserRound } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Logo } from "./Logo";

const adminLinks = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/admin/numbers", label: "Numbers & routing", icon: Hash },
  { to: "/admin/agents", label: "Agents", icon: Users },
  { to: "/admin/calls", label: "Call logs", icon: History },
  { to: "/admin/clients", label: "Clients", icon: UserRound },
];

const agentLinks = [
  { to: "/agent", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/agent/calls", label: "My calls", icon: PhoneCall },
  { to: "/agent/recordings", label: "Recordings", icon: Mic },
];

export function Sidebar() {
  const { user } = useAuth();
  const links = user?.role === "admin" ? adminLinks : agentLinks;

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-navy-800 bg-ink text-white md:flex">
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
                  ? "bg-white/10 text-white"
                  : "text-slate-300 hover:bg-white/5 hover:text-white"
              }`
            }
          >
            <Icon size={17} />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mx-3 mb-4 rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-slate-300">
        <p className="flex items-center gap-1.5 font-medium text-white">
          <Activity size={13} className="text-accent" /> Operations console
        </p>
        <p className="mt-1 leading-relaxed">
          Live call records, private recordings, and verified routing data from Supabase.
        </p>
      </div>
    </aside>
  );
}
