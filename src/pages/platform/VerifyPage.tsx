import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { SoloPage } from "../../components/Logo";
import { confirmSecondStep, prepareSecondStep, type SecondStep } from "../../lib/auth";
import { Banner, Button, Field, Skeleton, TextInput } from "../../ledger/ui";

const words = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong. Try again.");

/** Second sign-in step for GrowBro staff. Sits outside the console's menu: until it passes there is nothing to open. */
export default function VerifyPage() {
  const { user, logout } = useAuth();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [step, setStep] = useState<SecondStep | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needed = !!user?.needsSecondStep;

  const prepare = useCallback(() => {
    setError(null);
    prepareSecondStep().then(setStep, (err) => setError(words(err)));
  }, []);
  useEffect(() => { if (needed) prepare(); }, [needed, prepare]);

  if (!needed) return <Navigate to={from?.startsWith("/platform") ? from : "/platform"} replace />;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!step || busy) return;
    if (code.length !== 6) return setError("Enter the 6-digit code.");
    setError(null);
    setBusy(true);
    try {
      await confirmSecondStep(step.factorId, code); // the saved person changes, and the line above moves on
    } catch (err) {
      setError(words(err));
      setCode("");
      setBusy(false);
    }
  };

  return <SoloPage title="Confirm it's you">
    {!step ? (error ? <Banner tone="danger" action={{ label: "Try again", onClick: prepare }}>{error}</Banner> : <Skeleton rows={3} />) : <form className="lg-form" noValidate onSubmit={(event) => void submit(event)}>
      {step.enrol && <>
        <p className="lg-dialogtext" style={{ margin: 0 }}>Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password), or type the key into it.</p>
        <img src={step.enrol.qr} alt="QR code for your authenticator app" width={220} height={220} style={{ alignSelf: "center" }} />
        <Field label="Key"><TextInput mono readOnly value={step.enrol.secret} onFocus={(event) => event.target.select()} /></Field>
      </>}
      <Field label="6-digit code" hint="From your authenticator app."><TextInput mono autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} /></Field>
      {error && <Banner tone="danger">{error}</Banner>}
      <Button type="submit" size={50} disabled={busy}>{busy ? "Checking…" : "Confirm"}</Button>
    </form>}
    <Button variant="outline" onClick={() => void logout()}>Sign out</Button>
  </SoloPage>;
}
