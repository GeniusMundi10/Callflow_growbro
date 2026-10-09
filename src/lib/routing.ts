export type PriorityInput = { agent_id: string; ring_seconds: number; enabled: boolean };

export function replacePrimaryAgent(agentId: string, current: PriorityInput[]): PriorityInput[] {
  const primary = current[0];
  return [{ agent_id: agentId, ring_seconds: primary?.ring_seconds ?? 15, enabled: true }, ...current.slice(1).filter((target) => target.agent_id !== agentId)];
}

export function normalizeWebsiteNumber(input: string): string | null {
  const digits = input.replace(/[\s()+-]/g, "");
  if (!digits) return null;
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[1-9]\d{9}$/.test(local)) throw new Error("Enter a valid 10-digit website number, optionally with +91.");
  return `+91${local}`;
}
