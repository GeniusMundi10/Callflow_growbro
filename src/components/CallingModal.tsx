import { useEffect, useRef, useState } from "react";
import { Phone, PhoneOff } from "lucide-react";
import { useData } from "../context/DataContext";
import { useToast } from "../context/ToastContext";
import { randomRecording } from "../data/mockData";
import { formatDuration } from "./ui";

type Phase = "dialing" | "ringing" | "connected" | "ended" | "no-answer";

export function CallingModal({
  agentId,
  number,
  onClose,
}: {
  agentId: string;
  number: string;
  onClose: () => void;
}) {
  const { placeOutboundCall, updateCallLog, setAgentPresence } = useData();
  const { push } = useToast();
  const [phase, setPhase] = useState<Phase>("dialing");
  const [seconds, setSeconds] = useState(0);
  const callIdRef = useRef<string | null>(null);
  const tickRef = useRef<number | null>(null);

  useEffect(() => {
    callIdRef.current = placeOutboundCall(agentId, number);

    const t1 = window.setTimeout(() => setPhase("ringing"), 1200);
    const t2 = window.setTimeout(() => {
      const connected = Math.random() < 0.85;
      if (!connected) {
        setPhase("no-answer");
        if (callIdRef.current) {
          updateCallLog(callIdRef.current, { status: "missed" });
        }
        push({
          title: "No answer",
          description: `${number} didn't pick up`,
          variant: "warning",
        });
        return;
      }
      setPhase("connected");
      setAgentPresence(agentId, "on_call");
      if (callIdRef.current) {
        updateCallLog(callIdRef.current, { status: "ongoing" });
      }
      tickRef.current = window.setInterval(() => {
        setSeconds((s) => s + 1);
      }, 1000);
    }, 3200);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      if (tickRef.current) window.clearInterval(tickRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hangUp = () => {
    if (tickRef.current) window.clearInterval(tickRef.current);
    setAgentPresence(agentId, "available");
    if (callIdRef.current) {
      updateCallLog(callIdRef.current, {
        status: "completed",
        duration: seconds,
        recordingUrl: randomRecording(),
      });
    }
    setPhase("ended");
    push({
      title: "Call ended",
      description: `Duration ${formatDuration(seconds)}`,
      variant: "success",
    });
    window.setTimeout(onClose, 900);
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-navy-950/60 p-4">
      <div className="w-full max-w-sm rounded-3xl bg-panel p-8 text-center shadow-2xl">
        <div
          className={`mx-auto flex h-20 w-20 items-center justify-center rounded-full ${
            phase === "connected"
              ? "bg-accent/15 text-accent-dark"
              : phase === "no-answer"
              ? "bg-danger-soft text-danger"
              : "bg-cobalt/10 text-brand"
          }`}
        >
          <Phone
            size={30}
            className={
              phase === "dialing" || phase === "ringing"
                ? "animate-pulse"
                : ""
            }
          />
        </div>

        <p className="mt-5 text-lg font-semibold text-primary">{number}</p>
        <p className="mt-1 text-sm text-secondary">
          {phase === "dialing" && "Dialing…"}
          {phase === "ringing" && "Ringing…"}
          {phase === "connected" && `Connected · ${formatDuration(seconds)}`}
          {phase === "no-answer" && "No answer"}
          {phase === "ended" && "Call ended"}
        </p>

        {phase === "connected" ? (
          <button
            onClick={hangUp}
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-red-500 px-6 py-3 text-sm font-medium text-white hover:bg-red-600"
          >
            <PhoneOff size={16} /> Hang up
          </button>
        ) : phase === "no-answer" || phase === "ended" ? (
          <button
            onClick={onClose}
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-action px-6 py-3 text-sm font-medium text-white hover:bg-navy-800"
          >
            Close
          </button>
        ) : (
          <button
            onClick={() => {
              if (tickRef.current) window.clearInterval(tickRef.current);
              if (callIdRef.current) {
                updateCallLog(callIdRef.current, { status: "failed" });
              }
              onClose();
            }}
            className="mt-8 inline-flex items-center gap-2 rounded-full border border-line px-6 py-3 text-sm font-medium text-secondary hover:bg-subtle"
          >
            <PhoneOff size={16} /> Cancel
          </button>
        )}
      </div>
    </div>
  );
}
