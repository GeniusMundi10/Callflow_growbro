import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Mail, ShieldCheck } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Logo } from "../components/Logo";
import { CorporateFooter } from "../components/CorporateFooter";

export function Login() {
  const { login, loading: restoring } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roleFilter = searchParams.get("role");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAccessHelp, setShowAccessHelp] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your ELT Corporate email and password.");
      return;
    }
    setSubmitting(true);
    try {
      const signedInUser = await login(email, password);
      navigate(signedInUser.role === "admin" ? "/admin" : "/agent", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in. Check your email and password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10 text-ink sm:py-16">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="flex justify-center"><Logo /></div>
          <p className="mt-3 text-sm text-slate-500">Secure calling operations for ELT Corporate.</p>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_22px_65px_-42px_rgba(15,21,38,0.5)] sm:p-7">
          <div className="mb-6">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-cobalt">{roleFilter === "admin" ? "Admin access" : roleFilter === "sales_agent" ? "Sales access" : "Team access"}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">Welcome back</h1>
            <p className="mt-1.5 text-sm leading-6 text-slate-500">Sign in with your ELT Corporate email to open your workspace.</p>
          </div>

          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
            <label className="block text-sm font-medium text-slate-600">
              Email address
              <span className="relative mt-1.5 block">
                <Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input autoFocus type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@eltcorporate.com" className="w-full rounded-xl border border-slate-200 bg-slate-50/60 py-3 pl-10 pr-3 text-sm text-ink outline-none transition placeholder:text-slate-400 focus:border-cobalt focus:bg-white focus:ring-2 focus:ring-cobalt/10" />
              </span>
            </label>

            <label className="block text-sm font-medium text-slate-600">
              Password
              <span className="relative mt-1.5 block">
                <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" className="w-full rounded-xl border border-slate-200 bg-slate-50/60 py-3 pl-10 pr-11 text-sm text-ink outline-none transition placeholder:text-slate-400 focus:border-cobalt focus:bg-white focus:ring-2 focus:ring-cobalt/10" />
                <button type="button" onClick={() => setShowPassword((visible) => !visible)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              </span>
            </label>

            {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm leading-5 text-red-700">{error}</div>}

            <button type="submit" disabled={submitting || restoring} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-semibold text-white transition hover:bg-navy-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60">
              {submitting ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
              {submitting ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5">
            <button type="button" onClick={() => setShowAccessHelp((open) => !open)} className="text-sm font-semibold text-cobalt hover:text-navy-800">Need an account or password help?</button>
            {showAccessHelp && <div className="mt-3 rounded-xl bg-slate-50 p-3.5 text-xs leading-5 text-slate-500"><p>CallingFlow accounts are created for the ELT Corporate team by the administrator. New users receive a temporary password and can change it after signing in from the account menu.</p><a className="mt-2 inline-flex font-semibold text-cobalt hover:underline" href="mailto:priya.nair@eltcorporate.com?subject=CallingFlow%20account%20request">Request account access</a></div>}
          </div>

          <div className="mt-5 flex items-center gap-2 text-xs text-slate-400"><ShieldCheck size={14} className="text-emerald-500" /> Your password is handled by Supabase Auth and is never shown in CallingFlow.</div>
        </div>

        <p className="mt-5 text-center text-xs text-slate-400">Use the production CallingFlow URL for live telephony access.</p>
        <CorporateFooter className="mt-8" />
      </div>
    </div>
  );
}
