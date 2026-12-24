import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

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

/** One call in the background worker's pipeline (docs/04-call-sync-lifecycle.md). Uploaded items linger ~30 s natively, then drop. */
export type SyncItem = {
  id: string;
  number: string;
  direction: "incoming" | "outgoing" | "";
  startedMs: number;
  durationSeconds: number;
  state: "queued" | "uploading" | "uploaded" | "failed";
  progress: number;
  error: string;
  retryAtMs: number;
};

export type SetupStatus = {
  /** The server this Android build talks to. */
  apiBase?: string;
  queue?: SyncItem[];
  uploadedTotal?: number;
  pbxTotal?: number;
  micGranted: boolean;
  callLogGranted: boolean;
  contactsGranted: boolean;
  /** Only present from app 1.9.7: WhatsApp call-notification access (gives the call direction and the number of an unsaved contact). */
  whatsappAccess?: boolean;
  notificationsGranted: boolean;
  recordingFolderSelected: boolean;
  batteryExempt: boolean;
  tokenSaved: boolean;
  syncAll: boolean;
  /** The company has no line yet and doesn't sync this phone's other calls. Missing in older app versions. */
  nothingToSync?: boolean;
  agentId: string;
  lastRunMs: number;
  lastSummary: string;
  lastError: string;
};

/** Embedded WhatsApp call recorder (android/recorder). `ready` = a WhatsApp call would be recorded right now. */
export type RecorderStatus = {
  supported: boolean;
  paired: boolean;
  daemonRunning: boolean;
  usbDebugging: boolean;
  loopbackArmed: boolean;
  whatsappEnabled: boolean;
  folderWritable: boolean;
  ready: boolean;
};

/** A phone contact the agent marked personal: its calls and recordings are never uploaded. The list lives on the phone only. */
export type PersonalContact = { name: string; numbers: string[] };

export type PermissionGroup = "microphone" | "callLog" | "contacts" | "notifications";

type MobileCallSyncPlugin = {
  getSetupStatus(): Promise<SetupStatus>;
  requestGroup(options: { group: PermissionGroup }): Promise<SetupStatus>;
  requestBatteryExemption(): Promise<SetupStatus>;
  openNotificationAccess(): Promise<SetupStatus>;
  saveSyncConfig(options: { deviceToken: string; expiresAtMs: number; apiBase?: string; agentId: string; agreedAllCalls: boolean }): Promise<SetupStatus>;
  clearSyncConfig(): Promise<SetupStatus>;
  startBackgroundSync(): Promise<SetupStatus>;
  syncNow(): Promise<SetupStatus>;
  getStatus(): Promise<{ callLogGranted: boolean; recordingFolderSelected: boolean; recordingFolderUri?: string; platform: string }>;
  requestPermissions(): Promise<{ callLogGranted: boolean; recordingFolderSelected: boolean }>;
  pickRecordingFolder(): Promise<{ recordingFolderSelected: boolean; recordingFolderUri: string }>;
  clearRecordingFolder(): Promise<void>;
  addListener(eventName: "syncChanged", listener: () => void): Promise<PluginListenerHandle>;
  getRecorderStatus(): Promise<RecorderStatus>;
  getRecorderLog(): Promise<{ log: string }>;
  startRecorderPairing(): Promise<void>;
  ensureRecorder(): Promise<RecorderStatus>;
  /** Personal contacts (phone only). Missing on older APKs: callers must handle the rejection and hide the feature. */
  getPersonalContacts(): Promise<{ contacts: PersonalContact[] }>;
  setPersonalContacts(options: { contacts: PersonalContact[] }): Promise<{ contacts: PersonalContact[] }>;
  listPhoneContacts(options?: { query?: string; limit?: number }): Promise<{ contacts: PersonalContact[] }>;
  getCallLog(options?: { limit?: number }): Promise<{ calls: MobileCall[] }>;
  listRecordingFiles(options?: { limit?: number }): Promise<{ files: MobileRecordingFile[]; folderName?: string }>;
  readRecordingFile(options: { uri: string; size_bytes?: number }): Promise<{ base64: string; content_type: string }>;
};

export const mobileCallSync = registerPlugin<MobileCallSyncPlugin>("MobileCallSync");

export function isMobileCallSyncAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}
