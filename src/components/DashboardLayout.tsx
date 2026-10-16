import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { PageFallback } from "./PageFallback";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";
import { CorporateFooter } from "./CorporateFooter";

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
  const path = pathname.replace(/\/$/, "");
  const title = TITLES[path] ?? `Welcome back, ${user?.name.split(" ")[0] ?? ""}`;

  // The scroll container is shared now, so a new page must not open at the previous page's scroll offset.
  useEffect(() => { main.current?.scrollTo(0, 0); }, [path]);

  return (
    <div className="flex h-screen overflow-hidden bg-canvas">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title={title} />
        <main ref={main} className="workspace-main mobile-app-main flex-1 overflow-y-auto p-4 md:p-6 lg:p-7">
          {/* Page chunks load inside the shell, so the sidebar and topbar never blank out. */}
          <div className="workspace-content"><Suspense fallback={<PageFallback inline />}><Outlet /></Suspense><CorporateFooter className="mt-8 pb-5 pt-5" /></div>
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
