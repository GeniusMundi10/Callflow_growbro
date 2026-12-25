// CRM rows the browser reads and writes directly; the database rules decide who may.

export type StageKind = "open" | "paused" | "won" | "lost";
export interface PipelineStage { key: string; label: string; sort: number; kind: StageKind }

/** A row of telephony_clients: one per customer number per company, created by the first call or by hand. */
export interface Lead {
  id: string;
  phone_number: string;
  /** Last 10 digits; the same key as leadKey() in lib/leads.ts. */
  phone_key: string;
  display_name: string | null;
  company_name: string | null;
  email: string | null;
  source: string | null;
  stage_key: string;
  /** What the calls suggest. Shown as a suggestion; only a person moves the lead. */
  suggested_stage: string | null;
  stage_changed_at: string;
  value_paise: number | null;
  assigned_agent_id: string | null;
  next_follow_up_at: string | null;
  last_call_at: string | null;
  lost_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadActivity { id: string; client_id: string; kind: "note" | "stage" | "owner" | "task"; body: string; created_by: string | null; author: string | null; created_at: string }
export interface Task { id: string; client_id: string | null; agent_id: string; title: string; due_at: string; done_at: string | null; source: "manual" | "ai"; created_at: string }
