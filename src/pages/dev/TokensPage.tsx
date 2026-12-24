import { Phone, PhoneIncoming, Play, Gear, Users, ClockCounterClockwise, Buildings, PencilSimple, Pause } from "@phosphor-icons/react";
import { useState } from "react";
import { AppearanceToggle } from "../../components/AppearanceToggle";
import { ActionsMenu, AutoHeight, Avatar, Banner, BoardCard, BoardColumn, Button, CheckRow, Collapse, ConfirmDialog, CopyLink, EmptyState, Facts, Field, IconButton, Kpi, Meter, MonoLabel, OutcomeDot, Section, Segmented, SearchInput, Select, SidePanel, Skeleton, StatusChip, StatusPill, Stepper, Table, TextArea, TextInput, Toggle } from "../../ledger/ui";
import tokens from "../../ledger/tokens.css?raw";

const swatches = [...tokens.matchAll(/--([\w-]+):(#[0-9A-Fa-f]{3,8}|rgba?\([^)]*\))/g)]
  .filter((m, i, all) => all.findIndex((x) => x[1] === m[1]) === i);
const sizes = [14, 16, 18, 20, 22];
const icons = [Phone, PhoneIncoming, Play, Gear, Users, ClockCounterClockwise];

function Primitives() {
  const [seg, setSeg] = useState("all");
  const [on, setOn] = useState(true);
  const [open, setOpen] = useState(true);
  const row = { display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "10px 0" } as const;
  return <>
    <div style={row}>
      <Button>Refresh</Button><Button variant="outline">Export CSV</Button><Button variant="accent">Add agent</Button>
      <Button variant="accent-outline" sm><Phone size={14} />Call back</Button><Button variant="danger-soft" size={58}>Decline</Button><Button variant="answer" size={58}>Answer call</Button>
      <Button size={34}>34</Button><Button size={50} variant="accent">Dial</Button><Button disabled>Disabled</Button>
    </div>
    <div style={row}>
      <IconButton label="Up"><Play size={14} /></IconButton><IconButton label="Delete" danger><Gear size={14} /></IconButton><IconButton label="Off" disabled><Users size={14} /></IconButton>
      <StatusChip>Available</StatusChip><StatusChip small>Applied</StatusChip>
      <OutcomeDot outcome="answered" /><OutcomeDot outcome="missed" /><OutcomeDot outcome="failed" />
      <MonoLabel>Mono label</MonoLabel><Avatar name="Nila Sample" />
      <Segmented label="Filter" value={seg} onChange={setSeg} options={[{ value: "all", label: "All" }, { value: "ans", label: "Answered" }, { value: "miss", label: "Missed" }]} />
      <Toggle checked={on} onChange={setOn} label="Web pickup" /><Toggle checked busy onChange={setOn} label="Saving a change" />
      <SearchInput placeholder="Search" icon={<Phone size={16} />} />
    </div>
    <Kpi items={[{ label: "All calls", value: 638, sub: "last 7 days" }, { label: "Missed", value: 179, sub: "28.1%", accent: true }, { label: "Talk time", value: "763:59", sub: "12 h 44 m" }]} />
    <div style={row}><Button variant="outline" onClick={() => setOpen(!open)}>{open ? "Collapse" : "Expand"}</Button></div>
    <Collapse open={open}><div style={{ padding: 16, background: "var(--surface)", borderRadius: 10 }}>Collapsible content, 380ms</div></Collapse>
    <AutoHeight max={120}><div>{Array.from({ length: open ? 12 : 3 }, (_, i) => <div key={i} style={{ padding: "6px 0" }} className="lg-row">Row {i + 1}</div>)}</div></AutoHeight>
  </>;
}

/** The page parts, each in every state. Real screens to copy: pages/platform/* and pages/crm/PipelinePage.tsx. */
function PageParts() {
  const [pick, setPick] = useState("b");
  const [on, setOn] = useState(true);
  const [panel, setPanel] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [stage, setStage] = useState("new");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState("Nothing clicked yet");
  const options = [{ value: "a", label: "First choice" }, { value: "b", label: "Second choice" }];
  const rows = [{ id: "1", name: "Demo Dental Care", used: 620 }, { id: "2", name: "A company with quite a long name that has to wrap somewhere", used: 870 }, { id: "3", name: "Sample Spices", used: 1240 }];
  const card = <BoardCard id="demo" title="Asha Demo" onOpen={() => setSaid("Opened the card")} onMove={setStage} moveTo={[{ value: "new", label: "New" }, { value: "won", label: "Won" }].filter((s) => s.value !== stage)} suggested={stage === "new" ? { value: "won", label: "Won" } : undefined}><span className="lg-cardline"><span>Ravi Sample</span><span className="lg-num">₹45,000</span></span></BoardCard>;
  return <div className="lg-page">
    <Section title="Table" aside={said}><Table label="Sample" sort={sort} onSort={(key) => setSort({ key, dir: sort?.key === key && sort.dir === "asc" ? "desc" : "asc" })} rows={rows} rowKey={(r) => r.id} onRowClick={(r) => setSaid(`Opened ${r.name}`)} columns={[{ key: "n", header: "Name", cell: (r) => r.name, mobile: "title", sortable: true }, { key: "s", header: "Status", cell: () => <StatusPill status="active" />, mobile: "aside" }, { key: "m", header: "Minutes", width: "30%", cell: (r) => <Meter used={r.used} included={1000} label={`Minutes used by ${r.name}`} />, mobile: "wide" }]} /></Section>
    <Section title="Fields"><div className="lg-form" style={{ paddingTop: 16 }}>
      <div className="pair"><Field label="With a hint" hint="Says what to type"><TextInput placeholder="Placeholder" /></Field><Field label="With an error" error="Enter a valid email"><TextInput defaultValue="nope" /></Field></div>
      <div className="pair"><Field label="Select"><Select value={pick} onChange={setPick} options={options} /></Field><Field label="Disabled"><TextInput disabled defaultValue="Can't change" /></Field></div>
      <Field label="Text area"><TextArea defaultValue="Several lines" /></Field>
      <div><CheckRow label="Check row" hint="With a hint" checked={on} onChange={setOn} /><CheckRow label="Disabled" checked={false} onChange={setOn} disabled /></div>
    </div></Section>
    <Section title="Stepper"><div style={{ paddingTop: 16 }}><Stepper label="Sample steps" steps={[{ key: "1", label: "Done", state: "done" }, { key: "2", label: "Waiting", state: "waiting" }, { key: "3", label: "Failed", state: "failed" }, { key: "4", label: "Not started", state: "todo" }]} /></div></Section>
    <Section title="Status"><div style={{ display: "flex", gap: "12px 24px", flexWrap: "wrap", paddingTop: 16 }}>{(["trial", "active", "past_due", "suspended", "cancelled", "pending", "running", "done", "failed", "waiting", "skipped"] as const).map((s) => <StatusPill key={s} status={s} />)}</div></Section>
    <Section title="Banners"><div style={{ display: "grid", gap: 10, paddingTop: 16 }}><Banner>Information, no action</Banner><Banner tone="warn" action={{ label: "Extend access", onClick: () => setSaid("Banner action") }}>Payment is due.</Banner><Banner tone="danger" action={{ label: "Try again", onClick: () => setSaid("Retried") }}>Couldn't load clients. Try again.</Banner></div></Section>
    <Section title="Facts"><Facts items={[{ label: "Plan", value: "Growth" }, { label: "Numbers", value: <span className="lg-num">2</span> }]} /></Section>
    <Section title="Copy a link once"><CopyLink name="Asha Demo" note="Owner" url="https://callflow.example/set-password#t=sample" /></Section>
    <Section title="Board"><div className="lg-board" style={{ margin: 0, paddingTop: 12 }}><BoardColumn title="New" count={stage === "new" ? 1 : 0} total="₹45,000" onDropCard={() => setStage("new")}>{stage === "new" ? card : <p className="lg-colnone">No leads here</p>}</BoardColumn><BoardColumn title="Won" count={stage === "won" ? 1 : 0} onDropCard={() => setStage("won")}>{stage === "won" ? card : <p className="lg-colnone">No leads here</p>}</BoardColumn></div></Section>
    <Section title="Overlays"><div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 16 }}><Button variant="outline" onClick={() => setPanel(true)}>Side panel</Button><Button variant="outline" onClick={() => setConfirm(true)}>Confirm with a reason</Button><ActionsMenu label="Actions" items={[{ label: "Edit", icon: PencilSimple, onClick: () => setSaid("Edit") }, { label: "Suspend", icon: Pause, danger: true, onClick: () => setSaid("Suspend") }]} /></div></Section>
    <Section title="Loading"><Skeleton rows={3} /></Section>
    <Section title="Empty"><EmptyState icon={Buildings} title="No clients yet" action={<Button variant="outline">Create the first client</Button>}>Set up a company, its owner and its team.</EmptyState></Section>
    <SidePanel open={panel} onClose={() => setPanel(false)} title="Side panel" footer={<><Button variant="outline" onClick={() => setPanel(false)}>Cancel</Button><Button onClick={() => setPanel(false)}>Save</Button></>}><Field label="Name"><TextInput /></Field></SidePanel>
    <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} title="Suspend Demo Dental Care?" confirmLabel="Suspend" busyLabel="Suspending…" busy={saving} danger reasonLabel="Reason (kept in the record)" onConfirm={(reason) => { setSaid(reason); setSaving(true); window.setTimeout(() => { setSaving(false); setConfirm(false); }, 1500); }}>People can still read their calls.</ConfirmDialog>
  </div>;
}

