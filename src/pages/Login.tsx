import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Mail } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import eltLogo from "../assets/elt-corporate-logo.png";
import { useAuth } from "../context/AuthContext";
import { AppearanceToggle } from "../components/AppearanceToggle";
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
      setError("Enter your email and password.");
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
    <div className="min-h-screen bg-canvas px-4 py-6 text-primary sm:px-6 sm:py-10">
      <div className="mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-5xl items-center justify-center">
        <div className="login-shell grid w-full overflow-hidden rounded-[30px] border border-line bg-panel shadow-[0_30px_90px_-55px_rgba(15,21,38,0.5)] lg:grid-cols-[0.9fr_1.1fr]">
          <section className="login-hero relative hidden min-h-[620px] overflow-hidden bg-action p-10 text-white lg:flex lg:flex-col lg:justify-between">
            <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-cobalt/25 blur-3xl" />
            <div className="absolute -bottom-28 -left-24 h-72 w-72 rounded-full bg-orange-500/15 blur-3xl" />
            <div className="relative">
              <div className="brand-logo-frame inline-flex rounded-2xl px-5 py-4 shadow-xl shadow-black/10"><img src={eltLogo} alt="ELT Corporate" className="h-20 w-auto object-contain" /></div>
              <p className="mt-7 text-xs font-bold uppercase tracking-[0.22em] hero-label">CallingFlow</p>
              <h1 className="mt-4 max-w-sm text-4xl font-semibold leading-tight tracking-[-0.03em]">Your calling desk, ready when you are.</h1>
              <p className="mt-5 max-w-sm hero-copy text-sm leading-6">One workspace for customer calls, browser pickup, routing, and sales activity.</p>
            </div>
            <div className="relative flex items-center gap-3 text-xs text-muted"><span className="h-2 w-2 rounded-full bg-emerald-400" /> ELT Corporate team workspace</div>
          </section>

          <section className="flex min-h-[620px] flex-col justify-center p-6 sm:p-10 lg:p-12">
            <div className="mb-8 lg:hidden"><img src={eltLogo} alt="ELT Corporate" className="brand-logo-frame h-16 w-auto object-contain" /><p className="mt-3 text-xs font-bold uppercase tracking-[0.2em] text-brand">CallingFlow</p></div>
            <div className="max-w-md">
              <div className="mb-5 flex justify-end"><AppearanceToggle /></div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand">{roleFilter === "admin" ? "Admin access" : roleFilter === "sales_agent" ? "Sales access" : "Team access"}</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-primary">Welcome back</h2>
              <p className="mt-2 text-sm leading-6 text-secondary">Sign in to continue to your workspace.</p>

              <form onSubmit={(event) => void handleSubmit(event)} className="mt-8 space-y-4">
                <label className="block text-sm font-medium text-secondary">
                  Email address
                  <span className="relative mt-1.5 block">
                    <Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input autoFocus type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@eltcorporate.com" className="w-full rounded-xl border border-line bg-subtle/60 py-3.5 pl-10 pr-3 text-sm text-primary outline-none transition placeholder:text-muted focus:border-brand focus:bg-panel focus:ring-2 focus:ring-cobalt/10" />
                  </span>
                </label>
                <label className="block text-sm font-medium text-secondary">
                  Password
                  <span className="relative mt-1.5 block">
                    <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" className="w-full rounded-xl border border-line bg-subtle/60 py-3.5 pl-10 pr-11 text-sm text-primary outline-none transition placeholder:text-muted focus:border-brand focus:bg-panel focus:ring-2 focus:ring-cobalt/10" />
                    <button type="button" onClick={() => setShowPassword((visible) => !visible)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:bg-raised hover:text-secondary" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </span>
                </label>
                {error && <div role="alert" className="rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-3 text-sm leading-5 text-danger">{error}</div>}
                <button type="submit" disabled={submitting || restoring} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cobalt px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-navy-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60">
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                  {submitting ? "Signing in…" : "Sign in"}
                </button>
              </form>

              <div className="mt-7 border-t border-soft pt-5">
                <button type="button" onClick={() => setShowAccessHelp((open) => !open)} className="text-sm font-semibold text-brand hover:text-navy-800">Need an account or password help?</button>
                {showAccessHelp && <div className="mt-3 rounded-xl bg-subtle p-3.5 text-xs leading-5 text-secondary"><p>Accounts are created for the ELT Corporate team by the administrator. You can change your password after signing in from the key icon in the top bar.</p><a className="mt-2 inline-flex font-semibold text-brand hover:underline" href="mailto:priya.nair@eltcorporate.com?subject=CallingFlow%20account%20request">Request account access</a></div>}
              </div>
            </div>
            <CorporateFooter className="mt-10" />
          </section>
        </div>
      </div>
    </div>
  );
}
