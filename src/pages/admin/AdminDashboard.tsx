import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PhoneCall, PhoneMissed, Timer, Users } from "lucide-react";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import {
  Avatar,
  CallStatusBadge,
  PresenceDot,
  StatCard,
  formatDuration,
  timeAgo,
} from "../../components/ui";

export default function AdminDashboard() {
  const { callLogs, agents, numbers } = useData();

  const stats = useMemo(() => {
    const total = callLogs.length;
    const missed = callLogs.filter((c) => c.status === "missed").length;
    const completed = callLogs.filter((c) => c.status === "completed");
    const avgDuration = completed.length
      ? Math.round(
          completed.reduce((sum, c) => sum + c.duration, 0) / completed.length
        )
      : 0;
    const activeAgents = agents.filter((a) => a.presence !== "offline").length;
    return { total, missed, avgDuration, activeAgents };
  }, [callLogs, agents]);

  const chartData = useMemo(() => {
    return agents.map((a) => ({
      name: a.name.split(" ")[0],
      calls: callLogs.filter((c) => c.agentId === a.id).length,
      missed: callLogs.filter(
        (c) => c.agentId === a.id && c.status === "missed"
      ).length,
    }));
  }, [agents, callLogs]);

  const liveCalls = callLogs.filter(
    (c) => c.status === "ringing" || c.status === "ongoing"
  );

  return (
    <DashboardLayout title="Overview">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total calls"
          value={stats.total}
          sub="across all agents"
          icon={<PhoneCall size={16} />}
        />
        <StatCard
          label="Missed calls"
          value={stats.missed}
          sub={`${
            stats.total ? Math.round((stats.missed / stats.total) * 100) : 0
          }% of total`}
          icon={<PhoneMissed size={16} />}
        />
        <StatCard
          label="Avg. call duration"
          value={formatDuration(stats.avgDuration)}
          sub="completed calls"
          icon={<Timer size={16} />}
        />
        <StatCard
          label="Agents online"
          value={`${stats.activeAgents} / ${agents.length}`}
          sub={`${numbers.length} numbers configured`}
          icon={<Users size={16} />}
        />
      </div>

      {liveCalls.length > 0 && (
        <div className="mt-6 rounded-2xl border border-cobalt/20 bg-cobalt/5 p-5">
          <p className="mb-3 flex items-center gap-2 text-sm font-medium text-cobalt">
            <span className="h-2 w-2 rounded-full bg-cobalt live-dot" />
            Live now
          </p>
          <div className="space-y-2">
            {liveCalls.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl bg-white px-4 py-2.5"
              >
                <div className="text-sm text-ink">
                  <span className="font-medium">{c.agentName}</span>{" "}
                  <span className="text-slate-400">·</span> {c.callerNumber}
                </div>
                <CallStatusBadge status={c.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-3">
          <h3 className="mb-4 text-sm font-semibold text-ink">
            Calls per agent
          </h3>
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F5" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 12, fill: "#94A3B8" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 12, fill: "#94A3B8" }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: "#F6F7FB" }}
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid #E5E7EB",
                  fontSize: 12,
                }}
              />
              <Bar dataKey="calls" fill="#4E6BFF" radius={[6, 6, 0, 0]} />
              <Bar dataKey="missed" fill="#F45B69" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-2">
          <h3 className="mb-4 text-sm font-semibold text-ink">
            Agent presence
          </h3>
          <div className="space-y-3">
            {agents.map((a) => (
              <div key={a.id} className="flex items-center gap-3">
                <Avatar name={a.name} color={a.avatarColor} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">
                    {a.name}
                  </p>
                  <PresenceDot presence={a.presence} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="mb-4 text-sm font-semibold text-ink">
          Recent call activity
        </h3>
        <div className="divide-y divide-slate-100">
          {callLogs.slice(0, 6).map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">
                  {c.agentName} <span className="text-slate-400">·</span>{" "}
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
        </div>
      </div>
    </DashboardLayout>
  );
}
