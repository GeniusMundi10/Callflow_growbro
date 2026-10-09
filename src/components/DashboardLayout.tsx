import type { ReactNode } from "react";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";
import { CorporateFooter } from "./CorporateFooter";

export function DashboardLayout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex h-screen overflow-hidden bg-canvas">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title={title} />
        <main className="workspace-main mobile-app-main flex-1 overflow-y-auto p-4 md:p-6 lg:p-7">
          <div className="workspace-content">{children}<CorporateFooter className="mt-8 pb-5 pt-5" /></div>
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
