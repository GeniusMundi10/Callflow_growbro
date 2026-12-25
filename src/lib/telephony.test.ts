import { describe, expect, it } from "vitest";
import { agentLabel, matchSharedPhoneAgent, mergeHistoricalRows, resolveOutboundAgentIdentity } from "./telephony";

const routes = [
  {
    id: "active-aarush-route",
    did_e164: "+911140000641",
    source_name: "AEO",
    agent_id: "aarush",
    agent_name: "Aarush Arora",
    agent_mobile: "9210000011",
    route_type: "mobile_bridge",
    delivery_mode: "web" as const,
    web_username: "Agent_Line_5",
    record_call: true,
    enabled: true,
    server_sync_status: "applied",
    updated_at: "2026-09-28T09:00:00Z",
  },
  {
    id: "retired-sandeep-route",
    did_e164: "+911140000644",
    source_name: "Legacy",
    agent_id: "sandeep",
    agent_name: "Sandeep",
    agent_mobile: "8500000131",
    route_type: "mobile_bridge",
    delivery_mode: "mobile" as const,
    web_username: "Agent_Line_5",
    record_call: true,
    enabled: true,
    server_sync_status: "applied",
    updated_at: "2026-09-28T09:00:00Z",
  },
];

const history = [
  {
    route_id: "historical-jatin-route",
    did_e164: "+911140000642",
    source_name: "Youtube Legal Reg",
    agent_id: "jatin",
    agent_name: "Jatin",
    agent_mobile: "9800000160",
    effective_from: "2026-09-26T05:42:20Z",
    effective_to: "2026-09-26T07:18:58Z",
    web_username: "Agent_Line_3",
  },
];

describe("resolveOutboundAgentIdentity", () => {
  it("maps an outbound CDR extension to the active browser route", () => {
    expect(resolveOutboundAgentIdentity({ channel: null, destination_channel: null, caller_name: null, extension: "205", did_e164: null }, routes)).toMatchObject({
      agent_name: "Aarush Arora",
      agent_number: "9210000011",
      web_username: "AGENT_LINE_5",
    });
  });

  it("uses the endpoint username from an outbound recording filename", () => {
    expect(resolveOutboundAgentIdentity({ channel: null, destination_channel: null, caller_name: "Agent_Line_5", extension: null, did_e164: null, filename: "outbound_20260928-143840_911140000644_919800000160_205_1790586520.155.wav" }, routes).agent_name).toBe("Aarush Arora");
  });

  it("keeps a historical outbound call with a retired browser endpoint on its original agent", () => {
    expect(resolveOutboundAgentIdentity({ channel: "PJSIP/Agent_Line_3-0000002b", destination_channel: null, caller_name: '"Agent_Line_3" <+911140000642>', extension: "203", did_e164: "+911140000642", started_at: "2026-09-26T06:24:56Z" }, routes, history)).toMatchObject({
      agent_name: "Jatin",
      agent_number: "9800000160",
      web_username: "AGENT_LINE_3",
    });
  });

  it("uses the DID route period when two routes share a SIP username", () => {
    expect(resolveOutboundAgentIdentity({ channel: "PJSIP/Agent_Line_5-0000002b", destination_channel: null, caller_name: null, extension: "205", did_e164: "+911140000644", started_at: "2026-09-29T12:00:00Z" }, routes, [
      {
        route_id: "historical-sandeep-route",
        did_e164: "+911140000644",
        source_name: "Legacy",
        agent_id: "sandeep",
        agent_name: "Sandeep",
        agent_mobile: "8500000131",
        effective_from: "2026-09-28T09:00:00Z",
        effective_to: null,
        web_username: "Agent_Line_5",
      },
    ])).toMatchObject({ agent_name: "Sandeep", agent_number: "8500000131" });
  });

  it("keeps the browser endpoint owner when the outbound DID is a different route", () => {
    expect(resolveOutboundAgentIdentity({ channel: "PJSIP/Agent_Line_4-0000002b", destination_channel: null, caller_name: null, extension: "204", did_e164: "+911140000643", started_at: "2026-09-29T12:00:00Z" }, routes, [
      {
        route_id: "historical-abhishek-route",
        did_e164: "+911140000640",
        source_name: "AEO",
        agent_id: "abhishek",
        agent_name: "Abhishek Verma",
        agent_mobile: "9210000015",
        effective_from: "2026-09-28T09:00:00Z",
        effective_to: null,
        web_username: "Agent_Line_4",
      },
      {
        route_id: "historical-deepak-route",
        did_e164: "+911140000643",
        source_name: "MDR Website",
        agent_id: "deepak",
        agent_name: "Deepak Prasad",
        agent_mobile: "9210000013",
        effective_from: "2026-09-28T09:00:00Z",
        effective_to: null,
        web_username: "Agent_Line_7",
      },
    ])).toMatchObject({ agent_name: "Abhishek Verma", agent_number: "9210000015" });
  });
});

