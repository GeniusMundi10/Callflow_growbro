import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { PageFallback } from "./PageFallback";
import { Sidebar, adminLinks, agentLinks } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";
import { CorporateFooter } from "./CorporateFooter";

// Pages not yet rebuilt in Ledger get their title here; a rebuilt page owns its own header, so delete its entry.
const TITLES: Record<string, string> = {
  "/admin": "Operations overview",
  "/admin/calls": "Call logs",
  "/admin/numbers": "Numbers & routing",
  "/admin/agents": "Sales agents",
  "/admin/clients": "Clients & caller identity",
  "/admin/zoho": "Zoho CRM",
  "/agent/calls": "Call logs",
  "/agent/contacts": "Contacts",
};

/** Shell mounted once per role (layout route): pages render into the Outlet, so navigation never remounts the chrome. */
export function DashboardLayout() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const prev = useRef(pathname);
  const dir = useRef(1);
  const path = pathname.replace(/\/$/, "");
  const title = TITLES[path];

  // Mobile page slide direction follows the tab order (docs/03).
  if (prev.current !== pathname) {
    const links = user?.role === "admin" ? adminLinks : agentLinks;
    const idx = (p: string) => links.findIndex((l) => p === l.to || (!l.end && p.startsWith(l.to + "/")));
    dir.current = Math.sign(idx(pathname) - idx(prev.current)) || 1;
    prev.current = pathname;
  }

  // The scroll container is shared now, so a new page must not open at the previous page's scroll offset.
  useEffect(() => { main.current?.scrollTo(0, 0); }, [path]);

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "var(--bg)", color: "var(--ink)" }}>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main ref={main} className="mobile-app-main flex-1 overflow-y-auto px-5 md:px-11 md:pb-11 md:pt-[30px]">
          {/* Page chunks load inside the shell, so the sidebar and topbar never blank out. */}
          <div className="workspace-content">
            {title && <h1 className="mb-6 text-[28px] font-semibold tracking-[-0.025em] md:text-[34px]">{title}</h1>}
            <div key={path} className="lg-page-in" style={{ ["--lg-dir" as string]: dir.current }}><Suspense fallback={<PageFallback inline />}><Outlet /></Suspense></div>
            <CorporateFooter className="mt-8 pb-5 pt-5" />
          </div>
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
