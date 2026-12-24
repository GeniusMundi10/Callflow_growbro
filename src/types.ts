import type { Workspace } from "./contracts/core";
/** Which area of the app opens: company owners, admins and managers use "admin"; the exact role is in workspace.role. */
export type Role = "admin" | "sales_agent" | "platform";

export type Presence = "available" | "on_call" | "offline";

export interface User {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  /** The key of their team (teams.key). Some teams get minutes instead of sales analysis. */
  team?: string;
  status: "active" | "inactive";
  presence: Presence;
  avatarColor: string;
  /** Company, role and switched-on modules, from my_context(). */
  workspace: Workspace;
  /** GrowBro staff who haven't entered their authenticator code in this session. */
  needsSecondStep?: boolean;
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
