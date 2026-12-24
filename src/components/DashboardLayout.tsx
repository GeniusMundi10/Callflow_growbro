import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { PageFallback } from "./PageFallback";
import { isHere, linksFor } from "../routes/nav";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";

// Pages not yet rebuilt in Ledger get their title here; a rebuilt page owns its own header, so delete its entry.
const TITLES: Record<string, string> = {
  "/admin/numbers": "Numbers & routing",
  "/admin/agents": "Sales agents",
  "/agent/personal": "Personal contacts",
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
  // Lead Journey is edge to edge and owns its scroll; picking another lead must not remount the page.
  const section = path.match(/^\/(?:admin\/clients|agent\/contacts)/)?.[0];
  // Settings pages share one layout, which stays mounted too.
  const pageKey = section ?? path.match(/^\/admin\/settings/)?.[0] ?? path;

  // Mobile page slide direction follows the tab order (docs/03).
  if (prev.current !== pathname) {
    const links = user ? linksFor(user) : [];
    const idx = (p: string) => links.findIndex((l) => isHere(l, p));
    dir.current = Math.sign(idx(pathname) - idx(prev.current)) || 1;
    prev.current = pathname;
  }

  // The scroll container is shared now, so a new page must not open at the previous page's scroll offset.
  useEffect(() => { main.current?.scrollTo(0, 0); }, [pageKey]);

  return (
    <div className="relative flex h-full overflow-hidden" style={{ background: "var(--bg)", color: "var(--ink)" }}>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main ref={main} className={`mobile-app-main flex-1 overflow-y-auto ${section ? "" : "px-5 md:px-11 md:pb-11 md:pt-[30px]"}`}>
          {/* Page chunks load inside the shell, so the sidebar and topbar never blank out. */}
          <div className={section ? "h-full" : "workspace-content"}>
            {title && <h1 className="mb-6 text-[28px] font-semibold tracking-[-0.025em] md:text-[34px]">{title}</h1>}
            <div key={pageKey} className={section ? "h-full" : "lg-page-in"} style={{ ["--lg-dir" as string]: dir.current }}><Suspense fallback={<PageFallback inline />}><Outlet /></Suspense></div>
          </div>
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
