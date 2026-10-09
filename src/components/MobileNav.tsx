import { NavLink } from "react-router-dom";
import { Hash, History, LayoutDashboard, UserRound, Users, Workflow } from "lucide-react";
import { useAuth } from "../context/AuthContext";

const adminLinks = [
  { to: "/admin", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/admin/numbers", label: "Numbers", icon: Hash },
  { to: "/admin/agents", label: "Agents", icon: Users },
  { to: "/admin/calls", label: "Call logs", icon: History },
  { to: "/admin/clients", label: "Clients", icon: UserRound },
  { to: "/admin/zoho", label: "Zoho", icon: Workflow },
];

const agentLinks = [
  { to: "/agent", label: "Calling desk", icon: LayoutDashboard, end: true },
  { to: "/agent/calls", label: "Call logs", icon: History },
  { to: "/agent/contacts", label: "Contacts", icon: UserRound },
];

export function MobileNav() {
  const { user } = useAuth();
  if (!user) return null;
  const links = user.role === "admin" ? adminLinks : agentLinks;

  return (
    <nav className={`mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 grid border-t border-line bg-panel/95 shadow-lg backdrop-blur md:hidden ${user.role === "admin" ? "grid-cols-6" : "grid-cols-3"}`}>
      {links.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium transition-colors ${
              isActive ? "text-brand" : "text-muted"
            }`
          }
        >
          {({ isActive }) => (
            <>
              <Icon size={19} strokeWidth={isActive ? 2.5 : 1.8} />
              <span className="truncate">{label}</span>
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}
