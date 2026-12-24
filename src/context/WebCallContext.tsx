import { IncomingCallOverlay } from "../components/IncomingCallOverlay";
import { apiUrl } from "../lib/apiUrl";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Invitation, Registerer, RegistererState, Session, TransportState, UserAgent } from "sip.js";
import { useAuth } from "./AuthContext";
import { useLiveReload } from "../lib/liveData";
import { currentAccessToken, ensureFreshSession } from "../lib/auth";
import { mediaWarning, outboundTone, sipFailure, sipProgress, summarizeMediaStats, type CallPhase, type MediaSnapshot } from "../lib/callProgress";
import {
  fetchAgentCallPreference,
  fetchRoutes,
  type LiveRoute,
} from "../lib/telephony";

// sip.js (~50 KB gzip) is fetched on the first browser-phone connect, so admins and mobile-pickup agents never download it.
let sipModule: typeof import("sip.js") | null = null;
const loadSip = async () => (sipModule ??= await import("sip.js"));
/** sip.js after connect() loaded it. Every caller runs only once a UserAgent or session exists, so it is always set. */
const SIP = () => sipModule!;

type PhoneState =
  | "offline"
  | "connecting"
  | "registered"
  | "dialing"
  | "ringing"
  | "progress"
  | "incoming"
  | "in-call"
  | "error";

interface WebCallContextValue {
  enabled: boolean;
  state: PhoneState;
  message: string;
  callPhase: CallPhase;
  mediaMessage: string | null;
  remoteName: string;
  incoming: boolean;
  registeredEndpoints: string[];
  endpointUsernames: string[];
  refresh: () => Promise<void>;
  reconnect: () => Promise<void>;
  disconnect: () => Promise<void>;
  answer: () => Promise<void>;
  reject: () => Promise<void>;
  dial: (target?: string) => Promise<void>;
  hangup: () => Promise<void>;
}

export const WebCallContext = createContext<WebCallContextValue | null>(null);
/** The dial-pad text changes on every keystroke, so it lives in its own context: typing re-renders only the dial pad. */
export const DestinationContext = createContext<{ destination: string; setDestination: (value: string) => void } | null>(null);
// The phone server, set per build. Nobody has a browser line until one is set up, so an empty value is never dialled.
const SIP_DOMAIN = (import.meta.env.VITE_SIP_DOMAIN as string | undefined) ?? "";
const WSS_SERVER = `wss://${SIP_DOMAIN}:8089/ws`;
const WEBRTC_LOCK_TTL_MS = 15000;

function normalizeDialTarget(value: string) {
  let digits = value.trim().replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  if (!/^91\d{10}$/.test(digits)) {
    throw new Error("Enter a valid Indian number: 10 digits, +91 number, or 0-prefixed number.");
  }
  return digits;
}

function waitForSipRegistration(userAgent: UserAgent, registerer: Registerer, timeoutMs = 5000) {
  if (userAgent.transport.state === SIP().TransportState.Connected && registerer.state === SIP().RegistererState.Registered) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let timer: number | undefined;
    const cleanup = () => {
      if (timer) window.clearTimeout(timer);
      userAgent.transport.stateChange.removeListener(onTransportState);
      registerer.stateChange.removeListener(onRegistererState);
    };
    const check = () => {
      if (userAgent.transport.state === SIP().TransportState.Connected && registerer.state === SIP().RegistererState.Registered) {
        cleanup();
        resolve();
      }
    };
    const onTransportState = (nextState: TransportState) => {
      if (nextState === SIP().TransportState.Disconnected) {
        cleanup();
        reject(new Error("The browser SIP WebSocket disconnected before registration completed."));
        return;
      }
      check();
    };
    const onRegistererState = (nextState: RegistererState) => {
      if (nextState === SIP().RegistererState.Unregistered) {
        cleanup();
        reject(new Error("The browser SIP registration was rejected or expired."));
        return;
      }
      check();
    };
    userAgent.transport.stateChange.addListener(onTransportState);
    registerer.stateChange.addListener(onRegistererState);
    timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("The browser SIP registration timed out."));
    }, timeoutMs);
    check();
  });
}

const MAX_AUTO_RECONNECTS = 6; // backoff 1, 2, 4, 8, 15, 15 s

