import { useMemo } from "react";
import { Mic } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { AudioPlayer } from "../../components/AudioPlayer";
import { formatDuration, timeAgo } from "../../components/ui";

export default function RecordingsPage() {
  const { user } = useAuth();
  const { callLogs } = useData();

  const recordings = useMemo(
    () =>
      callLogs.filter((c) => c.agentId === user?.id && c.recordingUrl),
    [callLogs, user?.id]
  );

  return (
    <DashboardLayout title="Call recordings">
      <p className="mb-5 text-sm text-slate-500">
        Playback for your completed calls, most recent first.
      </p>

      <div className="space-y-3">
        {recordings.map((c) => (
          <div
            key={c.id}
            className="rounded-2xl border border-slate-200 bg-white p-4"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-cobalt/10 text-cobalt">
                  <Mic size={14} />
                </span>
                <div>
                  <p className="text-sm font-medium text-ink">
                    {c.callerNumber}
                  </p>
                  <p className="text-xs text-slate-400">
                    {c.direction === "inbound" ? "Inbound" : "Outbound"} ·{" "}
                    {timeAgo(c.timestamp)} · {formatDuration(c.duration)}
                  </p>
                </div>
              </div>
            </div>
            <AudioPlayer src={c.recordingUrl!} />
          </div>
        ))}

        {recordings.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-white py-14 text-center text-sm text-slate-400">
            No recordings yet — completed calls will show up here.
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
