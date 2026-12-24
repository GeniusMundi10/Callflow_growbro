import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { SoloPage } from "../components/Logo";
import { ViewportProbe } from "../components/ViewportProbe";
import { accessNotice } from "../lib/auth";
import { Banner, Button, CheckRow, Field, TextInput } from "../ledger/ui";
import { homeOf } from "../routes/access";

export function Login() {
  const { login, loading: restoring } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const message = error ?? accessNotice(); // why the server ended the last session, if it did

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email, password);
      navigate(homeOf(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in. Check your email and password.");
    } finally {
      setSubmitting(false);
    }
  };

  return <SoloPage title="Sign in">
    {import.meta.env.DEV && searchParams.get("vv") && <ViewportProbe />}
    <form className="lg-form" onSubmit={(event) => void submit(event)}>
      <Field label="Email"><TextInput type="email" required autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
      <div>
        <Field label="Password"><TextInput type={shown ? "text" : "password"} required maxLength={128} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
        <CheckRow label="Show password" checked={shown} onChange={setShown} />
      </div>
      {message && <Banner tone="danger">{message}</Banner>}
      <Button type="submit" size={50} disabled={submitting || restoring}>{submitting ? "Signing in…" : "Sign in"}</Button>
    </form>
    <p className="lg-fieldhint">New here, or can't sign in? Ask your company's administrator for a link.</p>
  </SoloPage>;
}
