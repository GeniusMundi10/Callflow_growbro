import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Play,
  Plus,
  Repeat,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { useData } from "../../context/DataContext";
import { DashboardLayout } from "../../components/DashboardLayout";
import { Modal } from "../../components/Modal";
import { useToast } from "../../context/ToastContext";
import { Avatar } from "../../components/ui";

export default function NumbersPage() {
  const {
    numbers,
    agents,
    routingRules,
    callLogs,
    addNumber,
    removeNumber,
    assignAgentNumber,
    upsertRoutingRule,
    simulateInboundCall,
  } = useData();
  const { push } = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [newNumber, setNewNumber] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<"website" | "agent">("website");
  const [newAgentId, setNewAgentId] = useState("");

  const [editingRuleFor, setEditingRuleFor] = useState<string | null>(null);
  const [draftAgents, setDraftAgents] = useState<string[]>([]);
  const [draftMode, setDraftMode] = useState<"single" | "round_robin">(
    "round_robin"
  );
  const [testingNumberId, setTestingNumberId] = useState<string | null>(null);
  const [testCaller, setTestCaller] = useState("+91 98765 43210");
  const [testCallId, setTestCallId] = useState<string | null>(null);

  const websiteNumbers = numbers.filter((n) => n.type === "website");
  const agentNumbers = numbers.filter((n) => n.type === "agent");
  const testNumber = numbers.find((n) => n.id === testingNumberId);
  const testRule = routingRules.find(
    (rule) => rule.websiteNumberId === testingNumberId
  );
  const testCall = callLogs.find((call) => call.id === testCallId);

  const openRouteTester = (numberId: string) => {
    setTestingNumberId(numberId);
    setTestCallId(null);
    setTestCaller("+91 98765 43210");
  };

  const runRouteTest = () => {
    if (!testingNumberId || !testCaller.trim()) return;
    setTestCallId(simulateInboundCall(testingNumberId, testCaller.trim()));
  };

  const openRuleEditor = (numberId: string) => {
    const rule = routingRules.find((r) => r.websiteNumberId === numberId);
    setDraftAgents(rule?.agentIds ?? []);
    setDraftMode(rule?.mode ?? "round_robin");
    setEditingRuleFor(numberId);
  };

  const saveRule = () => {
    if (!editingRuleFor) return;
    upsertRoutingRule(editingRuleFor, draftAgents, draftMode);
    push({
      title: "Routing updated",
      description: "New calls to this number will follow the updated rule.",
      variant: "success",
    });
    setEditingRuleFor(null);
  };

  const handleAddNumber = () => {
    if (!newNumber.trim() || !newLabel.trim()) return;
    addNumber(
      newNumber.trim(),
      newLabel.trim(),
      newType,
      newType === "agent" ? newAgentId || undefined : undefined
    );
    push({ title: "Number added", variant: "success" });
    setNewNumber("");
    setNewLabel("");
    setNewAgentId("");
    setNewType("website");
    setAddOpen(false);
  };

  return (
    <DashboardLayout title="Numbers & routing">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">
          Route website numbers to sales agents, and manage each agent's
          direct line.
        </p>
        <button
          onClick={() => setAddOpen(true)}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm font-medium text-white hover:bg-navy-800"
        >
          <Plus size={15} /> Add number
        </button>
      </div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-ink">Website numbers</h3>
          <p className="text-xs text-slate-400">
            Inbound numbers used on the site or ad campaigns
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {websiteNumbers.map((n) => {
            const rule = routingRules.find((r) => r.websiteNumberId === n.id);
            return (
              <div
                key={n.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium text-ink">{n.number}</p>
                  <p className="text-xs text-slate-400">{n.label}</p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex -space-x-2">
                    {(rule?.agentIds ?? []).map((id) => {
                      const a = agents.find((ag) => ag.id === id);
                      if (!a) return null;
                      return (
                        <div key={id} className="ring-2 ring-white rounded-full">
                          <Avatar name={a.name} color={a.avatarColor} size={28} />
                        </div>
                      );
                    })}
                    {(!rule || rule.agentIds.length === 0) && (
                      <span className="text-xs text-slate-400">
                        No agents assigned
                      </span>
                    )}
                  </div>
                  {rule && rule.mode === "round_robin" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-500">
                      <Repeat size={11} /> round robin
                    </span>
                  )}
                  <button
                    onClick={() => openRuleEditor(n.id)}
                    className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Edit routing
                  </button>
                  <button
                    onClick={() => openRouteTester(n.id)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-ink hover:bg-accent-dark"
                  >
                    <Play size={12} /> Test route
                  </button>
                  <button
                    onClick={() => removeNumber(n.id)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500"
                    aria-label="Remove number"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
          {websiteNumbers.length === 0 && (
            <p className="px-5 py-6 text-sm text-slate-400">
              No website numbers yet.
            </p>
          )}
        </div>
      </div>

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-ink">Agent numbers</h3>
          <p className="text-xs text-slate-400">
            Direct lines used for outbound and assigned inbound calls
          </p>
        </div>
        <div className="divide-y divide-slate-100">
          {agentNumbers.map((n) => (
            <div
              key={n.id}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm font-medium text-ink">{n.number}</p>
                <p className="text-xs text-slate-400">{n.label}</p>
              </div>
              <div className="flex items-center gap-3">
                <select
                  value={n.assignedAgentId ?? ""}
                  onChange={(e) =>
                    assignAgentNumber(n.id, e.target.value || undefined)
                  }
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-ink"
                >
                  <option value="">Unassigned</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => removeNumber(n.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-500"
                  aria-label="Remove number"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
          {agentNumbers.length === 0 && (
            <p className="px-5 py-6 text-sm text-slate-400">
              No agent numbers yet.
            </p>
          )}
        </div>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add number">
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Phone number
            </label>
            <input
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder="+91 80 4718 2204"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Label
            </label>
            <input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Facebook Ads campaign"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Type
            </label>
            <div className="flex gap-2">
              {(["website", "agent"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setNewType(t)}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm capitalize ${
                    newType === t
                      ? "border-ink bg-ink text-white"
                      : "border-slate-200 text-slate-600"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {newType === "agent" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                Assign to sales agent
              </label>
              <select
                value={newAgentId}
                onChange={(e) => setNewAgentId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-ink"
              >
                <option value="">Unassigned</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            onClick={handleAddNumber}
            className="mt-2 w-full rounded-lg bg-ink py-2.5 text-sm font-medium text-white hover:bg-navy-800"
          >
            Add number
          </button>
        </div>
      </Modal>

      <Modal
        open={!!editingRuleFor}
        onClose={() => setEditingRuleFor(null)}
        title="Edit routing rule"
      >
        <div className="space-y-4">
          <div>
            <label className="mb-2 block text-xs font-medium text-slate-500">
              Route to agent(s)
            </label>
            <div className="space-y-2">
              {agents.map((a) => (
                <label
                  key={a.id}
                  className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2"
                >
                  <input
                    type="checkbox"
                    checked={draftAgents.includes(a.id)}
                    onChange={(e) =>
                      setDraftAgents((prev) =>
                        e.target.checked
                          ? [...prev, a.id]
                          : prev.filter((id) => id !== a.id)
                      )
                    }
                  />
                  <Avatar name={a.name} color={a.avatarColor} size={26} />
                  <span className="text-sm text-ink">{a.name}</span>
                  {a.status === "inactive" && (
                    <span className="ml-auto text-xs text-slate-400">
                      inactive
                    </span>
                  )}
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-medium text-slate-500">
              Mode
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => setDraftMode("round_robin")}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm ${
                  draftMode === "round_robin"
                    ? "border-ink bg-ink text-white"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                Round robin
              </button>
              <button
                onClick={() => setDraftMode("single")}
                className={`flex-1 rounded-lg border px-3 py-2 text-sm ${
                  draftMode === "single"
                    ? "border-ink bg-ink text-white"
                    : "border-slate-200 text-slate-600"
                }`}
              >
                First available
              </button>
            </div>
          </div>

          <button
            onClick={saveRule}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink py-2.5 text-sm font-medium text-white hover:bg-navy-800"
          >
            <UserIcon size={15} /> Save routing rule
          </button>
        </div>
      </Modal>

      <Modal
        open={!!testingNumberId}
        onClose={() => setTestingNumberId(null)}
        title="Test inbound routing"
      >
        <div className="space-y-5">
          <div className="rounded-xl bg-slate-50 p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Incoming on
            </p>
            <p className="mt-1 font-semibold text-ink">
              {testNumber?.number}
            </p>
            <p className="text-xs text-slate-500">{testNumber?.label}</p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              Simulated caller number
            </label>
            <input
              value={testCaller}
              onChange={(event) => setTestCaller(event.target.value)}
              disabled={!!testCallId}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-2">
            {[
              ["Call received", !!testCallId],
              ["Routing rule evaluated", !!testCallId && !!testRule],
              [
                "Agent selected",
                !!testCall?.agentId && testCall.status !== "missed",
              ],
              [
                "Call outcome",
                !!testCall && ["completed", "missed"].includes(testCall.status),
              ],
            ].map(([label, complete], index) => (
              <div
                key={String(label)}
                className="flex items-center gap-3 rounded-lg border border-slate-100 px-3 py-2.5"
              >
                {complete ? (
                  <CheckCircle2 size={17} className="text-emerald-500" />
                ) : (
                  <span className="flex h-[17px] w-[17px] items-center justify-center rounded-full border border-slate-300 text-[10px] text-slate-400">
                    {index + 1}
                  </span>
                )}
                <span className="text-sm text-ink">{label}</span>
                {index === 1 && testRule && (
                  <span className="ml-auto text-xs text-slate-400">
                    {testRule.mode === "round_robin"
                      ? "Round robin"
                      : "First available"}
                  </span>
                )}
                {index === 2 && testCall?.agentName && (
                  <span className="ml-auto text-xs text-slate-400">
                    {testCall.agentName}
                  </span>
                )}
              </div>
            ))}
          </div>

          {testCall?.status === "missed" && (
            <p className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
              <AlertCircle size={15} /> No available route completed this call.
            </p>
          )}

          <button
            onClick={runRouteTest}
            disabled={!testCaller.trim() || !!testCallId}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink py-2.5 text-sm font-medium text-white hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={15} />
            {testCallId ? "Route test running" : "Run routing test"}
          </button>
        </div>
      </Modal>
    </DashboardLayout>
  );
}
