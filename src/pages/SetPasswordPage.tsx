import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { SoloPage } from "../components/Logo";
import { LINK_SPENT, redeemLink, setPasswordAndSignIn, type SupabaseSession } from "../lib/auth";
import { Banner, Button, CheckRow, Field, TextInput } from "../ledger/ui";
import { homeOf } from "../routes/access";

const tokenInAddress = () => new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "";

/**
 * Where an invite link lands: the person chooses their own password. The link works once and chat apps open links by
 * themselves, so nothing is done with it until the button is pressed.
 */
export default function SetPasswordPage() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [token, setToken] = useState(tokenInAddress);
  // The session the link was traded for, kept in memory only: a refused password can be tried again.
  const session = useRef<SupabaseSession | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Out of the address bar at once, so it isn't bookmarked, shared or seen.
    const hide = () => { if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname); };
    // A new link pasted into this same tab only changes what is after "#".
    const onHash = () => {
      const next = tokenInAddress();
      hide();
      if (!next) return;
      session.current = null;
      setToken(next);
      setError(null);
    };
    hide();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== again) return setError("The passwords do not match.");
    setError(null);
    setSaving(true);
    try {
      if (!session.current) {
        await logout(); // whoever was signed in on this device goes first
        session.current = await redeemLink(token);
      }
      const { user } = await setPasswordAndSignIn(session.current, password);
      navigate(homeOf(user.role), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to set the password. Try again.");
      setSaving(false);
    }
  };

  const spent = !token || error === LINK_SPENT;
  return <SoloPage title="Choose your password">
    {spent ? <>
      <Banner tone="danger">{token ? LINK_SPENT : "Open the whole link you were sent. If it doesn't work, ask for a new one."}</Banner>
      <Link to="/login" className="lg-btn" data-v="outline" data-size={50}>Go to sign in</Link>
    </> : <form className="lg-form" noValidate onSubmit={(event) => void submit(event)}>
      <Field label="New password" hint="At least 8 characters."><TextInput type={shown ? "text" : "password"} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
      <div>
        <Field label="Confirm new password"><TextInput type={shown ? "text" : "password"} maxLength={128} autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} /></Field>
        <CheckRow label="Show passwords" checked={shown} onChange={setShown} />
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      <Button type="submit" size={50} disabled={saving}>{saving ? "Saving…" : "Set password and sign in"}</Button>
    </form>}
  </SoloPage>;
}
