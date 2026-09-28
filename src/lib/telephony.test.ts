import { describe, expect, it } from "vitest";
import { resolveOutboundAgentIdentity } from "./telephony";

const routes = [
  {
    id: "active-saiansh-route",
    did_e164: "+911144454641",
    source_name: "AEO",
    agent_id: "saiansh",
    agent_name: "Saiansh Arora",
    agent_mobile: "9218182011",
    route_type: "mobile_bridge",
    delivery_mode: "web" as const,
    web_username: "ETL_Corb_5",
    record_call: true,
    enabled: true,
    server_sync_status: "applied",
    updated_at: "2026-09-28T09:00:00Z",
  },
  {
    id: "retired-sandeep-route",
    did_e164: "+911144454644",
    source_name: "Legacy",
    agent_id: "sandeep",
    agent_name: "Sandeep",
    agent_mobile: "8585912731",
    route_type: "mobile_bridge",
    delivery_mode: "mobile" as const,
    web_username: "ETL_Corb_5",
    record_call: true,
    enabled: true,
    server_sync_status: "applied",
    updated_at: "2026-09-28T09:00:00Z",
  },
];

describe("resolveOutboundAgentIdentity", () => {
  it("maps an outbound CDR extension to the active browser route", () => {
    expect(resolveOutboundAgentIdentity({ channel: null, destination_channel: null, caller_name: null, extension: "205" }, routes)).toMatchObject({
      agent_name: "Saiansh Arora",
      agent_number: "9218182011",
      web_username: "ETL_CORB_5",
    });
  });

  it("uses the endpoint username from an outbound recording filename", () => {
    expect(resolveOutboundAgentIdentity({ channel: null, destination_channel: null, caller_name: "ETL_Corb_5", extension: null, filename: "outbound_20260928-143840_911144454644_919899567160_205_1790586520.155.wav" }, routes).agent_name).toBe("Saiansh Arora");
  });
});
