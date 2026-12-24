import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AddressBook, BatteryCharging, CheckCircle, Clock, CloudArrowUp, FolderOpen, ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { useAuth } from "../context/AuthContext";
import { agentIdOf, ensureBackgroundSync } from "../lib/mobileBackground";
import { isMobileCallSyncAvailable, mobileCallSync, type SetupStatus, type SyncItem } from "../lib/mobileCallSync";
import { Button, MonoLabel } from "../ledger/ui";
import { WhatsAppRecorderCard } from "./WhatsAppRecorderCard";
import { PersonalContactsCard } from "./PersonalContactsCard";
import { WhatsAppCallDetailsCard } from "./WhatsAppCallDetailsCard";

type SyncAction = "folder" | "sync" | "battery" | "contacts";

// Android-only section of the Calling desk (docs/04-call-sync-lifecycle.md). The native worker (SyncStore queue) reports each call's
// state, so the counters and rows are driven by real data. Polls fast while something is in flight, slowly otherwise.
export function MobileCallSyncPanel({ onSynced }: { onSynced?: () => void }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState<SyncAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastRun = useRef(0);
  const onSyncedRef = useRef(onSynced); // read through a ref so `refresh` keeps one identity and the polling effect below is not restarted on every parent render
  useEffect(() => { onSyncedRef.current = onSynced; });
  const fastUntil = useRef(0);

  const refresh = useCallback(async () => {
    if (!isMobileCallSyncAvailable()) return;
    try {
      const next = await mobileCallSync.getSetupStatus();
      setStatus(next);
      if (next.queue?.some((item) => item.state === "queued" || item.state === "uploading")) fastUntil.current = Date.now() + 4000;
      if (next.lastRunMs > lastRun.current) {
        if (lastRun.current > 0) onSyncedRef.current?.();
        lastRun.current = next.lastRunMs;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read sync status.");
    }
  }, []);

  useEffect(() => {
    if (!user || user.role !== "sales_agent" || !isMobileCallSyncAvailable()) return;
    void ensureBackgroundSync(agentIdOf(user)).then((next) => { if (next) setStatus(next); }).catch((err) => setError(err instanceof Error ? err.message : "Unable to enable background sync."));
    void refresh();
    // Reads local phone state only (no network): 1.5 s while a call is in flight so progress looks live, else every 15 s.
    let timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") await refresh();
      timer = window.setTimeout(() => void tick(), Date.now() < fastUntil.current ? 1500 : 15000);
    };
    const onVisible = () => { if (document.visibilityState === "visible") { window.clearTimeout(timer); void tick(); } };
    document.addEventListener("visibilitychange", onVisible);
    timer = window.setTimeout(() => void tick(), 1500);
    // The phone tells us the moment anything changes (queued, each upload progress step, uploaded): show it at once. Polling stays as the fallback.
    let pushed = 0;
    const handle = mobileCallSync.addListener("syncChanged", () => {
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(pushed);
      pushed = window.setTimeout(() => void refresh(), 80); // coalesce a burst of progress events
    });
    return () => { window.clearTimeout(timer); window.clearTimeout(pushed); document.removeEventListener("visibilitychange", onVisible); void handle.then((h) => h.remove()).catch(() => undefined); };
  }, [user, refresh]);

  if (!user || user.role !== "sales_agent" || !isMobileCallSyncAvailable()) return null;

  const run = async (kind: SyncAction) => {
    setBusy(kind);
    setError(null);
    if (kind === "sync") fastUntil.current = Date.now() + 20000;
    try {
      if (kind === "folder") await mobileCallSync.pickRecordingFolder();
      else if (kind === "battery") await mobileCallSync.requestBatteryExemption();
      else if (kind === "contacts") {
        const next = await mobileCallSync.requestGroup({ group: "contacts" });
        setStatus(next);
        if (!next.contactsGranted) setError("Contacts is still off. Turn it on in Settings > Apps > Callflow > Permissions so WhatsApp calls show the customer's number.");
      }
      else setStatus(await mobileCallSync.syncNow());
      await refresh();
    } catch (err) {
      if (!(err instanceof Error && /cancel/i.test(err.message))) setError(err instanceof Error ? err.message : "Action failed.");
    } finally {
      setBusy(null);
    }
  };

  return <>
    <SyncView status={status} busy={busy} error={error} onRun={(kind) => void run(kind)} />
    <WhatsAppRecorderCard onPickFolder={() => void run("folder")} />
    <WhatsAppCallDetailsCard />
    <PersonalContactsCard />
  </>;
}

