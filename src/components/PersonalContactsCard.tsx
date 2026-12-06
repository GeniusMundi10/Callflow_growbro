import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LockKey } from "@phosphor-icons/react";
import { mobileCallSync } from "../lib/mobileCallSync";
import { MonoLabel } from "../ledger/ui";

// One-line entry on the Calling desk. Hidden on APKs without the personal-contacts methods (older builds keep working untouched).
export function PersonalContactsCard() {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    mobileCallSync.getPersonalContacts().then((r) => { if (live) setCount(r.contacts.length); }).catch(() => { /* old APK */ });
    return () => { live = false; };
  }, []);
  if (count === null) return null;
  return <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
    <MonoLabel style={{ fontSize: 10.5, letterSpacing: ".1em" }}>Privacy</MonoLabel>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 14px", background: "var(--surface)", border: "1px solid var(--hairline)", borderRadius: 10, fontSize: 13, lineHeight: 1.5 }}>
      <span style={{ display: "flex", gap: 10, alignItems: "flex-start" }}><LockKey size={18} style={{ flex: "none", marginTop: 2 }} />{count === 0 ? "Choose personal contacts whose calls and recordings never leave this phone." : `${count} personal contact${count === 1 ? "" : "s"}: their calls are never uploaded.`}</span>
      <Link to="/agent/personal" style={{ flex: "none", fontSize: 13, color: "var(--accent-text)" }}>{count === 0 ? "Set up" : "Manage"}</Link>
    </div>
  </section>;
}
