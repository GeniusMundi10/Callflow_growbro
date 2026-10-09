import { describe, expect, it } from "vitest";
import { buildAgentContacts } from "./contacts";
import type { LiveCall } from "./telephony";

describe("agent contacts", () => {
  it("merges normalized customer numbers across browser and mobile calls while excluding other agents", () => {
    const calls = [
      { agent_name: "Agent One", caller_number: "9876543210", client_name: "Customer", started_at: "2026-10-01", context: "mobile-import" },
      { agent_name: "Agent One", caller_number: "+919876543210", started_at: "2026-10-02", context: "elt-outbound-call" },
      { agent_name: "Agent Two", caller_number: "+919999999999", started_at: "2026-10-03" },
    ] as LiveCall[];
    expect(buildAgentContacts(calls, "Agent One")).toEqual([{ phone: "+919876543210", name: "Customer", calls: 2, lastCall: "2026-10-02" }]);
  });
});
