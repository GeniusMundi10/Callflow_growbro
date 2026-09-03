import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import {
  CallStatusBadge,
  formatDuration,
  timeAgo,
} from "../../components/ui";

export default function MyCallsPage() {
  const { user } = useAuth();
  const { callLogs } = useData();
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState<"all" | "inbound" | "outbound">(
    "all"
  );

  const myCalls = useMemo(
    () =>
      callLogs
        .filter((c) => c.agentId === user?.id)
        .filter((c) =>
          query ? c.callerNumber.toLowerCase().includes(query.toLowerCase()) : true
        )
        .filter((c) => (direction === "all" ? true : c.direction === direction)),
    [callLogs, user?.id, query, direction]
  );

  return (
    <DashboardLayout title="My calls">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by number"
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex gap-2">
          {(["all", "inbound", "outbound"] as const).map((d) => (
            <button
              key={d}
              onClick={() => setDirection(d)}
              className={`rounded-lg border px-3 py-2 text-sm capitalize ${
                direction === d
                  ? "border-ink bg-ink text-white"
                  : "border-slate-200 bg-white text-slate-600"
              }`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-100 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-5 py-3 font-medium">Number</th>
              <th className="px-5 py-3 font-medium">Direction</th>
              <th className="px-5 py-3 font-medium">Duration</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {myCalls.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 font-medium text-ink">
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
            ))}
            {myCalls.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-5 py-10 text-center text-sm text-slate-400"
                >
                  No calls match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </DashboardLayout>
  );
}
