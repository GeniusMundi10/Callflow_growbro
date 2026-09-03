import { useMemo, useState } from "react";
import { Phone, PhoneCall, PhoneMissed, Timer } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { CallingModal } from "../../components/CallingModal";
import {
  CallStatusBadge,
  PresenceDot,
  StatCard,
  formatDuration,
  timeAgo,
} from "../../components/ui";

export default function AgentDashboard() {
  const { user } = useAuth();
  const { numbers, callLogs } = useData();
  const [dialNumber, setDialNumber] = useState("");
  const [calling, setCalling] = useState(false);

  const myNumber = numbers.find((n) => n.assignedAgentId === user?.id);
  const myCalls = useMemo(
    () => callLogs.filter((c) => c.agentId === user?.id),
    [callLogs, user?.id]
  );

  const stats = useMemo(() => {
    const missed = myCalls.filter((c) => c.status === "missed").length;
    const completed = myCalls.filter((c) => c.status === "completed");
    const avg = completed.length
      ? Math.round(
          completed.reduce((s, c) => s + c.duration, 0) / completed.length
        )
      : 0;
    return { total: myCalls.length, missed, avg };
  }, [myCalls]);

  if (!user) return null;

  return (
    <DashboardLayout title={`Welcome back, ${user.name.split(" ")[0]}`}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Your calls"
          value={stats.total}
          icon={<PhoneCall size={16} />}
        />
        <StatCard
          label="Missed"
          value={stats.missed}
          icon={<PhoneMissed size={16} />}
        />
        <StatCard
          label="Avg. duration"
          value={formatDuration(stats.avg)}
          icon={<Timer size={16} />}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
          <p className="text-xs font-medium text-slate-400">
            Your assigned number
          </p>
          <p className="mt-1 text-xl font-semibold text-ink">
            {myNumber ? myNumber.number : "Not assigned yet"}
          </p>
          {myNumber && (
            <p className="mt-1 text-xs text-slate-400">{myNumber.label}</p>
          )}
          <div className="mt-2">
            <PresenceDot presence={user.presence} />
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <p className="mb-2 text-xs font-medium text-slate-500">
              Make an outbound call
            </p>
            <div className="flex gap-2">
              <input
                value={dialNumber}
                onChange={(e) => setDialNumber(e.target.value)}
                placeholder="+91 98xxx xxxxx"
                className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <button
                onClick={() => dialNumber.trim() && setCalling(true)}
                disabled={!dialNumber.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-ink hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Phone size={15} /> Call
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3">
          <h3 className="mb-4 text-sm font-semibold text-ink">
            Recent calls
          </h3>
          <div className="divide-y divide-slate-100">
            {myCalls.slice(0, 6).map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-4 py-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">
                    {c.callerNumber}
                  </p>
                  <p className="text-xs text-slate-400">
                    {c.direction === "inbound" ? "Inbound" : "Outbound"} ·{" "}
                    {timeAgo(c.timestamp)}
                  </p>
                </div>
                <CallStatusBadge status={c.status} />
              </div>
            ))}
            {myCalls.length === 0 && (
              <p className="py-6 text-center text-sm text-slate-400">
                No calls yet.
              </p>
            )}
          </div>
        </div>
      </div>

      {calling && (
        <CallingModal
          agentId={user.id}
          number={dialNumber}
          onClose={() => {
            setCalling(false);
            setDialNumber("");
          }}
        />
      )}
    </DashboardLayout>
  );
}
