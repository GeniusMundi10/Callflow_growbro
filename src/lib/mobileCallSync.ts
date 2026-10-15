import { Capacitor, registerPlugin } from "@capacitor/core";

export type MobileCall = {
  external_id: string;
  remote_number: string | null;
  remote_name: string | null;
  started_at_ms: number;
  duration_seconds: number;
  direction: "incoming" | "outgoing";
  call_type: "answered" | "missed" | "rejected";
};

export type MobileRecordingFile = {
  uri: string;
  filename: string;
  size_bytes: number;
  modified_at_ms: number;
  content_type: string;
};

export type SetupStatus = {
  micGranted: boolean;
  callLogGranted: boolean;
  notificationsGranted: boolean;
  recordingFolderSelected: boolean;
  batteryExempt: boolean;
  tokenSaved: boolean;
  syncAll: boolean;
  agentId: string;
  lastRunMs: number;
  lastSummary: string;
  lastError: string;
};

export type PermissionGroup = "microphone" | "callLog" | "notifications";

type MobileCallSyncPlugin = {
  getSetupStatus(): Promise<SetupStatus>;
  requestGroup(options: { group: PermissionGroup }): Promise<SetupStatus>;
  requestBatteryExemption(): Promise<SetupStatus>;
  saveSyncConfig(options: { deviceToken: string; expiresAtMs: number; apiBase?: string; agentId: string }): Promise<SetupStatus>;
  clearSyncConfig(): Promise<SetupStatus>;
  startBackgroundSync(): Promise<SetupStatus>;
  syncNow(): Promise<SetupStatus>;
  getStatus(): Promise<{ callLogGranted: boolean; recordingFolderSelected: boolean; recordingFolderUri?: string; platform: string }>;
  requestPermissions(): Promise<{ callLogGranted: boolean; recordingFolderSelected: boolean }>;
  pickRecordingFolder(): Promise<{ recordingFolderSelected: boolean; recordingFolderUri: string }>;
  clearRecordingFolder(): Promise<void>;
  getCallLog(options?: { limit?: number }): Promise<{ calls: MobileCall[] }>;
  listRecordingFiles(options?: { limit?: number }): Promise<{ files: MobileRecordingFile[]; folderName?: string }>;
  readRecordingFile(options: { uri: string; size_bytes?: number }): Promise<{ base64: string; content_type: string }>;
};

export const mobileCallSync = registerPlugin<MobileCallSyncPlugin>("MobileCallSync");

export function isMobileCallSyncAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}
