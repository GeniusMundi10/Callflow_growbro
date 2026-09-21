import { ArrowRight, BarChart3, BriefcaseBusiness, Headphones, ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function HomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const openSection = (role: "admin" | "sales_agent") => {
    if (user) {
      navigate(role === "admin" ? "/admin" : "/agent");
      return;
    }
    navigate(`/login?role=${role}`);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-ink">
      <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-ink shadow-sm shadow-accent/20"><Headphones size={17} /></div>
            <span className="text-base font-semibold tracking-tight">CallingFlow</span>
          </div>
          <nav className="flex items-center gap-2">
            <button onClick={() => navigate("/home")} className="hidden rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-50 hover:text-ink sm:inline-flex">Home</button>
            <button onClick={() => navigate(user ? (user.role === "admin" ? "/admin" : "/agent") : "/login")} className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-ink shadow-sm transition hover:border-slate-300 hover:bg-slate-50">{user ? "Open dashboard" : "Login"}</button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <section className="rounded-3xl border border-slate-200 bg-white p-7 shadow-[0_18px_50px_-35px_rgba(15,21,38,0.35)] md:p-12">
          <div className="max-w-2xl">
            <span className="inline-flex items-center rounded-full border border-cobalt/15 bg-cobalt/[0.05] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-cobalt">Team workspace</span>
            <h1 className="mt-5 text-3xl font-semibold leading-tight tracking-tight text-ink md:text-5xl">Manage calls, teams, and sales outcomes from one place.</h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-slate-500 md:text-base">A focused operating layer for call routing, browser pickup, recordings, and sales intelligence.</p>
            <div className="mt-7 flex flex-wrap gap-2.5">
              <button onClick={() => openSection("admin")} className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-navy-800 active:scale-[0.98]">Admin workspace <ArrowRight size={15} /></button>
              <button onClick={() => openSection("sales_agent")} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-slate-50 active:scale-[0.98]">Sales workspace <ArrowRight size={15} /></button>
            </div>
          </div>
        </section>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_12px_35px_-30px_rgba(15,21,38,0.35)]">
            <span className="inline-flex items-center gap-2 rounded-full bg-cobalt/[0.06] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-cobalt"><BriefcaseBusiness size={13} /> Admin</span>
            <h2 className="mt-4 text-xl font-semibold tracking-tight">Operations dashboard</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">Control number routing, agent availability, live call activity, recordings, and analytics.</p>
            <ul className="mt-4 space-y-2 text-sm text-slate-600"><li className="flex items-center gap-2.5"><ShieldCheck size={15} className="text-cobalt" /> Number routing and setup</li><li className="flex items-center gap-2.5"><BarChart3 size={15} className="text-cobalt" /> Team call overview</li><li className="flex items-center gap-2.5"><Headphones size={15} className="text-cobalt" /> Recordings and insights</li></ul>
            <button onClick={() => openSection("admin")} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-slate-200">Open admin portal <ArrowRight size={15} /></button>
          </section>
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-[0_12px_35px_-30px_rgba(15,21,38,0.35)]">
            <span className="inline-flex items-center gap-2 rounded-full bg-accent/[0.12] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700"><Headphones size={13} /> Sales</span>
            <h2 className="mt-4 text-xl font-semibold tracking-tight">Agent workspace</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">Stay focused on assigned numbers, browser or mobile pickup, customer calls, and follow-ups.</p>
            <ul className="mt-4 space-y-2 text-sm text-slate-600"><li className="flex items-center gap-2.5"><Headphones size={15} className="text-emerald-600" /> Personal call activity</li><li className="flex items-center gap-2.5"><BarChart3 size={15} className="text-emerald-600" /> Call metrics</li><li className="flex items-center gap-2.5"><Headphones size={15} className="text-emerald-600" /> Recording access</li></ul>
            <button onClick={() => openSection("sales_agent")} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-accent px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-accent-dark">Open sales portal <ArrowRight size={15} /></button>
          </section>
        </div>
      </main>
    </div>
  );
}
