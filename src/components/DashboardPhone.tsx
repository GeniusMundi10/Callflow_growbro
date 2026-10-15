import { Delete, Phone, PhoneCall, PhoneOff, Radio, Wifi, WifiOff } from "lucide-react";
import { useDialDestination, useWebCall } from "../context/WebCallContext";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const LETTERS: Record<string, string> = { "1": "", "2": "ABC", "3": "DEF", "4": "GHI", "5": "JKL", "6": "MNO", "7": "PQRS", "8": "TUV", "9": "WXYZ", "*": "", "0": "+", "#": "" };

export function DashboardPhone() {
  const { state, message, mediaMessage, callPhase, remoteName, incoming, dial, answer, reject, hangup, reconnect } = useWebCall();
  const { destination, setDestination } = useDialDestination();
  const ready = state === "registered";
  const active = state === "in-call";
  const calling = ["dialing", "ringing", "progress"].includes(state);
  const connected = ready || active || calling || state === "incoming";
  const failed = ["busy", "unavailable", "declined", "no-answer", "failed"].includes(callPhase);
  const appendKey = (key: string) => setDestination(`${destination}${key}`);
  const removeLast = () => setDestination(destination.slice(0, -1));

  return <section className="phone-card rounded-2xl border border-line bg-panel p-5 sm:p-6">
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-3"><span className="rounded-xl bg-brand/[.08] p-2.5 text-brand"><PhoneCall size={18} /></span><div><h2 className="text-sm font-semibold text-primary">Browser calling</h2><p className="mt-1 text-xs text-muted">Your customer conversations, one click away.</p></div></div>
      <span role="status" className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${connected ? "border-success/15 bg-success-soft text-success" : state === "error" ? "border-danger/15 bg-danger-soft text-danger" : "border-line bg-subtle text-secondary"}`}>{connected ? <Wifi size={12} /> : <WifiOff size={12} />}{state === "registered" ? "Ready" : state === "in-call" ? "In call" : state === "ringing" ? "Ringing" : state === "dialing" ? "Dialing" : state === "progress" ? "Carrier connecting" : state === "incoming" ? "Incoming" : state === "connecting" ? "Connecting" : state === "error" ? "Connection lost" : "Offline"}</span>
    </div>

    {incoming && <div className="mt-5 flex flex-col gap-3 rounded-xl border border-success/25 bg-success-soft p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[.16em] text-success">Incoming call</p><p className="mt-1 text-lg font-semibold text-primary">{remoteName || "Unknown caller"}</p></div><div className="flex gap-2"><button onClick={() => void reject()} className="inline-flex items-center gap-1.5 rounded-xl border border-danger/20 bg-panel px-3 py-2.5 text-xs font-semibold text-danger"><PhoneOff size={14} /> Decline</button><button onClick={() => void answer()} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"><Phone size={14} /> Answer</button></div></div>}

    {active || calling ? <div className="mt-6 rounded-2xl border border-soft bg-subtle p-5 sm:p-7">
      <div className="flex items-center gap-2 text-xs font-medium text-secondary"><span className={`h-2 w-2 rounded-full ${active ? "live-dot bg-emerald-500" : "bg-cobalt"}`} />{active ? "Live call" : state === "ringing" ? "Customer phone ringing" : state === "progress" ? "Carrier connecting" : "Dialing"}</div>
      <p className="mt-5 break-words text-2xl font-semibold tracking-tight text-primary sm:text-3xl">{remoteName}</p>
      <p role="status" className="mt-3 text-xs leading-5 text-secondary">{message}</p>
      {mediaMessage && <p role="alert" className="mt-4 rounded-xl border border-warning/20 bg-warning-soft p-3 text-xs leading-5 text-warning">{mediaMessage}</p>}
      <button onClick={() => void hangup()} className="mt-7 inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-semibold text-white hover:bg-red-700"><PhoneOff size={16} />{active ? "End call" : "Cancel"}</button>
    </div> : <div className="mt-6">
      <div className="dial-display rounded-2xl border border-soft bg-subtle px-5 py-5">
        <label htmlFor="dial-destination" className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[.17em] text-muted"><Radio size={12} /> Customer number</label>
        <div className="mt-3 flex items-center gap-2"><input id="dial-destination" aria-label="Dial destination" value={destination} disabled={!ready} onChange={(event) => setDestination(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && ready && destination.trim()) void dial(); }} placeholder="Enter mobile number" inputMode="tel" className="min-w-0 flex-1 bg-transparent py-1 text-xl font-semibold tracking-tight text-primary outline-none placeholder:text-faint sm:text-2xl" />{destination && <button onClick={removeLast} aria-label="Delete last digit" className="rounded-xl p-2 text-muted hover:bg-raised hover:text-primary"><Delete size={18} /></button>}</div>
        <p role="status" aria-live="polite" className={`mt-3 min-h-5 text-xs leading-5 ${failed ? "text-warning" : "text-secondary"}`}>{message}</p>
      </div>
      <div className="mx-auto mt-5 grid max-w-md grid-cols-3 gap-2.5 sm:gap-3">{KEYS.map((key) => <button key={key} aria-label={`Dial ${key}`} onClick={() => appendKey(key)} disabled={!ready} className="dial-key flex min-h-[58px] flex-col items-center justify-center rounded-xl border border-soft bg-panel text-primary disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[64px]"><span className="text-xl font-medium leading-6">{key}</span><span aria-hidden="true" className="mt-0.5 min-h-3 text-[8px] font-semibold tracking-[.2em] text-muted">{LETTERS[key]}</span></button>)}</div>
      <div className="mx-auto mt-5 flex max-w-md gap-2">{ready && <button onClick={() => void dial()} disabled={!destination.trim()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cobalt px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-cobalt-dark disabled:cursor-not-allowed disabled:opacity-40"><Phone size={16} /> Dial</button>}{state === "error" && <button onClick={() => void reconnect()} className="w-full rounded-xl bg-action px-4 py-3 text-sm font-semibold text-white hover:bg-navy-800">Reconnect browser</button>}{state === "offline" && !incoming && <p className="w-full rounded-xl border border-soft bg-subtle px-4 py-3 text-center text-xs leading-5 text-secondary">Turn on Web pickup to activate your browser phone.</p>}</div>
    </div>}
  </section>;
}
