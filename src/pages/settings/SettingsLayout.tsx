import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { Page, Select } from "../../ledger/ui";
import { DESKTOP, useMediaQuery } from "../../lib/useMediaQuery";
import { blockedBy, type Needs } from "../../routes/access";

const PAGES: ({ to: string; label: string } & Needs)[] = [
  { to: "/admin/settings/company", label: "Company" },
  { to: "/admin/settings/people", label: "People" },
  { to: "/admin/settings/ai", label: "AI profile", module: "ai_insights" },
  { to: "/admin/settings/phone", label: "Phone" },
  { to: "/admin/settings/billing", label: "Billing", roles: ["owner"] },
];

/** One settings screen: its pages render on the right and need no header of their own, only a Section. */
export default function SettingsLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const desktop = useMediaQuery(DESKTOP);
  const pages = PAGES.filter((page) => user && !blockedBy(user, page));
  // The page being shown, or none: a closed page (billing for an admin) must not look like another one is selected.
  const here = pages.find((page) => pathname === page.to || pathname.startsWith(`${page.to}/`))?.to ?? "";
  return <Page title="Settings">
    <div className="lg-settings">
      {desktop
        ? <nav aria-label="Settings" className="lg-nav">{pages.map((page) => <NavLink key={page.to} to={page.to}>{page.label}</NavLink>)}</nav>
        : <Select aria-label="Settings page" value={here} onChange={(to) => navigate(to)} options={[...(here ? [] : [{ value: "", label: "Choose a page" }]), ...pages.map((page) => ({ value: page.to, label: page.label }))]} />}
      <Outlet />
    </div>
  </Page>;
}
