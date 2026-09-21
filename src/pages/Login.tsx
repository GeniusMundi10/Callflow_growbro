import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, PhoneCall } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useData } from "../context/DataContext";
import { Avatar, PresenceDot } from "../components/ui";

export function Login() {
  const { login } = useAuth();
  const { users } = useData();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roleFilter = searchParams.get("role");
  const visibleUsers = roleFilter ? users.filter((user) => user.role === (roleFilter === "admin" ? "admin" : "sales_agent")) : users;

  const handleLogin = (id: string, role: string) => {
    login(id);
    navigate(role === "admin" ? "/admin" : "/agent");
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10 text-ink sm:py-16">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-accent text-ink shadow-sm shadow-accent/20"><PhoneCall size={20} /></div>
          <h1 className="text-2xl font-semibold tracking-tight">CallingFlow</h1>
          <p className="mt-1 text-sm text-slate-500">Calling operations, kept simple.</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_18px_55px_-38px_rgba(15,21,38,0.45)]">
          <div className="flex items-center justify-between px-3 pb-2 pt-3"><p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">{roleFilter ? `Choose a ${roleFilter === "admin" ? "admin" : "sales"} account` : "Choose an account"}</p><span className="text-[11px] text-slate-400">{visibleUsers.length} active</span></div>
          <div className="space-y-0.5">
            {visibleUsers.map((u) => <button key={u.id} onClick={() => handleLogin(u.id, u.role)} disabled={u.status === "inactive"} className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.99]">
              <Avatar name={u.name} color={u.avatarColor} />
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-ink">{u.name}</p><p className="truncate text-xs text-slate-400">{u.email ? `${u.email} · ` : ""}{u.role === "admin" ? "Admin" : "Sales agent"}</p></div>
              <PresenceDot presence={u.presence} /><ArrowRight size={14} className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-cobalt" />
            </button>)}
          </div>
        </div>
        <p className="mt-5 text-center text-xs text-slate-400">Select an active account to open its CallingFlow workspace.</p>
      </div>
    </div>
  );
}
