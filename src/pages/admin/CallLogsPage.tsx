import { Fragment, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { AudioPlayer } from "../../components/AudioPlayer";
import {
  CallStatusBadge,
  formatDuration,
  timeAgo,
} from "../../components/ui";
import type { CallStatus } from "../../types";

const STATUS_FILTERS: (CallStatus | "all")[] = [
  "all",
  "completed",
  "missed",
  "ongoing",
  "ringing",
  "failed",
];

export default function CallLogsPage() {
  const { callLogs, agents } = useData();
  const [query, setQuery] = useState("");
  const [agentFilter, setAgentFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<CallStatus | "all">("all");
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return callLogs.filter((c) => {
      if (agentFilter !== "all" && c.agentId !== agentFilter) return false;
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (
        query &&
        !c.callerNumber.toLowerCase().includes(query.toLowerCase()) &&
        !c.agentName.toLowerCase().includes(query.toLowerCase())
      )
        return false;
      return true;
    });
  }, [callLogs, agentFilter, statusFilter, query]);

  return (
    <DashboardLayout title="Call logs">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by number or agent"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={agentFilter}
          onChange={(e) => setAgentFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
        >
          <option value="all">All agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as CallStatus | "all")
          }
          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm capitalize"
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {s === "all" ? "All statuses" : s}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-5 py-3 font-medium">Agent</th>
              <th className="px-5 py-3 font-medium">Number</th>
              <th className="px-5 py-3 font-medium">Direction</th>
              <th className="px-5 py-3 font-medium">Duration</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((c) => (
              <Fragment key={c.id}>
                <tr
                  onClick={() =>
                    setExpanded(expanded === c.id ? null : c.id)
                  }
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="px-5 py-3 font-medium text-ink">
                    {c.agentName}
                  </td>
                  <td className="px-5 py-3 text-slate-500">
                    {c.callerNumber}
                  </td>
                  <td className="px-5 py-3 capitalize text-slate-500">
                    {c.direction}
                  </td>
                  <td className="px-5 py-3 text-slate-500">
                    {formatDuration(c.duration)}
                  </td>
                  <td className="px-5 py-3">
                    <CallStatusBadge status={c.status} />
                  </td>
                  <td className="px-5 py-3 text-slate-400">
                    {timeAgo(c.timestamp)}
                  </td>
                </tr>
                {expanded === c.id && (
                  <tr>
                    <td colSpan={6} className="bg-slate-50/60 px-5 py-4">
                      {c.recordingUrl ? (
                        <div className="max-w-md">
                          <p className="mb-2 text-xs font-medium text-slate-500">
                            Call recording
                          </p>
                          <AudioPlayer src={c.recordingUrl} />
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          No recording available for this call.
                        </p>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={6}
                  className="px-5 py-10 text-center text-sm text-slate-400"
                >
                  No calls match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </DashboardLayout>
  );
}
