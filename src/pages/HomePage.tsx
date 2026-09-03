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
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="sticky top-0 z-50 border-b border-white/10 bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-ink shadow-lg shadow-accent/20">
              <Headphones size={18} />
            </div>
            <div>
              <p className="text-lg font-semibold tracking-tight">CallingFlow</p>
            </div>
          </div>

          <nav className="flex items-center gap-3">
            <button
              onClick={() => navigate("/home")}
              className="hidden rounded-full px-3 py-2 text-sm font-medium text-slate-300 transition hover:bg-white/5 hover:text-white sm:inline-flex"
            >
              Home
            </button>
            <button
              onClick={() => navigate(user ? (user.role === "admin" ? "/admin" : "/agent") : "/login")}
              className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/10"
            >
              {user ? "Open dashboard" : "Login"}
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-[32px] border border-white/10 bg-gradient-to-br from-slate-900 via-slate-900 to-cobalt/20 p-8 shadow-2xl shadow-cobalt/10 md:p-12">
          <div className="max-w-2xl">
            <span className="inline-flex items-center rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-medium uppercase tracking-[0.2em] text-accent">
              Team workspace
            </span>
            <h1 className="mt-6 text-4xl font-semibold leading-tight text-white md:text-5xl">
              Manage calls, teams, and sales outcomes from one place.
            </h1>
            <p className="mt-4 max-w-xl text-base text-slate-300 md:text-lg">
              Choose the section that fits your role and jump into the live calling operations workflow for your team.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <button
                onClick={() => openSection("admin")}
                className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-ink transition hover:bg-accent-dark"
              >
                Admin Section <ArrowRight size={16} />
              </button>
              <button
                onClick={() => openSection("sales_agent")}
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
              >
                Sales Section <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          <section className="rounded-3xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-slate-950/40">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 rounded-full bg-cobalt/15 px-3 py-1 text-xs font-semibold uppercase tracking-[0.15em] text-cobalt">
                <BriefcaseBusiness size={14} />
                Admin Section
              </span>
            </div>

            <h2 className="mt-5 text-2xl font-semibold text-white">Operations dashboard</h2>
            <p className="mt-3 text-sm text-slate-300">
              Keep your call center running smoothly with real-time visibility into routes, agent health, and incoming activity.
            </p>

            <ul className="mt-5 space-y-3 text-sm text-slate-200">
              <li className="flex items-center gap-3"><ShieldCheck size={16} className="text-cobalt" /> Number routing and setup</li>
              <li className="flex items-center gap-3"><BarChart3 size={16} className="text-cobalt" /> Live call and team overview</li>
              <li className="flex items-center gap-3"><Headphones size={16} className="text-cobalt" /> Agent performance monitoring</li>
            </ul>

            <button
              onClick={() => openSection("admin")}
              className="mt-7 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 transition hover:bg-slate-100"
            >
              Open admin portal <ArrowRight size={16} />
            </button>
          </section>

          <section className="rounded-3xl border border-white/10 bg-white/5 p-6 shadow-lg shadow-slate-950/40">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 rounded-full bg-accent/15 px-3 py-1 text-xs font-semibold uppercase tracking-[0.15em] text-accent">
                <Headphones size={14} />
                Sales Section
              </span>
            </div>

            <h2 className="mt-5 text-2xl font-semibold text-white">Agent workspace</h2>
            <p className="mt-3 text-sm text-slate-300">
              Help your sales team stay focused on conversations, call outcomes, and customer follow-ups without friction.
            </p>

            <ul className="mt-5 space-y-3 text-sm text-slate-200">
              <li className="flex items-center gap-3"><Headphones size={16} className="text-accent" /> Personal call activity</li>
              <li className="flex items-center gap-3"><BarChart3 size={16} className="text-accent" /> Daily sales call metrics</li>
              <li className="flex items-center gap-3"><Headphones size={16} className="text-accent" /> Recording access and call history</li>
            </ul>

            <button
              onClick={() => openSection("sales_agent")}
              className="mt-7 inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-accent-dark"
            >
              Open sales portal <ArrowRight size={16} />
            </button>
          </section>
        </div>
      </main>
    </div>
  );
}