export function WebCallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const agentName = user?.role === "sales_agent" ? user.name : "";
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<PhoneState>("offline");
  const [message, setMessage] = useState("Browser calling is off.");
  const [callPhase, setCallPhase] = useState<CallPhase>("idle");
  const [mediaMessage, setMediaMessage] = useState<string | null>(null);
  const mediaCleanupRef = useRef<(() => void) | null>(null);
  const callEndingMessageRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const dialStartingRef = useRef(false);
  const toneContextRef = useRef<AudioContext | null>(null);
  const [remoteName, setRemoteName] = useState("");
  const [incoming, setIncoming] = useState<Invitation | null>(null);
  const [registeredEndpoints, setRegisteredEndpoints] = useState<string[]>([]);
  const [destination, setDestinationState] = useState("");
  const destinationRef = useRef("");
  const setDestination = useCallback((value: string) => { destinationRef.current = value; setDestinationState(value); }, []);
  const userAgentsRef = useRef<Map<string, UserAgent>>(new Map());
  const registerersRef = useRef<Map<string, Registerer>>(new Map());
  const localMediaStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const sessionRef = useRef<Session | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const remoteAudioCleanupRef = useRef<(() => void) | null>(null);
  const intentionalDisconnectRef = useRef(false);
  const connectionAttemptRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const attemptedEndpointKeyRef = useRef("");
  const tabIdRef = useRef(`tab-${Math.random().toString(36).slice(2)}-${Date.now()}`);
  const lockHeldRef = useRef(false);

  const endpointUsernames = useMemo(
    () =>
      Array.from(
        new Set(
          routes
            .filter((route) => route.delivery_mode === "web" && route.web_username)
            .map((route) => route.web_username as string),
        ),
      ),
    [routes],
  );
  const endpointKey = endpointUsernames.join(",");

  const webrtcLockKey = agentName ? `callingflow-webrtc-lock:${agentName.toLowerCase()}` : "";

  const releaseWebRtcLock = useCallback(() => {
    if (!webrtcLockKey || !lockHeldRef.current) return;
    try {
      const current = JSON.parse(localStorage.getItem(webrtcLockKey) || "null") as { owner?: string } | null;
      if (current?.owner === tabIdRef.current) localStorage.removeItem(webrtcLockKey);
    } catch {
      // Local storage may be unavailable in a restricted browser context.
    }
    lockHeldRef.current = false;
  }, [webrtcLockKey]);

  const acquireWebRtcLock = useCallback(() => {
    if (!webrtcLockKey) return true;
    try {
      const now = Date.now();
      const current = JSON.parse(localStorage.getItem(webrtcLockKey) || "null") as { owner?: string; expiresAt?: number } | null;
      if (current?.owner && current.owner !== tabIdRef.current && Number(current.expiresAt || 0) > now) return false;
      localStorage.setItem(webrtcLockKey, JSON.stringify({ owner: tabIdRef.current, expiresAt: now + WEBRTC_LOCK_TTL_MS }));
      lockHeldRef.current = true;
      return true;
    } catch {
      return true;
    }
  }, [webrtcLockKey]);

  useEffect(() => {
    if (!webrtcLockKey) return;
    const heartbeat = window.setInterval(() => {
      if (!lockHeldRef.current) return;
      try {
        const current = JSON.parse(localStorage.getItem(webrtcLockKey) || "null") as { owner?: string } | null;
        if (current?.owner === tabIdRef.current) localStorage.setItem(webrtcLockKey, JSON.stringify({ owner: tabIdRef.current, expiresAt: Date.now() + WEBRTC_LOCK_TTL_MS }));
      } catch {
        // Best effort heartbeat.
      }
    }, 5000);
    return () => window.clearInterval(heartbeat);
  }, [webrtcLockKey]);

  const clearConnections = useCallback(async (resetState = true, releaseLock = true) => {
    intentionalDisconnectRef.current = true;
    try {
      const session = sessionRef.current;
      if (session && session.state !== SIP().SessionState.Terminated) {
        if (session.state === SIP().SessionState.Established) await session.bye();
        else if (session instanceof SIP().Inviter) await session.cancel();
        else if (session instanceof SIP().Invitation) await session.reject();
      }
    } catch {
      // The session may already have ended.
    }
    await Promise.all(
      Array.from(registerersRef.current.values()).map(async (registerer) => {
        try {
          await registerer.unregister();
        } catch {
          // Best effort during cleanup.
        }
      }),
    );
    await Promise.all(
      Array.from(userAgentsRef.current.values()).map(async (userAgent) => {
        try {
          await userAgent.stop();
        } catch {
          // Best effort during cleanup.
        }
      }),
    );
    mediaCleanupRef.current?.();
    mediaCleanupRef.current = null;
    setMediaMessage(null);
    setCallPhase("idle");
    remoteAudioCleanupRef.current?.();
    remoteAudioCleanupRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    for (const stream of localMediaStreamsRef.current.values()) {
      stream.getTracks().forEach((track) => track.stop());
    }
    localMediaStreamsRef.current.clear();
    sessionRef.current = null;
    registerersRef.current.clear();
    userAgentsRef.current.clear();
    setIncoming(null);
    setRemoteName("");
    setRegisteredEndpoints([]);
    if (resetState) setState("offline");
    if (releaseLock) releaseWebRtcLock();
  }, [releaseWebRtcLock]);

  const refresh = useCallback(async () => {
    if (!agentName) {
      setRoutes([]);
      setEnabled(false);
      return;
    }
    try {
      const [allRoutes, preference] = await Promise.all([
        fetchRoutes(),
        fetchAgentCallPreference(agentName),
      ]);
      setRoutes(allRoutes.filter((route) => route.agent_name === agentName));
      setEnabled(preference.web_only);
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Unable to load browser calling settings.");
    }
  }, [agentName]);

  useEffect(() => { void refresh(); }, [refresh]);
  useLiveReload(() => void refresh(), ["routes", "prefs"]);

  const ensureLocalAudioTrack = useCallback(async (endpointUsername: string) => {
    let stream = localMediaStreamsRef.current.get(endpointUsername);
    const liveTrack = stream?.getAudioTracks().find((track) => track.readyState === "live");
    if (!stream || !liveTrack) {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      localMediaStreamsRef.current.set(endpointUsername, stream);
    }
    const track = stream.getAudioTracks().find((candidate) => candidate.readyState === "live");
    if (!track) throw new Error("The browser microphone is not available for this call.");
    track.enabled = true;
    return track;
  }, []);

  const bindLocalAudioToSession = useCallback(
    async (session: Session, endpointUsername: string) => {
      const sessionDescriptionHandler = session.sessionDescriptionHandler as
        | { peerConnection?: RTCPeerConnection }
        | undefined;
      const peerConnection = sessionDescriptionHandler?.peerConnection;
      if (!peerConnection) return;
      const track = await ensureLocalAudioTrack(endpointUsername);
      const sender = peerConnection
        .getSenders()
        .find((candidate) => candidate.track?.kind === "audio" || !candidate.track);
      if (sender) {
        await sender.replaceTrack(track);
      } else {
        const stream = localMediaStreamsRef.current.get(endpointUsername);
        if (stream) peerConnection.addTrack(track, stream);
      }
    },
    [ensureLocalAudioTrack],
  );

  const attachRemoteAudio = useCallback((session: Session) => {
    remoteAudioCleanupRef.current?.();
    remoteAudioCleanupRef.current = null;
    const peerConnection = (
      session.sessionDescriptionHandler as { peerConnection?: RTCPeerConnection } | undefined
    )?.peerConnection;
    const audio = audioRef.current;
    if (!peerConnection || !audio) return;
    const sessionDescriptionHandler = session.sessionDescriptionHandler as
      | { peerConnection?: RTCPeerConnection; remoteMediaStream?: MediaStream }
      | undefined;
    let remoteMediaStream = sessionDescriptionHandler?.remoteMediaStream ?? new MediaStream();
    const timers: number[] = [];
    const playRemoteAudio = () => {
      const sipJsStream = sessionDescriptionHandler?.remoteMediaStream;
      if (sipJsStream && sipJsStream !== remoteMediaStream) remoteMediaStream = sipJsStream;
      peerConnection.getReceivers().forEach((receiver) => {
        const track = receiver.track;
        if (track?.kind === "audio" && track.readyState === "live" && !remoteMediaStream.getAudioTracks().some((candidate) => candidate.id === track.id)) {
          remoteMediaStream.addTrack(track);
        }
      });
      if (!remoteMediaStream.getAudioTracks().length) return;
      audio.srcObject = remoteMediaStream;
      audio.muted = false;
      audio.volume = 1;
      void audio.play().catch(() => {
        setMessage("Click once in the Callflow page to allow call audio in this browser.");
      });
    };
    const onTrack = (event: RTCTrackEvent) => {
      if (event.track.kind === "audio" && !remoteMediaStream.getAudioTracks().some((track) => track.id === event.track.id)) {
        remoteMediaStream.addTrack(event.track);
      }
      playRemoteAudio();
    };
    const onRemoteStreamTrack = () => playRemoteAudio();
    remoteMediaStream.addEventListener("addtrack", onRemoteStreamTrack);
    peerConnection.addEventListener("track", onTrack);
    playRemoteAudio();
    timers.push(window.setTimeout(playRemoteAudio, 100), window.setTimeout(playRemoteAudio, 500), window.setTimeout(playRemoteAudio, 1500));
    remoteAudioCleanupRef.current = () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      remoteMediaStream.removeEventListener("addtrack", onRemoteStreamTrack);
      peerConnection.removeEventListener("track", onTrack);
    };
  }, []);

  const unlockAudio = useCallback(() => {
    const Constructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Constructor && !toneContextRef.current) toneContextRef.current = new Constructor();
    void toneContextRef.current?.resume();
    if (audioRef.current?.srcObject) void audioRef.current.play().then(() => setMediaMessage(null)).catch(() => {});
  }, []);

  useEffect(() => {
    document.addEventListener("pointerdown", unlockAudio);
    document.addEventListener("keydown", unlockAudio);
    return () => {
      document.removeEventListener("pointerdown", unlockAudio);
      document.removeEventListener("keydown", unlockAudio);
      void toneContextRef.current?.close();
      toneContextRef.current = null;
    };
  }, [unlockAudio]);

  const monitorMedia = useCallback((session: Session) => {
    mediaCleanupRef.current?.();
    const pc = (session.sessionDescriptionHandler as { peerConnection?: RTCPeerConnection } | undefined)?.peerConnection;
    if (!pc) return;
    const start = Date.now();
    let previous: MediaSnapshot | null = null;
    let stopped = false;
    let checking = false;
    const check = async () => {
      if (stopped || checking || sessionRef.current !== session || pc.signalingState === "closed") return;
      checking = true;
      try {
        const snapshot = summarizeMediaStats(await pc.getStats());
        if (stopped) return;
        const warning = mediaWarning(snapshot, previous, Date.now() - start, pc.connectionState);
        setMediaMessage(warning);
        previous = snapshot;
      } catch {
        // Stats are diagnostic only: never renegotiate or interrupt a live call.
      } finally { checking = false; }
    };
    const timer = window.setInterval(() => void check(), 4000);
    void check();
    mediaCleanupRef.current = () => { stopped = true; window.clearInterval(timer); };
  }, []);

  const bindSession = useCallback(
    (session: Session, displayName: string, endpointUsername: string) => {
      sessionRef.current = session;
      callEndingMessageRef.current = null;
      cancelledRef.current = false;
      setMediaMessage(null);
      setRemoteName(displayName);
      session.stateChange.addListener((nextState) => {
        if (sessionRef.current !== session) return;
        if (nextState === SIP().SessionState.Established) {
          setCallPhase("connected");
          setState("in-call");
          setMessage("Connected. Your microphone and speaker are active.");
          attachRemoteAudio(session);
          monitorMedia(session);
          void bindLocalAudioToSession(session, endpointUsername).catch(() => {
            setMessage("The call connected, but the browser microphone could not be attached.");
          });
        }
        if (nextState === SIP().SessionState.Terminated) {
          mediaCleanupRef.current?.();
          mediaCleanupRef.current = null;
          setMediaMessage(null);
          setCallPhase((current) => ["busy", "unavailable", "declined", "no-answer", "cancelled", "failed"].includes(current) ? current : "ended");
          remoteAudioCleanupRef.current?.();
          remoteAudioCleanupRef.current = null;
          if (audioRef.current) audioRef.current.srcObject = null;
          sessionRef.current = null;
          setIncoming(null);
          setRemoteName("");
          setState(userAgentsRef.current.size ? "registered" : enabled ? "error" : "offline");
          window.dispatchEvent(new Event("callingflow:call-ended"));
          setMessage(callEndingMessageRef.current ?? (userAgentsRef.current.size ? "Call ended. Ready for the next call." : enabled ? "Call ended. Reconnecting browser phone automatically…" : "Call ended."));
        }
      });
    },
    [attachRemoteAudio, bindLocalAudioToSession, enabled, monitorMedia],
  );

  const connect = useCallback(async () => {
    if (!agentName || !enabled || !endpointUsernames.length) {
      if (enabled) {
        setState("connecting");
        setMessage("Web pickup is enabled; waiting for the server route to switch to WebRTC.");
      }
      return;
    }
    if (connectionAttemptRef.current || userAgentsRef.current.size > 0) return;

    connectionAttemptRef.current = true;
    intentionalDisconnectRef.current = false;
    setState("connecting");
    setMessage("Connecting the protected browser phone…");
    try {
      await ensureFreshSession(); // not restoreSession: that re-checked the account (3 requests) on every attempt
      const token = currentAccessToken();
      if (!token) throw new Error("Your session expired. Please sign in again.");
      const response = await fetch(apiUrl("/api/webrtc/credentials"), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ agent_name: agentName }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        password?: string;
        usernames?: string[];
        turn_username?: string;
        turn_servers?: string[];
        office_turn_servers?: string[];
        error?: string;
      };
      if (!response.ok || !payload.password) {
        throw new Error(payload.error ?? "Browser calling credentials are not configured by the administrator.");
      }

      await loadSip();
      await clearConnections(false, false);
      if (!acquireWebRtcLock()) {
        throw new Error("Browser phone is already active in another Callflow tab. Close that tab or use Reconnect here.");
      }
      const registered: string[] = [];
      const failures: string[] = [];
      intentionalDisconnectRef.current = false;
      for (const endpointUsername of endpointUsernames) {
        let userAgent: UserAgent | null = null;
        try {
          const uri = SIP().UserAgent.makeURI(`sip:${endpointUsername}@${SIP_DOMAIN}`);
          if (!uri) throw new Error("Invalid WebRTC username");
          const mediaStreamFactory = async (constraints: MediaStreamConstraints) => {
            const existingStream = localMediaStreamsRef.current.get(endpointUsername);
            if (existingStream?.getAudioTracks().some((track) => track.readyState === "live")) {
              return existingStream;
            }
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            localMediaStreamsRef.current.set(endpointUsername, stream);
            return stream;
          };
          userAgent = new (SIP().UserAgent)({
            uri,
            transportOptions: { server: WSS_SERVER },
            sessionDescriptionHandlerFactory: SIP().Web.defaultSessionDescriptionHandlerFactory(mediaStreamFactory),
            sessionDescriptionHandlerFactoryOptions: {
              iceGatheringTimeout: 5000,
              peerConnectionConfiguration: {
                // Keep the stable direct/STUN candidates first. TURN is a
                // fallback for office NATs that rewrite the browser source.
                iceServers: [
                  { urls: "stun:stun.l.google.com:19302" },
                  ...(payload.turn_servers?.length && payload.turn_username && payload.password
                    ? [{ urls: [...(payload.office_turn_servers ?? []), ...payload.turn_servers], username: payload.turn_username, credential: payload.password }]
                    : []),
                ],
              },
            },
            authorizationUsername: endpointUsername,
            authorizationPassword: payload.password,
            delegate: {
              onInvite: (invitation) => {
                if (sessionRef.current && sessionRef.current.state !== SIP().SessionState.Terminated) {
                  void invitation.reject();
                  return;
                }
                bindSession(invitation, invitation.remoteIdentity.uri.user ?? "Incoming caller", endpointUsername);
                setIncoming(invitation);
                setCallPhase("idle");
                setState("incoming");
                setMessage(`Incoming call on ${endpointUsername}. Choose Answer or Decline.`);
              },
            },
          });
          userAgent.transport.stateChange.addListener((transportState) => {
            if (transportState === SIP().TransportState.Disconnected && !intentionalDisconnectRef.current && userAgentsRef.current.get(endpointUsername) === userAgent) {
              userAgentsRef.current.delete(endpointUsername);
              registerersRef.current.delete(endpointUsername);
              setRegisteredEndpoints((current) => current.filter((endpoint) => endpoint !== endpointUsername));
              setState("error");
              setMessage(`Browser connection lost for ${endpointUsername}. Reconnecting automatically…`);
              void userAgent?.stop().catch(() => {});
            }
          });
          await userAgent.start();
          const registerer = new (SIP().Registerer)(userAgent);
          registerer.stateChange.addListener((registererState) => {
            if (registererState === SIP().RegistererState.Unregistered && !intentionalDisconnectRef.current && userAgentsRef.current.get(endpointUsername) === userAgent) {
              userAgentsRef.current.delete(endpointUsername);
              registerersRef.current.delete(endpointUsername);
              setRegisteredEndpoints((current) => current.filter((endpoint) => endpoint !== endpointUsername));
              setState("error");
              setMessage(`SIP registration expired for ${endpointUsername}. Reconnecting automatically…`);
              void userAgent?.stop().catch(() => {});
            }
          });
          await registerer.register();
          await waitForSipRegistration(userAgent, registerer);
          userAgentsRef.current.set(endpointUsername, userAgent);
          registerersRef.current.set(endpointUsername, registerer);
          registered.push(endpointUsername);
          setRegisteredEndpoints([...registered]);
        } catch (error) {
          try {
            await userAgent?.stop();
          } catch {
            // Best effort cleanup after a failed SIP registration.
          }
          failures.push(`${endpointUsername}: ${error instanceof Error ? error.message : "registration failed"}`);
        }
      }
      if (!registered.length) {
        await clearConnections(false, false);
        throw new Error(failures[0] ?? "WebRTC registration failed.");
      }
      reconnectAttemptRef.current = 0;
      setState("registered");
      setMessage(
        failures.length
          ? `Ready on ${registered.length}/${endpointUsernames.length} endpoints. ${failures.join(" ")}`
          : `Browser phone ready on all ${registered.length} assigned website numbers.`,
      );
    } catch (error) {
      releaseWebRtcLock();
      setState("error");
      intentionalDisconnectRef.current = false;
      setMessage(error instanceof Error ? error.message : "Browser calling could not connect.");
    } finally {
      connectionAttemptRef.current = false;
    }
  }, [acquireWebRtcLock, agentName, bindSession, clearConnections, enabled, endpointUsernames, releaseWebRtcLock]);

  useEffect(() => {
    if (!enabled || !endpointKey || intentionalDisconnectRef.current || state !== "error") return;
    if (reconnectTimerRef.current !== null) return;
    // Give up after a few tries (the Reconnect button starts over) instead of retrying, and re-authenticating, for ever.
    // The lock error ("already active in another tab") must NOT stop retries: after an app update or restart the old process's lock lasts up to
    // 15 s, and giving up on it left the phone unregistered, so incoming calls never showed. Six tries (about 45 s) outlast the lock.
    if (reconnectAttemptRef.current >= MAX_AUTO_RECONNECTS) return;
    const delay = Math.min(1000 * 2 ** reconnectAttemptRef.current, 15000);
    reconnectAttemptRef.current += 1;
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      attemptedEndpointKeyRef.current = "";
      void connect();
    }, delay);
    return () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [connect, enabled, endpointKey, state]);

  // After the automatic tries were used up, coming back online or returning to the app starts over: the connection must not stay dead until someone taps Reconnect.
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === "hidden" || !enabled || stateRef.current !== "error" || connectionAttemptRef.current) return;
      reconnectAttemptRef.current = 0;
      attemptedEndpointKeyRef.current = "";
      void connect();
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => { window.removeEventListener("online", wake); document.removeEventListener("visibilitychange", wake); };
  }, [connect, enabled]);

  useEffect(() => {
    if (!enabled) {
      attemptedEndpointKeyRef.current = "";
      reconnectAttemptRef.current = 0;
      void clearConnections();
      setMessage("Browser calling is off. Calls will use mobile routing.");
      return;
    }
    if (endpointKey && attemptedEndpointKeyRef.current !== endpointKey) {
      attemptedEndpointKeyRef.current = endpointKey;
      void connect();
    }
  }, [clearConnections, connect, enabled, endpointKey]);

  useEffect(() => {
    return () => {
      void clearConnections(false);
    };
  }, [clearConnections]);

  useEffect(() => {
    if (!incoming) return;
    const previousTitle = document.title;
    document.title = "Incoming call · Callflow";
    const AudioContextConstructor =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const audioContext = toneContextRef.current ?? (AudioContextConstructor ? new AudioContextConstructor() : null);
    if (audioContext) toneContextRef.current = audioContext;
    const activeOscillators = new Set<OscillatorNode>();
    const ring = () => {
      navigator.vibrate?.([180, 100, 180]);
      if (!audioContext) return;
      void audioContext.resume();
      [880, 660].forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const start = audioContext.currentTime + index * 0.34;
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.72, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
        oscillator.connect(gain).connect(audioContext.destination);
        activeOscillators.add(oscillator);
        oscillator.onended = () => { activeOscillators.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
        oscillator.start(start);
        oscillator.stop(start + 0.3);
      });
    };
    ring();
    const timer = window.setInterval(ring, 1800);
    return () => {
      window.clearInterval(timer);
      activeOscillators.forEach((oscillator) => { try { oscillator.stop(); } catch { /* Already stopped. */ } });
      navigator.vibrate?.(0);
      document.title = previousTitle;
    };
  }, [incoming]);

  useEffect(() => {
    const tone = outboundTone(state);
    if (!tone) return;
    const ctx = toneContextRef.current;
    if (!ctx) return;
    const oscillators: OscillatorNode[] = [];
    const ring = () => {
      if (ctx.state === "closed") return;
      void ctx.resume();
      const start = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(tone.volume, start + 0.02);
      gain.gain.setValueAtTime(tone.volume, start + tone.duration - 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
      gain.connect(ctx.destination);
      let remaining = 2;
      [400, 450].forEach((frequency) => {
        const oscillator = ctx.createOscillator();
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(start);
        oscillator.stop(start + tone.duration + 0.05);
        oscillators.push(oscillator);
        oscillator.onended = () => { oscillator.disconnect(); remaining -= 1; if (!remaining) gain.disconnect(); const index = oscillators.indexOf(oscillator); if (index >= 0) oscillators.splice(index, 1); };
      });
    };
    ring();
    const timer = window.setInterval(ring, tone.interval);
    return () => { window.clearInterval(timer); oscillators.forEach((oscillator) => { try { oscillator.stop(); } catch { /* Already stopped. */ } }); };
  }, [state]);

  const disconnect = useCallback(async () => {
    await clearConnections();
    setMessage("Browser phone disconnected. Web pickup remains enabled; reconnect when ready.");
  }, [clearConnections]);

  const hangup = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || session.state === SIP().SessionState.Terminated) return;
    try {
      cancelledRef.current = true;
      callEndingMessageRef.current = session.state === SIP().SessionState.Established ? "Call ended. Ready for the next call." : "Call cancelled.";
      if (session.state === SIP().SessionState.Established) await session.bye();
      else if (session instanceof SIP().Inviter) await session.cancel();
      else if (session instanceof SIP().Invitation) await session.reject();
    } catch {
      // The remote party may have already ended the call; the session listener restores the phone state.
      sessionRef.current = null;
      setState(userAgentsRef.current.size ? "registered" : enabled ? "error" : "offline");
      setMessage(userAgentsRef.current.size ? "Call ended. Browser phone remains connected." : "Call ended. Reconnecting browser phone automatically…");
    }
  }, [enabled]);

  const reconnect = useCallback(async () => {
    reconnectAttemptRef.current = 0;
    await clearConnections(false);
    setState("offline");
    await connect();
  }, [clearConnections, connect]);

  const answer = useCallback(async () => {
    if (!incoming) return;
    unlockAudio();
    try {
      await incoming.accept({
        sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
      });
      setIncoming(null);
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "The incoming call could not be answered.");
    }
  }, [incoming, unlockAudio]);

  const reject = useCallback(async () => {
    if (incoming) await incoming.reject();
    setIncoming(null);
    setState(userAgentsRef.current.size ? "registered" : "offline");
    setMessage("Incoming call declined.");
  }, [incoming]);

  const dial = useCallback(async (target?: string) => {
    if (dialStartingRef.current || (sessionRef.current && sessionRef.current.state !== SIP().SessionState.Terminated)) {
      setMessage("Finish the current call before dialing another number.");
      return;
    }
    unlockAudio();
    const endpointEntry = userAgentsRef.current.entries().next().value as [string, UserAgent] | undefined;
    const endpointUsername = endpointEntry?.[0];
    const userAgent = endpointEntry?.[1];
    if (!userAgent) {
      setMessage("Browser phone is not registered yet. Reconnect and try again.");
      return;
    }
    dialStartingRef.current = true;
    try {
      const dialTarget = normalizeDialTarget(typeof target === "string" ? target : destinationRef.current);
      if (typeof target === "string") setDestination(target);
      const uri = SIP().UserAgent.makeURI(`sip:${dialTarget}@${SIP_DOMAIN}`);
      if (!uri) throw new Error("Enter a valid destination number");
      if (endpointUsername) await ensureLocalAudioTrack(endpointUsername);
      const inviter = new (SIP().Inviter)(userAgent, uri, {
        sessionDescriptionHandlerOptions: { constraints: { audio: true, video: false } },
      });
      bindSession(inviter, `+${dialTarget}`, endpointUsername ?? "");
      setCallPhase("dialing");
      setState("dialing");
      setMessage(`Dialing +${dialTarget}…`);
      await inviter.invite({ requestDelegate: {
        onProgress: (response) => {
          if (sessionRef.current !== inviter || inviter.state === SIP().SessionState.Established) return;
          const progress = sipProgress(response.message.statusCode ?? 100);
          setCallPhase(progress.phase);
          setState(progress.phase);
          setMessage(progress.message);
        },
        onReject: (response) => {
          const failure = sipFailure(response.message.statusCode ?? 500, response.message.getHeader("Reason"), cancelledRef.current);
          callEndingMessageRef.current = failure.message;
          setCallPhase(failure.phase);
          setMessage(failure.message);
        },
      } });
    } catch (error) {
      const failedSession = sessionRef.current;
      if (failedSession instanceof SIP().Inviter && failedSession.state !== SIP().SessionState.Established && failedSession.state !== SIP().SessionState.Terminated) {
        await failedSession.cancel().catch(() => {});
      }
      if (sessionRef.current === failedSession && failedSession?.state !== SIP().SessionState.Established) sessionRef.current = null;
      setCallPhase("failed");
      setState(userAgentsRef.current.size ? "registered" : "error");
      setMessage(error instanceof Error ? error.message : "The call could not be started.");
    } finally { dialStartingRef.current = false; }
  }, [bindSession, ensureLocalAudioTrack, setDestination, unlockAudio]);

  const hasIncoming = !!incoming;
  const value = useMemo<WebCallContextValue>(() => ({
    enabled, state, message, callPhase, mediaMessage, remoteName, incoming: hasIncoming, registeredEndpoints, endpointUsernames,
    refresh, reconnect, disconnect, answer, reject, dial, hangup,
  }), [enabled, state, message, callPhase, mediaMessage, remoteName, hasIncoming, registeredEndpoints, endpointUsernames, refresh, reconnect, disconnect, answer, reject, dial, hangup]);
  const destinationValue = useMemo(() => ({ destination, setDestination }), [destination, setDestination]);

  return (
    <WebCallContext.Provider value={value}>
      <DestinationContext.Provider value={destinationValue}>
      {children}
      {incoming && <IncomingCallOverlay caller={remoteName} onAnswer={() => void answer()} onDecline={() => void reject()} />}
      <audio ref={audioRef} autoPlay className="hidden" />
      </DestinationContext.Provider>
    </WebCallContext.Provider>
  );
}

export function useWebCall() {
  const context = useContext(WebCallContext);
  if (!context) throw new Error("useWebCall must be used inside WebCallProvider");
  return context;
}

export function useDialDestination() {
  const context = useContext(DestinationContext);
  if (!context) throw new Error("useDialDestination must be used inside WebCallProvider");
  return context;
}

