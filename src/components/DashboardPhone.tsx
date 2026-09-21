import { Delete, Phone, PhoneCall, PhoneOff, Radio, Wifi, WifiOff } from "lucide-react";
import { useWebCall } from "../context/WebCallContext";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

export function DashboardPhone() {
  const {
    state,
    message,
    remoteName,
    incoming,
    destination,
    setDestination,
    dial,
    answer,
    reject,
    disconnect,
    reconnect,
  } = useWebCall();
  const ready = state === "registered";
  const active = state === "in-call";
  const connected = ready || active || state === "incoming";

  const appendKey = (key: string) => setDestination(`${destination}${key}`);
  const removeLast = () => setDestination(destination.slice(0, -1));

  return (
    <section className="rounded-2xl border border-cobalt/20 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <PhoneCall size={18} className={connected ? "text-emerald-600" : "text-slate-400"} />
            <h2 className="text-base font-semibold text-ink">Browser calling</h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">Receive incoming calls or dial a customer directly from this workspace.</p>
        </div>
        <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold ${connected ? "bg-emerald-50 text-emerald-700" : state === "error" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-500"}`}>
          {connected ? <Wifi size={13} /> : <WifiOff size={13} />}
          {state === "registered" ? "Ready" : state === "in-call" ? "In call" : state === "incoming" ? "Incoming" : state === "connecting" ? "Connecting" : state === "error" ? "Error" : "Offline"}
        </span>
      </div>

      {incoming && (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-red-500">Incoming call</p>
            <p className="mt-1 text-lg font-semibold text-red-950">{remoteName || "Unknown caller"}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void reject()} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-100"><PhoneOff size={14} /> Decline</button>
            <button onClick={() => void answer()} className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"><Phone size={14} /> Answer</button>
          </div>
        </div>
      )}

      {active ? (
        <div className="mt-5 flex items-center justify-between rounded-2xl bg-emerald-50 px-4 py-4">
          <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-600">Live call</p><p className="mt-1 text-base font-semibold text-emerald-950">{remoteName || "Connected caller"}</p></div>
          <button onClick={() => void disconnect()} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700"><PhoneOff size={15} /> Hang up</button>
        </div>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
          <div className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400"><Radio size={13} /> Dial number</div>
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
              <input aria-label="Dial destination" value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Enter mobile number" inputMode="tel" className="min-w-0 flex-1 bg-transparent text-xl font-semibold tracking-wide text-ink outline-none placeholder:text-slate-300" />
              {destination && <button onClick={removeLast} aria-label="Delete last digit" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-ink"><Delete size={16} /></button>}
            </div>
            <p className="mt-3 min-h-5 text-xs text-slate-500">{message}</p>
            <div className="mt-4 flex gap-2">
              {ready && <button onClick={() => void dial()} disabled={!destination.trim()} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-cobalt px-4 py-3 text-sm font-semibold text-white hover:bg-cobalt-dark disabled:cursor-not-allowed disabled:opacity-40"><Phone size={16} /> Dial</button>}
              {state === "error" && <button onClick={() => void reconnect()} className="flex-1 rounded-xl bg-ink px-4 py-3 text-sm font-semibold text-white hover:bg-navy-800">Reconnect browser</button>}
              {!ready && state !== "error" && !incoming && <p className="rounded-xl bg-white px-3 py-3 text-xs text-slate-500">Turn on Web pickup below to activate this phone.</p>}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {KEYS.map((key) => <button key={key} onClick={() => appendKey(key)} disabled={!ready} className="min-h-12 rounded-xl border border-slate-200 bg-white text-base font-semibold text-ink shadow-sm transition hover:border-cobalt hover:bg-cobalt/[0.04] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40">{key}</button>)}
          </div>
        </div>
      )}
    </section>
  );
}
