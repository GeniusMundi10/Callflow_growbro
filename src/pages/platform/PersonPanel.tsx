import { useState } from "react";
import type { NewPerson } from "../../contracts/platform";
import { Banner, Button, Field, Select, SidePanel, TextInput } from "../../ledger/ui";
import { ROLES, checkPerson, cleanMobile, type PersonErrors, type Team } from "./team";

export const Problem = ({ text }: { text: string }) => <span role="alert" className="lg-fielderr" style={{ marginTop: 10 }}>{text}</span>;

/** One new login, or with `owner` the person who takes the company over. `initial` fills it in (someone whose details were refused, to fix and try again).
 * `others` = everybody already in the company or about to be, for the duplicate check. `full` = the seat count when every seat is taken.
 * While `busy` the panel can't be closed: a late answer must not land on a panel that was dismissed. */
export function PersonPanel({ owner, initial, others, teams, full, busy, problem, onClose, onSave }: {
  owner?: boolean; initial?: NewPerson; others: { full_name: string; email: string; mobile: string }[]; teams: Team[]; full: number | null;
  busy: boolean; problem: string | null; onClose: () => void; onSave: (person: NewPerson, reason: string) => void;
}) {
  const [person, setPerson] = useState<NewPerson>(() => initial ?? { full_name: "", email: "", mobile: "", role: owner ? "owner" : "agent", team: teams[0]?.key ?? "" });
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(!!initial); // a person being fixed shows what is wrong straight away
  // Someone who already works there may become the owner, so only a new login is compared with the others.
  const errors: PersonErrors = checkPerson(person, owner ? [] : others, owner ? null : teams);
  const shown = (key: keyof PersonErrors) => (tried ? errors[key] : null);
  const input = (key: "full_name" | "email" | "mobile") => ({ value: person[key], readOnly: busy, onChange: (e: { target: { value: string } }) => setPerson({ ...person, [key]: e.target.value }) });
  const save = () => {
    setTried(true);
    if (Object.keys(errors).length || (owner && !reason.trim())) return;
    onSave({ ...person, full_name: person.full_name.trim(), email: person.email.trim().toLowerCase(), mobile: cleanMobile(person.mobile)!, team: person.team.trim() }, reason.trim());
  };
  const teamOptions = teams.some((t) => t.key === person.team) ? teams : [...teams, { key: person.team, name: person.team ? `${person.team} (not a team here)` : "Choose a team" }];
  return <SidePanel open locked={busy} onClose={onClose} title={owner ? "Replace owner" : initial ? "Fix and try again" : "Add person"} footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button busy={busy} disabled={full !== null} onClick={save}>{busy ? (owner ? "Replacing…" : "Creating…") : owner ? "Replace owner" : "Create login"}</Button></>}>
    <div className="lg-form">
      {full !== null && <Banner tone="warn">All {full} seats are taken. Add seats with Change plan first.</Banner>}
      {owner && <p className="lg-para" style={{ margin: 0 }}>Use this when the owner has left or lost their email. The current owner's login is switched off.</p>}
      <Field label="Full name" error={shown("full_name")}><TextInput autoComplete="off" {...input("full_name")} /></Field>
      <Field label="Email" hint="They sign in with this" error={shown("email")}><TextInput type="email" autoComplete="off" {...input("email")} /></Field>
      <Field label="Mobile" error={shown("mobile")}><TextInput mono inputMode="tel" autoComplete="off" {...input("mobile")} /></Field>
      {owner ? <Field label="Reason" hint="It's kept in the record." error={tried && !reason.trim() ? "Say why the owner is changing" : null}><TextInput value={reason} maxLength={300} readOnly={busy} onChange={(e) => setReason(e.target.value)} /></Field> : <>
        <Field label="Role"><Select disabled={busy} options={ROLES.filter((r) => r.value !== "owner").map((r) => ({ ...r }))} value={person.role} onChange={(role) => setPerson({ ...person, role })} /></Field>
        <Field label="Team" error={shown("team")}><Select disabled={busy} options={teamOptions.map((t) => ({ value: t.key, label: t.name }))} value={person.team} onChange={(team) => setPerson({ ...person, team })} /></Field>
      </>}
      {problem && <Problem text={problem} />}
    </div>
  </SidePanel>;
}
