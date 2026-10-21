import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, AtSign, Eye, EyeOff, KeyRound, Loader2, Mail, UserRound, Phone, CheckCircle2 } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import eltLogo from "../assets/elt-corporate-logo.png";
import { useAuth } from "../context/AuthContext";
import { AppearanceToggle } from "../components/AppearanceToggle";
import { registerAccount } from "../lib/registerAccount";
import { USERNAME_PATTERN, validateRegistration, type Team } from "../lib/registration";
import { usernameAvailable, usernameSuggestions } from "../lib/auth";
import { CorporateFooter } from "../components/CorporateFooter";
import { ViewportProbe } from "../components/ViewportProbe";

export function Login() {
  const { login, loading: restoring } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const roleFilter = searchParams.get("role");
  const [creating, setCreating] = useState(searchParams.get("mode") === "signup");
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [team, setTeam] = useState<Team>("sales");
  const [username, setUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [usernameResult, setUsernameResult] = useState<{ name: string; ok: boolean | null } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [registered, setRegistered] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAccessHelp, setShowAccessHelp] = useState(false);

  // Suggest free usernames from the email (and the name once typed); pre-fill the first until the user types their own.
  useEffect(() => {
    if (!creating || !/^[a-z0-9]+(?:[._+-][a-z0-9]+)*@eltcorporate\.com$/i.test(email.trim())) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      usernameSuggestions(fullName, email.trim()).then((names) => {
        if (cancelled) return;
        setSuggestions(names);
        if (!usernameTouched && names[0]) setUsername(names[0]);
      }).catch(() => undefined);
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [creating, email, fullName, usernameTouched]);

  // Live availability check for whatever is in the username box.
  useEffect(() => {
    if (!creating || !USERNAME_PATTERN.test(username)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      usernameAvailable(username).then((ok) => { if (!cancelled) setUsernameResult({ name: username, ok }); }).catch(() => { if (!cancelled) setUsernameResult({ name: username, ok: null }); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [creating, username]);

  const usernameStatus = !username ? "empty" : !USERNAME_PATTERN.test(username) ? "invalid" : usernameResult?.name !== username ? "checking" : usernameResult.ok === null ? "error" : usernameResult.ok ? "available" : "taken";
  const usernameMessage = { empty: "Enter your work email to get suggestions, or type your own.", invalid: "2–30 characters: start with a letter, then letters, numbers, . - or _.", checking: "Checking availability…", error: "Couldn't check right now. Try again in a moment.", available: "Username is available.", taken: "Username is taken. Pick another one." }[usernameStatus];
  const registrationReady = usernameStatus === "available" && password === confirmation && (() => { try { validateRegistration({ full_name: fullName, email, mobile, password, team, username }); return true; } catch { return false; } })();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email or username and password.");
      return;
    }
    setSubmitting(true);
    try {
      if (creating) {
        if (password !== confirmation) throw new Error("Passwords do not match.");
        await registerAccount({ full_name: fullName, email, mobile, password, team, username });
        setRegistered(true);
        setPassword(""); setConfirmation("");
        return;
      }
      const signedInUser = await login(email, password);
      navigate(signedInUser.role === "admin" ? "/admin" : "/agent", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in. Check your email/username and password.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-canvas px-4 py-6 text-primary sm:px-6 sm:py-10">
      {import.meta.env.DEV && searchParams.get("vv") && <ViewportProbe />}
      <div className="mx-auto flex min-h-[calc(100dvh-3rem)] w-full max-w-5xl items-start justify-center lg:items-center">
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

          <section className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
            <div className="mb-8 lg:hidden"><img src={eltLogo} alt="ELT Corporate" className="brand-logo-frame h-16 w-auto object-contain" /><p className="mt-3 text-xs font-bold uppercase tracking-[0.2em] text-brand">CallingFlow</p></div>
            <div className="max-w-md">
              <div className="mb-5 flex justify-end"><AppearanceToggle /></div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-brand">{roleFilter === "admin" ? "Admin access" : roleFilter === "sales_agent" ? "Sales access" : "Team access"}</p>
              <h2 className="mt-3 text-3xl font-semibold tracking-tight text-primary">{creating ? "Create your account" : "Welcome back"}</h2>
              <p className="mt-2 text-sm leading-6 text-secondary">{creating ? "Join with your ELT Corporate work email. New accounts are sales agents." : "Sign in to continue to your workspace."}</p>

              {registered && <div role="status" className="mt-5 rounded-xl border border-success/20 bg-success-soft p-4 text-sm leading-6 text-success"><CheckCircle2 size={18} className="mb-2" /><strong>Verify your work email</strong><p>Check your ELT inbox for the confirmation link. Your name, email, and mobile number are saved in your sales-agent profile. Verify your email, then sign in with your email or your username <strong>{username}</strong>.</p><button type="button" onClick={() => { setCreating(false); setRegistered(false); }} className="mt-3 font-semibold underline">Back to sign in</button></div>}
              {!registered && <form onSubmit={(event) => void handleSubmit(event)} className="mt-6 space-y-4">
                <label className="block text-sm font-medium text-secondary">
                  {creating ? "Email address" : "Email or username"}
                  <span className="relative mt-1.5 block">
                    <Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input required autoFocus type={creating ? "email" : "text"} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={creating ? "name@eltcorporate.com" : "username or name@eltcorporate.com"} className="w-full rounded-xl border border-line bg-subtle/60 py-3.5 pl-10 pr-3 text-sm text-primary outline-none transition placeholder:text-muted focus:border-brand focus:bg-panel focus:ring-2 focus:ring-cobalt/10" />
                  </span>
                </label>
                {creating && <p className="text-[11px] text-muted">Only @eltcorporate.com email addresses can register.</p>}
                {creating && <>
                  <label className="block text-sm font-medium text-secondary">Full name<span className="relative mt-1.5 block"><UserRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input required autoComplete="name" maxLength={100} value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Your full name" className="w-full rounded-xl border border-line bg-subtle/60 py-3 pl-10 pr-3 text-sm text-primary outline-none focus:border-brand" /></span></label>
                  <div>
                    <label className="block text-sm font-medium text-secondary">Username<span className="relative mt-1.5 block"><AtSign size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" maxLength={30} value={username} onChange={(event) => { setUsername(event.target.value.toLowerCase().replace(/\s/g, "")); setUsernameTouched(true); }} placeholder="Pick a username" aria-describedby="username-status" className="w-full rounded-xl border border-line bg-subtle/60 py-3 pl-10 pr-3 text-sm text-primary outline-none focus:border-brand" /></span></label>
                    <p id="username-status" role="status" className={`mt-1.5 text-[11px] ${usernameStatus === "available" ? "text-success" : usernameStatus === "checking" || usernameStatus === "empty" ? "text-muted" : "text-danger"}`}>{usernameMessage}</p>
                    {suggestions.length > 0 && <div className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className="text-[11px] text-muted">Suggestions:</span>{suggestions.map((name) => <button key={name} type="button" onClick={() => { setUsername(name); setUsernameTouched(true); }} className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${name === username ? "border-brand bg-cobalt/10 text-brand" : "border-line bg-panel text-secondary hover:bg-subtle"}`}>{name}</button>)}</div>}
                  </div>
                  <label className="block text-sm font-medium text-secondary">Mobile number<span className="relative mt-1.5 block"><Phone size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><input required type="tel" autoComplete="tel" maxLength={20} value={mobile} onChange={(event) => setMobile(event.target.value)} placeholder="10-digit mobile number" className="w-full rounded-xl border border-line bg-subtle/60 py-3 pl-10 pr-3 text-sm text-primary outline-none focus:border-brand" /></span></label>
                  <label className="block text-sm font-medium text-secondary">Team<select value={team} onChange={(event) => setTeam(event.target.value as Team)} className="mt-1.5 w-full rounded-xl border border-line bg-subtle/60 px-3 py-3 text-sm text-primary outline-none focus:border-brand"><option value="sales">Sales</option><option value="hr">HR</option><option value="ops">Operations</option></select></label>
                </>}
                <div className="block text-sm font-medium text-secondary">
                  <label htmlFor="login-password">Password</label>
                  <span className="relative mt-1.5 block">
                    <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                    <input id="login-password" required minLength={creating ? 8 : undefined} maxLength={128} type={showPassword ? "text" : "password"} autoComplete={creating ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" className="w-full rounded-xl border border-line bg-subtle/60 py-3.5 pl-10 pr-11 text-sm text-primary outline-none transition placeholder:text-muted focus:border-brand focus:bg-panel focus:ring-2 focus:ring-cobalt/10" />
                    <button type="button" tabIndex={-1} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => setShowPassword((visible) => !visible)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted hover:bg-raised hover:text-secondary" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </span>
                </div>
                {creating && <label className="block text-sm font-medium text-secondary">Confirm password<input required type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="Enter password again" className="mt-1.5 w-full rounded-xl border border-line bg-subtle/60 px-3 py-3 text-sm text-primary outline-none focus:border-brand" /><span className="mt-1.5 block text-[11px] text-muted">Use at least 8 characters. Admin assigns calling numbers after registration.</span></label>}
                {error && <div role="alert" className="rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-3 text-sm leading-5 text-danger">{error}</div>}
                <button type="submit" disabled={submitting || restoring || (creating && !registrationReady)} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cobalt px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-navy-800 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60">
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
                  {submitting ? (creating ? "Creating account…" : "Signing in…") : creating ? "Create account" : "Sign in"}
                </button>
              </form>}

              {!registered && <div className="mt-5 text-center text-xs text-secondary">{creating ? "Already have an account?" : "New to CallingFlow?"} <button type="button" disabled={submitting} onClick={() => { setCreating(!creating); setError(null); setPassword(""); setConfirmation(""); }} className="ml-1 font-semibold text-brand hover:underline">{creating ? "Sign in" : "Create account"}</button></div>}
              <div className="mt-5 border-t border-soft pt-4">
                <button type="button" onClick={() => setShowAccessHelp((open) => !open)} className="text-sm font-semibold text-brand hover:text-navy-800">Need an account or password help?</button>
                {showAccessHelp && <div className="mt-3 rounded-xl bg-subtle p-3.5 text-xs leading-5 text-secondary"><p>Register with your ELT Corporate email, or contact your administrator if your profile already exists. You can change your password after signing in from the key icon in the top bar.</p><a className="mt-2 inline-flex font-semibold text-brand hover:underline" href="mailto:priya.nair@eltcorporate.com?subject=CallingFlow%20account%20request">Request account access</a></div>}
              </div>
            </div>
            <CorporateFooter className="mt-10" />
          </section>
        </div>
      </div>
    </div>
  );
}
