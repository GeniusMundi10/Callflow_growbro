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
    <div className="flex h-screen overflow-hidden bg-slate-50">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title={title} />
        <main className="mobile-app-main flex-1 overflow-y-auto p-4 md:p-6 lg:p-7">
          {children}
          <CorporateFooter className="mt-10 pb-20 md:pb-3" />
        </main>
      </div>
      <MobileNav />
    </div>
  );
}