// Every new call is shown as "queued" for a moment before it starts (the only presentational delay). After that the row shows what the phone reports:
// real upload progress, pushed live by the app (syncChanged), then "uploaded". Steps only move forward. Items already in the list when the screen
// opens, and failures, are shown as they are.
const STEP: SyncItem["state"][] = ["queued", "uploading", "uploaded"];
const HOLD_MS = { queued: 600, uploading: 0 } as const; // only "queued" is held (presentation); "uploading" always shows the phone's real progress

const NO_ITEMS: SyncItem[] = []; // one shared empty list: a fresh [] on every render would look like "the list changed" to the effects below

function useLifecycle(items: SyncItem[], ready: boolean): SyncItem[] {
  const shown = useRef(new Map<string, { state: SyncItem["state"]; since: number }>());
  const legacy = useRef<Set<string> | null>(null);
  const moving = useRef(false);
  const [version, tick] = useReducer((n: number) => n + 1, 0);
  if (ready && legacy.current === null) legacy.current = new Set(items.map((item) => item.id));
  // Memoised: the result must keep its identity until the phone's list changes or a step is due. A new array on every render re-ran useSyncRows' effect,
  // which re-rendered, which built another array: an endless render loop that froze the whole screen (taps did nothing).
  const out = useMemo(() => {
    const now = Date.now();
    let busy = false;
    // A call that was already uploaded when the screen opened is history (the phone keeps it ~30 s): never replay its animation, just leave it out.
    const visible = items.filter((item) => !(item.state === "uploaded" && legacy.current?.has(item.id)));
    const result = visible.map((item) => {
      if (item.state === "failed" || legacy.current?.has(item.id) || !ready) { shown.current.delete(item.id); return item; }
      let s = shown.current.get(item.id);
      if (!s) { s = { state: "queued", since: now }; shown.current.set(item.id, s); }
      const target = STEP.indexOf(item.state);
      let at = STEP.indexOf(s.state);
      while (at < target && now - s.since >= HOLD_MS[s.state as "queued" | "uploading"]) { at++; s = { state: STEP[at], since: s.since + HOLD_MS[s.state as "queued" | "uploading"] }; shown.current.set(item.id, s); }
      if (at < target) busy = true;
      const progress = s.state === "queued" ? 0 : s.state === "uploaded" ? 100 : item.progress; // real progress, never invented
      return s.state === item.state ? item : { ...item, state: s.state, progress };
    });
    moving.current = busy;
    return result;
    // `version` is the clock: it advances while a step is waiting to be shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, ready, version]);
  useEffect(() => { if (!moving.current) return; const timer = window.setTimeout(tick, 150); return () => window.clearTimeout(timer); }, [out]);
  return out;
}

type Row = { item: SyncItem; leaving: boolean };
const LINGER_MS = 1200; // uploaded rows stay green this long, then collapse over the same time (docs/04)

// Keeps rows on screen through their exit: an uploaded item turns green, waits LINGER_MS, collapses, then is removed.
function useSyncRows(items: SyncItem[]) {
  const store = useRef(new Map<string, Row>());
  const finished = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  const [, bump] = useReducer((n: number) => n + 1, 0);

  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  useEffect(() => {
    const rows = store.current;
    const after = (ms: number, fn: () => void) => { const t = window.setTimeout(() => { timers.current.delete(t); fn(); bump(); }, ms); timers.current.add(t); };
    const retire = (id: string, wait: number) => after(wait, () => {
      const row = rows.get(id);
      if (!row) return;
      rows.set(id, { ...row, leaving: true });
      after(LINGER_MS + 50, () => { rows.delete(id); });
    });
    const present = new Set(items.map((item) => item.id));
    for (const item of items) {
      const row = rows.get(item.id);
      if (item.state === "uploaded") {
        if (!finished.current.has(item.id)) { finished.current.add(item.id); retire(item.id, LINGER_MS); rows.set(item.id, { item, leaving: false }); }
        else if (row && !row.leaving) rows.set(item.id, { item, leaving: false }); // never bring back a row that already left
      } else if (!finished.current.has(item.id)) {
        rows.set(item.id, { item, leaving: false });
      }
    }
    for (const [id, row] of rows) {
      if (!present.has(id) && !row.leaving && !finished.current.has(id)) { finished.current.add(id); retire(id, 0); } // dropped natively (e.g. already on PBX)
    }
    for (const id of finished.current) if (!present.has(id) && !rows.has(id)) finished.current.delete(id);
    bump();
  }, [items]);

  const rank = { uploading: 0, uploaded: 0, queued: 1, failed: 2 } as const;
  return [...store.current.values()].sort((a, b) => rank[a.item.state] - rank[b.item.state] || a.item.startedMs - b.item.startedMs);
}

function fmtNumber(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (!raw) return "Unknown number";
  if (raw.startsWith("+91") && digits.length === 12) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return raw;
}

function fmtMeta(item: SyncItem, now: number) {
  const dir = item.direction === "outgoing" ? "Outgoing" : item.direction === "incoming" ? "Incoming" : "Call";
  const sec = Math.max(0, Math.round(item.durationSeconds));
  const mins = Math.floor((now - item.startedMs) / 60000);
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.floor(mins / 60)} hr ago` : `${Math.floor(mins / 1440)} d ago`;
  return `${dir} · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} · ${ago}`;
}

function retryCopy(item: SyncItem, now: number) {
  const reason = item.error ? item.error.replace(/\.$/, "") : "upload did not complete";
  const mins = Math.ceil((item.retryAtMs - now) / 60000);
  return `Upload failed · ${reason}. ${item.retryAtMs > now ? `Retries automatically in ${Math.max(1, mins)} min.` : "Retries on the next sync."}`;
}

function Counter({ value, color, label, pop }: { value: number; color: string; label: string; pop?: boolean }) {
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  const grew = !!pop && mounted.current; // key={value} remounts the digit on every change, replaying the pop once (not on first paint)
  return <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3, padding: "10px 0 10px 12px", borderLeft: "1px solid var(--hairline)" }}>
    <span style={{ display: "grid", fontSize: 18, fontWeight: 500, fontFamily: "var(--font-mono)", color }}><span key={value} className={grew ? "lg-pop" : undefined} style={{ gridArea: "1/1", transformOrigin: "0 60%" }}>{value}</span></span>
    <span style={{ fontSize: 11.5, color: "var(--l-muted)" }}>{label}</span>
  </div>;
}

function SyncRow({ row, now, onRetry }: { row: Row; now: number; onRetry: () => void }) {
  const { item } = row;
  const failed = item.state === "failed";
  const label = (on: boolean) => ({ gridArea: "1/1", justifySelf: "end", display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 500, opacity: on ? 1 : 0 } as const);
  return <div className={`lg-syncrow${row.leaving ? " leaving" : ""}`}>
    <div style={{ display: "flex", flexDirection: "column", gap: 9, padding: "13px 0", borderBottom: "1px solid var(--hairline)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 13.5, fontWeight: 500 }}>{fmtNumber(item.number)}</span>
          <span style={{ fontSize: 12, color: "var(--l-muted)" }}>{fmtMeta(item, now)}</span>
        </div>
        {failed
          ? <span style={{ flex: "none", display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 500, color: "var(--sync-red)" }}><WarningCircle size={16} />Failed</span>
          : <span style={{ display: "grid" }} aria-live="polite">
            <span style={{ ...label(item.state === "queued"), color: "var(--l-faint)" }}><Clock size={16} />Queued</span>
            <span style={{ ...label(item.state === "uploading"), color: "var(--sync-amber)", gap: 7 }}><span className="lg-livedot" style={{ ["--dot" as string]: "var(--sync-amber)" }} />Uploading</span>
            <span style={{ ...label(item.state === "uploaded"), color: "var(--l-success)" }}><CheckCircle size={16} />Uploaded</span>
          </span>}
      </div>
      {failed
        ? <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 12px", background: "var(--sync-red-bg)", borderRadius: 8, fontSize: 12, color: "var(--sync-red)" }}>
          <span role="alert">{retryCopy(item, now)}</span>
          <button type="button" onClick={onRetry} style={{ flex: "none", font: "inherit", fontWeight: 600, color: "var(--sync-red)", textDecoration: "underline", background: "none", border: 0, padding: 0, cursor: "pointer" }}>Retry now</button>
        </div>
        : <div style={{ position: "relative", height: 3, borderRadius: 3, background: "var(--sync-track)", overflow: "hidden" }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.state === "uploaded" ? 100 : item.progress}>
          <span className={`lg-syncfill${item.state === "uploaded" ? " done" : ""}`} style={{ width: `${item.state === "uploaded" ? 100 : item.state === "queued" ? 0 : Math.max(item.progress, 4)}%` }}><span className="lg-shimmer" style={item.state === "uploaded" ? { animation: "none", opacity: 0 } : undefined} /></span>
        </div>}
    </div>
  </div>;
}

export function SyncView({ status, busy, error, onRun }: { status: SetupStatus | null; busy: SyncAction | null; error: string | null; onRun: (kind: SyncAction) => void }) {
  const checks = [
    { label: "Call log", ok: !!status?.callLogGranted },
    { label: "Folder", ok: !!status?.recordingFolderSelected },
    { label: "Sign-in", ok: !!status?.tokenSaved },
    { label: "Battery", ok: !!status?.batteryExempt },
    { label: "Contacts", ok: !!status?.contactsGranted },
  ];
  const okCount = checks.filter((c) => c.ok).length;
  const allReady = okCount === checks.length;
  const ready = !!status?.callLogGranted && !!status?.recordingFolderSelected && !!status?.tokenSaved;
  const lastRunText = status?.lastRunMs ? new Date(status.lastRunMs).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "not yet";
  const queue = useLifecycle(status?.queue ?? NO_ITEMS, status !== null);
  const rows = useSyncRows(queue);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(t); }, []);
  useEffect(() => { setNow(Date.now()); }, [status]);
  const queued = queue.filter((i) => i.state === "queued").length;
  const syncing = queue.filter((i) => i.state === "uploading").length;
  const failedCount = queue.filter((i) => i.state === "failed").length;
  const active = busy === "sync" || syncing > 0;
  const message = failedCount > 0 ? null : error || status?.lastError;
  const btn = { flex: 1, height: 46, borderRadius: 12, fontSize: 14, gap: 8 } as const;

  return <section style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 6 }}>
    <div className="lg-sec-head">
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}><MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>Mobile call sync</MonoLabel><span style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.02em" }}>Automatic background sync</span></div>
      <span style={{ flex: "none", width: 36, height: 36, border: "1px solid var(--border)", borderRadius: 10, display: "grid", placeItems: "center" }}><ShieldCheck size={19} color="var(--l-success)" /></span>
    </div>
    <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--l-muted)" }}>{status?.nothingToSync ? "Your company hasn't chosen any calls to sync from this phone yet. Ask your administrator to turn on Company phone for you, or to have your numbers connected." : status?.syncAll ? "Calls on this company phone upload shortly after each call ends, even when the app is closed, and are sent for AI analysis. Uploaded calls leave this list." : "Calls made or received on your company's numbers upload shortly after each call ends, even when the app is closed, and are sent for AI analysis. Other calls never leave your phone. Uploaded calls leave this list."}</p>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 14px", background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 10, fontSize: 13 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500, flex: "none", whiteSpace: "nowrap" }}><CheckCircle size={17} weight={allReady ? "fill" : "regular"} color={allReady ? "var(--l-success)" : "var(--l-faint)"} />{allReady ? `All ${checks.length} checks ready` : `${okCount} of ${checks.length} checks ready`}</span>
      <span style={{ fontSize: 12, color: "var(--l-faint)", textAlign: "right", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{allReady ? checks.map((c) => c.label).join(" · ") : `Needed: ${checks.filter((c) => !c.ok).map((c) => c.label).join(" · ")}`}</span>
    </div>
    <div style={{ display: "flex", gap: 10 }}>
      <Button variant="outline" onClick={() => onRun("folder")} disabled={busy !== null} style={{ ...btn, background: "var(--surface)", fontWeight: 500 }}><FolderOpen size={18} />{status?.recordingFolderSelected ? "Change folder" : "Choose folder"}</Button>
      <Button variant="accent" onClick={() => onRun("sync")} disabled={busy !== null || !ready} style={btn}><CloudArrowUp size={18} />{busy === "sync" ? "Syncing…" : "Sync now"}</Button>
    </div>
    {!status?.batteryExempt && <Button variant="outline" onClick={() => onRun("battery")} disabled={busy !== null} style={{ ...btn, flex: "none", background: "var(--surface)", fontWeight: 500 }}><BatteryCharging size={18} />Open battery settings</Button>}
    {status && !status.contactsGranted && <Button variant="outline" onClick={() => onRun("contacts")} disabled={busy !== null} style={{ ...btn, flex: "none", background: "var(--surface)", fontWeight: 500 }}><AddressBook size={18} />Allow contacts for WhatsApp numbers</Button>}
    {ready && <div style={{ display: "flex", flexDirection: "column", marginTop: 4 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9, paddingBottom: 10, borderBottom: "1px solid var(--rule)", fontSize: 13, fontWeight: 600 }}>
        <span className="lg-livedot" style={active ? { ["--dot" as string]: "var(--sync-amber)" } : undefined} />{active ? "Syncing now" : "Background sync is active"}
        <span style={{ marginLeft: "auto", fontWeight: 400, fontSize: 12, color: "var(--l-faint)" }}>last run {lastRunText}</span>
      </div>
      <div style={{ display: "flex", marginLeft: -12, borderBottom: "1px solid var(--sync-track)" }}>
        <Counter value={queued} color="var(--l-faint)" label="Queued" />
        <Counter value={syncing} color="var(--sync-amber)" label="Syncing" />
        <Counter value={status?.uploadedTotal ?? 0} color="var(--l-success)" label="Uploaded" pop />
        <Counter value={failedCount} color="var(--sync-red)" label="Failed" />
      </div>
      {rows.map((row) => <SyncRow key={row.item.id} row={row} now={now} onRetry={() => onRun("sync")} />)}
    </div>}
    {ready && <span style={{ fontSize: 12, color: "var(--l-faint)" }}>{status?.pbxTotal ?? 0} already on PBX · uploaded calls are removed from this list</span>}
    {message && <p role="alert" style={{ margin: 0, whiteSpace: "pre-line", padding: "9px 12px", borderRadius: 8, background: "var(--sync-red-bg)", color: "var(--sync-red)", fontSize: 12, lineHeight: 1.5 }}>{message}</p>}
  </section>;
}
