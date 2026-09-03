import type { CallStatus, Presence } from "../types";

export function Avatar({
  name,
  color,
  size = 36,
}: {
  name: string;
  color: string;
  size?: number;
}) {
  const initials = name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, backgroundColor: color, fontSize: size * 0.38 }}
    >
      {initials}
    </div>
  );
}

export function PresenceDot({ presence }: { presence: Presence }) {
  const map: Record<Presence, { color: string; label: string }> = {
    available: { color: "bg-accent", label: "Available" },
    on_call: { color: "bg-cobalt", label: "On call" },
    offline: { color: "bg-slate-300", label: "Offline" },
  };
  const { color, label } = map[presence];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
      <span
        className={`h-2 w-2 rounded-full ${color} ${
          presence === "on_call" ? "live-dot" : ""
        }`}
      />
      {label}
    </span>
  );
}

export function CallStatusBadge({ status }: { status: CallStatus }) {
  const map: Record<CallStatus, { bg: string; text: string; label: string }> = {
    ringing: { bg: "bg-amber-100", text: "text-amber-700", label: "Ringing" },
    ongoing: { bg: "bg-cobalt/10", text: "text-cobalt", label: "In progress" },
    answered: { bg: "bg-accent/15", text: "text-accent-dark", label: "Answered" },
    completed: { bg: "bg-accent/15", text: "text-accent-dark", label: "Completed" },
    missed: { bg: "bg-red-100", text: "text-red-600", label: "Missed" },
    failed: { bg: "bg-red-100", text: "text-red-600", label: "Failed" },
  };
  const s = map[status];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${s.bg} ${s.text}`}
    >
      {(status === "ringing" || status === "ongoing") && (
        <span className="h-1.5 w-1.5 rounded-full bg-current" />
      )}
      {s.label}
    </span>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{label}</p>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-ink">
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-slate-400">{sub}</p>}
    </div>
  );
}

export function formatDuration(seconds: number) {
  if (!seconds) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
