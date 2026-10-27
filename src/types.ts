import type { Team } from "./lib/registration";
export type Role = "admin" | "sales_agent";

export type Presence = "available" | "on_call" | "offline";

export interface User {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  /** HR/Ops users keep role "sales_agent" (same desk) but get Minutes of Meeting instead of sales analysis. */
  team?: Team;
  status: "active" | "inactive";
  presence: Presence;
  avatarColor: string;
}

export type NumberType = "website" | "agent";

export interface PhoneNumber {
  id: string;
  number: string;
  label: string;
  type: NumberType;
  assignedAgentId?: string;
}

export type RoutingMode = "single" | "round_robin";

export interface RoutingRule {
  id: string;
  websiteNumberId: string;
  agentIds: string[];
  mode: RoutingMode;
  lastAssignedIndex: number;
}

export type CallStatus =
  | "ringing"
  | "ongoing"
  | "answered"
  | "missed"
  | "completed"
  | "failed";

export type CallDirection = "inbound" | "outbound";

export interface CallLog {
  id: string;
  agentId: string | null;
  agentName: string;
  callerNumber: string;
  websiteNumberId?: string;
  direction: CallDirection;
  timestamp: string; // ISO
  duration: number; // seconds
  status: CallStatus;
  recordingUrl?: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: "info" | "success" | "warning" | "error";
}
