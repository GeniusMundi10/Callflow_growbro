import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Phone, PhoneCall, PhoneOff, Radio, ShieldCheck, Wifi, WifiOff } from "lucide-react";
import { Invitation, Inviter, Registerer, SessionState, UserAgent, type Session } from "sip.js";
import type { LiveRoute } from "../lib/telephony";

const WSS_SERVER = "wss://telephone.eltcorporate.com:8089/ws";
const SIP_DOMAIN = "telephone.eltcorporate.com";

type PhoneState = "offline" | "connecting" | "registered" | "incoming" | "in-call" | "error";

export function WebCallPanel({ routes }: { routes: LiveRoute[] }) {
  const defaultUsername = routes.find((route) => route.web_username)?.web_username ?? "";
  const [username, setUsername] = useState(defaultUsername);
  const [password, setPassword] = useState("");
  const [destination, setDestination] = useState("");
  const [state, setState] = useState<PhoneState>("offline");
  const [message, setMessage] = useState("Enter the WebRTC endpoint password to connect this browser.");
  const [remoteName, setRemoteName] = useState("");
  const [incoming, setIncoming] = useState<Invitation | null>(null);
  const userAgentRef = useRef<UserAgent | null>(null);
  const registererRef = useRef<Registerer | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => { if (!username && defaultUsername) setUsername(defaultUsername); }, [defaultUsername, username]);

  const attachRemoteAudio = (session: Session) => {
    const peerConnection = (session.sessionDescriptionHandler as { peerConnection?: RTCPeerConnection } | undefined)?.peerConnection;
    const audio = audioRef.current;
    if (!peerConnection || !audio) return;
    const stream = new MediaStream();
    peerConnection.getReceivers().forEach((receiver) => { if (receiver.track) stream.addTrack(receiver.track); });
    audio.srcObject = stream;
    void audio.play().catch(() => setMessage("Click the audio control if your browser blocks automatic playback."));
  };

  const bindSession = (session: Session, displayName: string) => {
    sessionRef.current = session;
    setRemoteName(displayName);
    session.stateChange.addListener((nextState) => {
      if (nextState === SessionState.Established) { setState("in-call"); setMessage("Connected. Your microphone and speaker are active."); attachRemoteAudio(session); }
      if (nextState === SessionState.Terminated) { sessionRef.current = null; setIncoming(null); setRemoteName(""); setState(userAgentRef.current ? "registered" : "offline"); setMessage("Call ended."); }
    });
  };

  const disconnect = async () => {
    try { if (sessionRef.current && sessionRef.current.state !== SessionState.Terminated) await sessionRef.current.bye(); } catch { /* session may already be terminated */ }
    try { await registererRef.current?.unregister(); } catch { /* best effort */ }
    try { await userAgentRef.current?.stop(); } catch { /* best effort */ }
    sessionRef.current = null; registererRef.current = null; userAgentRef.current = null; setIncoming(null); setState("offline"); setMessage("Browser phone disconnected.");
  };

  const connect = async () => {
    if (!username.trim() || !password) { setState("error"); setMessage("Enter both the WebRTC username and its endpoint password."); return; }
    setState("connecting"); setMessage("Connecting securely to the telephony server…");
    try {
      const uri = UserAgent.makeURI(`sip:${username.trim()}@${SIP_DOMAIN}`);
      if (!uri) throw new Error("Invalid WebRTC username");
      const userAgent = new UserAgent({
        uri,
        transportOptions: { server: WSS_SERVER },
        authorizationUsername: username.trim(),
        authorizationPassword: password,
        delegate: { onInvite: (invitation) => {
          if (sessionRef.current && sessionRef.current.state !== SessionState.Terminated) { void invitation.reject(); return; }
          bindSession(invitation, invitation.remoteIdentity.uri.user ?? "Incoming call");
          setIncoming(invitation); setState("incoming"); setMessage("Incoming call. Answer to speak in the browser.");
        } },
      });
      userAgentRef.current = userAgent;
      await userAgent.start();
      const registerer = new Registerer(userAgent);
      registererRef.current = registerer;
      await registerer.register();
      setState("registered"); setMessage("Browser phone is registered and ready to receive calls.");
    } catch (err) {
      try { await userAgentRef.current?.stop(); } catch { /* best effort */ }
      userAgentRef.current = null; registererRef.current = null; setState("error"); setMessage(err instanceof Error ? err.message : "WebRTC registration failed. Check the endpoint credentials.");
    }
  };

  const answer = async () => {
    if (!incoming) return;
    try { await incoming.accept({ sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } } }); setIncoming(null); }
    catch (err) { setState("error"); setMessage(err instanceof Error ? err.message : "The incoming call could not be answered."); }
  };

  const reject = async () => { if (incoming) await incoming.reject(); setIncoming(null); setState("registered"); setMessage("Incoming call declined."); };

  const dial = async () => {
    const target = destination.replace(/[^0-9+]/g, "");
    const userAgent = userAgentRef.current;
    if (!userAgent || !target) return;
    try {
      const uri = UserAgent.makeURI(`sip:${target}@${SIP_DOMAIN}`);
      if (!uri) throw new Error("Enter a valid destination number");
      const inviter = new Inviter(userAgent, uri, { sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } } });
      bindSession(inviter, target); setState("connecting"); setMessage("Calling…"); await inviter.invite();
    } catch (err) { setState("registered"); setMessage(err instanceof Error ? err.message : "The call could not be started."); }
  };

  const connected = state === "registered" || state === "incoming" || state === "in-call";
  return <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6"><div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex items-center gap-2"><Radio size={16} className={state === "registered" || state === "in-call" ? "text-emerald-600" : "text-slate-400"} /><h2 className="text-sm font-semibold text-ink">Browser phone</h2></div><p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-400">Connect this browser to the existing Asterisk WebRTC endpoint. Credentials stay in this browser session and are never saved to Supabase.</p></div><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${state === "registered" || state === "in-call" ? "bg-emerald-50 text-emerald-700" : state === "error" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-500"}`}>{connected ? <Wifi size={12} /> : <WifiOff size={12} />}{state === "registered" ? "Ready" : state === "in-call" ? "In call" : state === "incoming" ? "Incoming" : state === "connecting" ? "Connecting" : state === "error" ? "Error" : "Offline"}</span></div><div className="mt-5 grid gap-3 md:grid-cols-[1fr_1fr_auto]"><label className="text-xs font-medium text-slate-500">WebRTC username<input value={username} onChange={(event) => setUsername(event.target.value)} disabled={connected} placeholder="ETL_Corb_1" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-ink disabled:bg-slate-50" /></label><label className="text-xs font-medium text-slate-500">Endpoint password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={connected} placeholder="Not stored" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-ink disabled:bg-slate-50" /></label>{connected ? <button onClick={() => void disconnect()} className="self-end inline-flex items-center justify-center gap-2 rounded-lg bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"><PhoneOff size={15} /> Disconnect</button> : <button onClick={() => void connect()} disabled={state === "connecting"} className="self-end inline-flex items-center justify-center gap-2 rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50">{state === "connecting" ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Connect browser</button>}</div><p className="mt-3 text-xs text-slate-500">{message}</p>{state === "incoming" && incoming && <div className="mt-4 flex items-center justify-between rounded-xl border border-accent/30 bg-accent/10 px-4 py-3"><div className="flex items-center gap-2 text-sm font-semibold text-ink"><PhoneCall size={16} className="text-accent-dark" /> Incoming call from {remoteName}</div><div className="flex gap-2"><button onClick={() => void reject()} className="rounded-lg bg-red-100 px-3 py-2 text-xs font-semibold text-red-700">Decline</button><button onClick={() => void answer()} className="rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-ink">Answer</button></div></div>}{state === "registered" && <div className="mt-4 flex gap-2"><input value={destination} onChange={(event) => setDestination(event.target.value)} placeholder="Destination number" className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" /><button onClick={() => void dial()} disabled={!destination.trim()} className="inline-flex items-center gap-2 rounded-lg bg-cobalt px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"><Phone size={15} /> Dial</button></div>}{state === "in-call" && <div className="mt-4 flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3"><span className="flex items-center gap-2 text-sm font-medium text-ink"><Mic size={15} className="text-emerald-600" /> Live call with {remoteName || "caller"}</span><button onClick={() => void disconnect()} className="inline-flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"><PhoneOff size={14} /> Hang up</button></div>}<audio ref={audioRef} autoPlay className="hidden" /></section>;
}
