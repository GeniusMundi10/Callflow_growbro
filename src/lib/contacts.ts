import { cleanCallerName, type LiveCall } from "./telephony";

export function buildAgentContacts(calls: LiveCall[], agentName: string) {
  const contacts = new Map<string, { phone: string; name: string | null; calls: number; lastCall: string }>();
  for (const call of calls) {
    if (call.agent_name?.trim().toLowerCase() !== agentName.trim().toLowerCase()) continue;
    let digits = (call.caller_number ?? "").replace(/\D/g, "").replace(/^0+/, "");
    if (digits.length === 10) digits = `91${digits}`;
    if (!/^91\d{10}$/.test(digits)) continue;
    const phone = `+${digits}`;
    const time = call.started_at ?? call.created_at;
    const existing = contacts.get(phone);
    const name = cleanCallerName(call.client_name) ?? cleanCallerName(call.caller_name);
    if (!existing) contacts.set(phone, { phone, name, calls: 1, lastCall: time });
    else {
      existing.calls += 1;
      if (time > existing.lastCall) { existing.lastCall = time; existing.name = name ?? existing.name; }
      else if (!existing.name) existing.name = name;
    }
  }
  return [...contacts.values()].sort((left, right) => right.lastCall.localeCompare(left.lastCall));
}
