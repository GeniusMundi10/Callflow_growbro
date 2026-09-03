import { useNavigate, useSearchParams } from "react-router-dom";
import { PhoneCall } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useData } from "../context/DataContext";
import { Avatar, PresenceDot } from "../components/ui";

export function Login() {
  const { login } = useAuth();
  const { users } = useData();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const roleFilter = searchParams.get("role");
  const visibleUsers = roleFilter
    ? users.filter((user) => user.role === (roleFilter === "admin" ? "admin" : "sales_agent"))
    : users;

  const handleLogin = (id: string, role: string) => {
    login(id);
    navigate(role === "admin" ? "/admin" : "/agent");
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-ink">
            <PhoneCall size={22} />
          </div>
          <h1 className="text-2xl font-semibold text-white">CallingFlow</h1>
          <p className="mt-1 text-sm text-slate-400">
            Calling application — sign in to continue
          </p>
        </div>

        <div className="rounded-2xl bg-white/5 p-2">
          <p className="px-3 pb-2 pt-3 text-xs font-medium uppercase tracking-wide text-slate-400">
            {roleFilter
              ? `Choose a ${roleFilter === "admin" ? "admin" : "sales"} account`
              : "Choose an account (demo login)"}
          </p>
          <div className="space-y-1">
            {visibleUsers.map((u) => (
              <button
                key={u.id}
                onClick={() => handleLogin(u.id, u.role)}
                disabled={u.status === "inactive"}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Avatar name={u.name} color={u.avatarColor} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-white">
                    {u.name}
                  </p>
                  <p className="truncate text-xs text-slate-400">
                    {u.email} ·{" "}
                    {u.role === "admin" ? "Admin" : "Sales agent"}
                  </p>
                </div>
                <PresenceDot presence={u.presence} />
              </button>
            ))}
          </div>
        </div>

        <p className="mt-6 text-center text-xs text-slate-500">
          Demo build — no password required. Pick any account to explore its
          dashboard.
        </p>
      </div>
    </div>
  );
}
