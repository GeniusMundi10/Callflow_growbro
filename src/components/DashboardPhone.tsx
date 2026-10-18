import { Backspace, Phone, PhoneOutgoing, PhoneX } from "@phosphor-icons/react";
import { useDialDestination, useWebCall } from "../context/WebCallContext";
import { Button, MonoLabel } from "../ledger/ui";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const LETTERS: Record<string, string> = { "1": "", "2": "ABC", "3": "DEF", "4": "GHI", "5": "JKL", "6": "MNO", "7": "PQRS", "8": "TUV", "9": "WXYZ", "*": "", "0": "+", "#": "" };

export const STATUS: Record<string, string> = { registered: "Ready", "in-call": "In call", ringing: "Ringing", dialing: "Dialing", progress: "Carrier connecting", incoming: "Incoming", connecting: "Connecting", error: "Connection lost" };

/** Browser calling column of the Calling desk. `callingFrom` is display-only: the softphone dials from the agent's own endpoint. */
export function DashboardPhone({ callingFrom }: { callingFrom?: { number: string; name: string } | null }) {
  const { state, message, mediaMessage, callPhase, remoteName, incoming, dial, hangup, reconnect } = useWebCall();
  const { destination, setDestination } = useDialDestination();
  const ready = state === "registered";
  const active = state === "in-call";
  const calling = ["dialing", "ringing", "progress"].includes(state);
  const connected = ready || active || calling || state === "incoming";
  const failed = ["busy", "unavailable", "declined", "no-answer", "failed"].includes(callPhase);
  const appendKey = (key: string) => setDestination(`${destination}${key}`);
  const removeLast = () => setDestination(destination.slice(0, -1));
  const bad = state === "error";

  return <section className="lg-phone">
    <div className="lg-sec-head lg-d-only">
      <span>Browser calling</span>
      <span role="status" className="lg-chip" data-sm="true" style={connected ? undefined : { background: bad ? "var(--danger-bg)" : "var(--chip)", color: bad ? "var(--l-danger)" : "var(--l-muted)" }}>{connected && <i />}{STATUS[state] ?? "Offline"}</span>
    </div>

    {active || calling ? <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, fontWeight: 600 }}>{active ? <span className="lg-livedot" /> : <span className="lg-blink" style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent)" }} />}{active ? "Live call" : state === "ringing" ? "Customer phone ringing" : state === "progress" ? "Carrier connecting" : "Dialing"}</div>
      <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 34, letterSpacing: "-0.02em", overflowWrap: "anywhere" }}>{remoteName}</p>
      <p role="status" style={{ margin: 0, fontSize: 13, color: "var(--l-muted)", lineHeight: 1.5 }}>{message}</p>
      {mediaMessage && <p role="alert" style={{ margin: 0, padding: "14px 16px", background: "var(--warn-bg)", color: "var(--warn-text)", borderRadius: 10, fontSize: 12.5, lineHeight: 1.5 }}>{mediaMessage}</p>}
      <Button variant="danger-soft" size={50} onClick={() => void hangup()} style={{ border: "1px solid var(--danger-border)" }}><PhoneX size={18} />{active ? "End call" : "Cancel"}</Button>
    </div> : <>
      <div className="lg-dialwrap">
        <label htmlFor="dial-destination" style={{ display: "block", fontSize: 10.5 }}><MonoLabel style={{ fontSize: 10.5 }}>Customer number</MonoLabel></label>
        <div className="lg-dialnum">
          <input id="dial-destination" aria-label="Dial destination" value={destination} disabled={!ready} onChange={(event) => setDestination(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && ready && destination.trim()) void dial(); }} placeholder="Enter mobile number" inputMode="tel" />
          <button type="button" onClick={removeLast} aria-label="Delete last digit" disabled={!destination} style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer", color: destination ? "var(--ink)" : "var(--disabled)", display: "grid" }}><Backspace size={24} /></button>
        </div>
        {(failed || bad) && <p role="status" aria-live="polite" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: "var(--warn-text)" }}>{message}</p>}
      </div>
      {callingFrom && <div className="lg-d-only" style={{ display: "flex", alignItems: "center", gap: 10, height: 46, padding: "0 14px", border: "1px solid var(--border)", borderRadius: 9, fontSize: 13, color: "var(--l-muted)" }}><PhoneOutgoing size={16} />Calling from<span style={{ fontFamily: "var(--font-mono)", color: "var(--ink)", fontWeight: 500 }}>{callingFrom.number}</span><span style={{ color: "var(--l-faint)" }}>{callingFrom.name}</span></div>}
      <div className="lg-keys">{KEYS.map((key) => <button key={key} type="button" className="lg-key" aria-label={`Dial ${key}`} onClick={() => appendKey(key)} disabled={!ready}>{key}{LETTERS[key] && <small aria-hidden="true">{LETTERS[key]}</small>}</button>)}</div>
      <div className="lg-dial">
        {ready && <Button variant="accent" size={50} onClick={() => void dial()} disabled={!destination.trim()}><Phone size={18} weight="fill" />Dial</Button>}
        {state === "error" && <Button size={50} onClick={() => void reconnect()}>Reconnect browser</Button>}
        {state === "offline" && !incoming && <p style={{ margin: 0, padding: "14px 16px", background: "var(--chip)", borderRadius: 10, textAlign: "center", fontSize: 12.5, lineHeight: 1.5, color: "var(--l-muted)" }}>Turn on Web pickup to activate your browser phone.</p>}
      </div>
    </>}
  </section>;
}
