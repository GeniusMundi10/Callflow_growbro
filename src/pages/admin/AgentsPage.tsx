import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Modal } from "../../components/Modal";
import { useToast } from "../../context/ToastContext";
import { Avatar, PresenceDot } from "../../components/ui";

export default function AgentsPage() {
  const { agents, numbers, callLogs, addAgent, removeAgent, setAgentStatus } =
    useData();
  const { push } = useToast();

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");

  const handleAdd = () => {
    if (!name.trim() || !email.trim()) return;
    addAgent(name.trim(), email.trim());
    push({ title: "Agent added", description: name, variant: "success" });
    setName("");
    setEmail("");
    setOpen(false);
  };

  return (
    <DashboardLayout title="Sales agents">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">
          {agents.length} agent{agents.length !== 1 ? "s" : ""} on the team
        </p>
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-navy-800"
        >
          <Plus size={15} /> Add agent
        </button>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {agents.map((a) => {
          const number = numbers.find((n) => n.assignedAgentId === a.id);
          const agentCalls = callLogs.filter((c) => c.agentId === a.id);
          return (
            <div
              key={a.id}
              className="rounded-2xl border border-slate-200 bg-white p-5"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <Avatar name={a.name} color={a.avatarColor} size={40} />
                  <div>
                    <p className="text-sm font-medium text-ink">{a.name}</p>
                    <p className="text-xs text-slate-400">{a.email}</p>
                  </div>
                </div>
                <button
                  onClick={() => removeAgent(a.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500"
                  aria-label="Remove agent"
                >
                  <Trash2 size={15} />
                </button>
              </div>

              <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                <PresenceDot presence={a.presence} />
                <span>{number ? number.number : "No number assigned"}</span>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                <div className="rounded-lg bg-slate-50 py-2">
                  <p className="text-sm font-semibold text-ink">
                    {agentCalls.length}
                  </p>
                  <p className="text-[11px] text-slate-400">Total calls</p>
                </div>
                <div className="rounded-lg bg-slate-50 py-2">
                  <p className="text-sm font-semibold text-ink">
                    {agentCalls.filter((c) => c.status === "missed").length}
                  </p>
                  <p className="text-[11px] text-slate-400">Missed</p>
                </div>
              </div>

              <button
                onClick={() =>
                  setAgentStatus(
                    a.id,
                    a.status === "active" ? "inactive" : "active"
                  )
                }
                className={`mt-4 w-full rounded-lg py-2 text-xs font-medium ${
                  a.status === "active"
                    ? "bg-red-50 text-red-600 hover:bg-red-100"
                    : "bg-accent/15 text-accent-dark hover:bg-accent/25"
                }`}
              >
                {a.status === "active" ? "Deactivate" : "Reactivate"}
              </button>
            </div>
          );
        })}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add sales agent">
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Full name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rohan Gupta"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Email
            </label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="rohan@mukku.ai"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleAdd}
            className="mt-2 w-full rounded-lg bg-ink py-2.5 text-sm font-medium text-white hover:bg-navy-800"
          >
            Add agent
          </button>
        </div>
      </Modal>
    </DashboardLayout>
  );
}