describe("legacy mobile browser usernames", () => {
  it("prefers the actual historical web owner even when the outbound DID points at a legacy mobile route", () => {
    const periods = [
      { route_id: "legacy", did_e164: "+911140000646", source_name: "Legacy", agent_id: "bhavya", agent_name: "Bhavya", agent_mobile: "9000000000", effective_from: "1970-01-01", effective_to: null, web_username: "Agent_Line_7", delivery_mode: "mobile" as const },
      { route_id: "current", did_e164: "+911140000643", source_name: "Current", agent_id: "deepak", agent_name: "Deepak Prasad", agent_mobile: "9000000001", effective_from: "2026-09-26", effective_to: null, web_username: "Agent_Line_7", delivery_mode: "web" as const },
    ];
    expect(resolveOutboundAgentIdentity({ channel: "PJSIP/Agent_Line_7-abc", destination_channel: null, caller_name: null, extension: "207", did_e164: "+911140000646", started_at: "2026-10-08" }, routes, periods).agent_name).toBe("Deepak Prasad");
  });
});

describe("mergeHistoricalRows", () => {
  it("adds new rows while retaining historical rows missing from a bounded refresh", () => {
    expect(mergeHistoricalRows([{ id: "old" }, { id: "older" }], [{ id: "new" }, { id: "old" }])).toEqual([
      { id: "new" },
      { id: "old" },
      { id: "older" },
    ]);
  });

  it("updates an existing row in place without changing its list position", () => {
    expect(mergeHistoricalRows([{ id: "first", value: 1 }, { id: "second", value: 2 }], [{ id: "second", value: 3 }])).toEqual([
      { id: "first", value: 1 },
      { id: "second", value: 3 },
    ]);
  });
});

describe("agent on a shared phone", () => {
  const agents = [
    { full_name: "Aarush Arora", active: true, team: "sales" as const },
    { full_name: "Deepak Prasad", active: true, team: "sales" as const },
    { full_name: "Deepak Rao", active: true, team: "sales" as const },
    { full_name: "Old Hand", active: false, team: "sales" as const },
  ];
  it("matches a full name, or a first name only one person has", () => {
    expect(matchSharedPhoneAgent("Phone3", "aarush arora", agents)).toBe("Aarush Arora");
    expect(matchSharedPhoneAgent("Phone3", "Aarush", agents)).toBe("Aarush Arora");
  });
  it("stays with the phone when unsure, and never replaces a recorded person", () => {
    expect(matchSharedPhoneAgent("Phone3", "Deepak", agents)).toBeNull();
    expect(matchSharedPhoneAgent("Phone3", "Old Hand", agents)).toBeNull();
    expect(matchSharedPhoneAgent("Phone3", null, agents)).toBeNull();
    expect(matchSharedPhoneAgent("Deepak Rao", "Aarush Arora", agents)).toBeNull();
  });
  it("shows the person with the phone", () => {
    expect(agentLabel({ agent_name: "Phone3", matched_agent: "Aarush Arora" })).toBe("Aarush Arora (Phone3)");
    expect(agentLabel({ agent_name: "Phone3", matched_agent: null })).toBe("Phone3");
  });
});