export default function TokensPage() {
  return (
    <div style={{ background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-ui)", minHeight: "100vh", padding: "30px clamp(20px, 4vw, 44px)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ fontSize: 34, fontWeight: 600, letterSpacing: "-0.025em", margin: 0 }}>Ledger tokens</h1>
        <AppearanceToggle />
      </div>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: "var(--l-faint)" }}>Colours (current theme)</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 12 }}>
        {swatches.map(([, name]) => (
          <div key={name} style={{ border: "1px solid var(--hairline)", borderRadius: 12, overflow: "hidden", background: "var(--surface)" }}>
            <div style={{ height: 44, background: `var(--${name})` }} />
            <div style={{ padding: "6px 10px", fontFamily: "var(--font-mono)", fontSize: 11 }}>--{name}</div>
          </div>
        ))}
      </div>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: "var(--l-faint)", marginTop: 30 }}>Type</p>
      <div style={{ fontSize: 34, fontWeight: 600, letterSpacing: "-0.025em" }}>Page title 34/600</div>
      <div style={{ fontSize: 28, fontWeight: 600, letterSpacing: "-0.025em" }}>Mobile title 28/600</div>
      <div style={{ fontSize: 14 }}>Body 14 Geist 400 / <b style={{ fontWeight: 500 }}>500</b> / <b style={{ fontWeight: 600 }}>600</b></div>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 14 }}>+91 1140000640 · Geist Mono 14</div>
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase" }}>Micro label 11 mono</div>
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: "var(--l-faint)", marginTop: 30 }}>Icons · regular / fill</p>
      {sizes.map((s) => (
        <div key={s} style={{ display: "flex", gap: 14, alignItems: "center", margin: "6px 0" }}>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, width: 36 }}>{s}px</span>
          {icons.map((I, i) => <I key={i} size={s} />)}
          {icons.map((I, i) => <I key={`f${i}`} size={s} weight="fill" color="var(--accent)" />)}
        </div>
      ))}
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: "var(--l-faint)", marginTop: 30 }}>Primitives</p>
      <Primitives />
      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: ".14em", textTransform: "uppercase", color: "var(--l-faint)", marginTop: 30 }}>Page parts</p>
      <PageParts />
    </div>
  );
}
