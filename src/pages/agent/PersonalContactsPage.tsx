import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { mobileCallSync, isMobileCallSyncAvailable, type PersonalContact } from "../../lib/mobileCallSync";
import { addManualNumber, isBlocked, toggleContact } from "../../lib/personalContacts";
import { Button, IconButton, MonoLabel, SearchInput } from "../../ledger/ui";

// Personal contacts: calls and recordings with these people are never read, uploaded or analysed. The list is stored on this phone only
// (never sent to the server), so it is also gone if the app is uninstalled.
export default function PersonalContactsPage() {
  const [list, setList] = useState<PersonalContact[] | null>(null);
  const [phone, setPhone] = useState<PersonalContact[]>([]);
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const supported = isMobileCallSyncAvailable();

  useEffect(() => {
    if (!supported) return;
    mobileCallSync.getPersonalContacts().then((r) => setList(r.contacts)).catch(() => setError("Update the Callflow app to use personal contacts."));
  }, [supported]);

  const loadPhone = useCallback(async (q: string) => {
    try { setPhone((await mobileCallSync.listPhoneContacts({ query: q, limit: 100 })).contacts); setNeedsPermission(false); }
    catch { setNeedsPermission(true); }
  }, []);
  useEffect(() => {
    if (list === null) return;
    const timer = window.setTimeout(() => void loadPhone(query), 250);
    return () => window.clearTimeout(timer);
  }, [query, list === null, loadPhone]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: PersonalContact[]) => {
    const before = list;
    setList(next); // optimistic; the phone confirms below
    try { setList((await mobileCallSync.setPersonalContacts({ contacts: next })).contacts); setError(null); }
    catch { setList(before); setError("Could not save. Try again."); }
  };
  const allow = async () => { try { await mobileCallSync.requestGroup({ group: "contacts" }); } catch { /* the next load shows the state */ } void loadPhone(query); };

  if (!supported) return <p style={{ padding: 24, fontSize: 14 }}>Personal contacts are managed in the Callflow Android app.</p>;
  if (list === null) return <p style={{ padding: 24, fontSize: 14, color: error ? "var(--sync-red)" : "var(--l-muted)" }}>{error ?? "Loading…"}</p>;

  return <div style={{ maxWidth: 640, margin: "0 auto", padding: "20px 16px 40px", display: "flex", flexDirection: "column", gap: 18 }}>
    <Link to="/agent" style={{ fontSize: 13, color: "var(--accent-text)" }}>← Calling desk</Link>
    <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--l-muted)" }}>Calls and recordings with these contacts are never uploaded, transcribed or analysed. The list stays on this phone and is not sent online.</p>
    {error && <p role="alert" style={{ margin: 0, fontSize: 12.5, color: "var(--sync-red)" }}>{error}</p>}

    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <MonoLabel>Personal ({list.length})</MonoLabel>
      {list.length === 0 && <p style={{ margin: 0, fontSize: 13, color: "var(--l-muted)" }}>No personal contacts yet.</p>}
      {list.map((c) => <div key={c.numbers.join("|")} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 12px", border: "1px solid var(--hairline)", borderRadius: 10 }}>
        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}><span style={{ fontSize: 14, fontWeight: 500 }}>{c.name || c.numbers[0]}</span><span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--l-muted)" }}>{c.numbers.join(", ")}</span></span>
        <IconButton label={`Remove ${c.name || c.numbers[0]}`} onClick={() => void save(toggleContact(list, c))}>✕</IconButton>
      </div>)}
    </section>

    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <MonoLabel>Add from phone contacts</MonoLabel>
      {needsPermission
        ? <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>Allow access to contacts to pick from your address book.<Button variant="accent" onClick={() => void allow()}>Allow</Button></div>
        : <>
          <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or number" aria-label="Search contacts" />
          {phone.map((c) => { const on = isBlocked(list, c); return <label key={c.name + c.numbers.join("|")} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 4px", fontSize: 14 }}>
            <input type="checkbox" checked={on} onChange={() => void save(toggleContact(list, c))} />
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>{c.name || c.numbers[0]}<span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--l-muted)" }}>{c.numbers.join(", ")}</span></span>
          </label>; })}
        </>}
    </section>

    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <MonoLabel>Add a number</MonoLabel>
      <form style={{ display: "flex", gap: 8 }} onSubmit={(e) => { e.preventDefault(); void save(addManualNumber(list, manual)); setManual(""); }}>
        <SearchInput value={manual} onChange={(e) => setManual(e.target.value)} placeholder="+91 98765 43210" inputMode="tel" aria-label="Phone number" />
        <Button type="submit" variant="accent" disabled={manual.replace(/\D/g, "").length < 7}>Add</Button>
      </form>
    </section>
  </div>;
}
