import { Phone, PhoneIncoming, Play, Gear, Users, ClockCounterClockwise } from "@phosphor-icons/react";
import { useState } from "react";
import { AppearanceToggle } from "../../components/AppearanceToggle";
import { AutoHeight, Avatar, Button, Collapse, IconButton, Kpi, MonoLabel, OutcomeDot, Segmented, SearchInput, StatusChip, Toggle } from "../../ledger/ui";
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
      <MonoLabel>Mono label</MonoLabel><Avatar name="Priya Nair" />
      <Segmented label="Filter" value={seg} onChange={setSeg} options={[{ value: "all", label: "All" }, { value: "ans", label: "Answered" }, { value: "miss", label: "Missed" }]} />
      <Toggle checked={on} onChange={setOn} label="Web pickup" />
      <SearchInput placeholder="Search" icon={<Phone size={16} />} />
    </div>
    <Kpi items={[{ label: "All calls", value: 638, sub: "last 7 days" }, { label: "Missed", value: 179, sub: "28.1%", accent: true }, { label: "Talk time", value: "763:59", sub: "12 h 44 m" }]} />
    <div style={row}><Button variant="outline" onClick={() => setOpen(!open)}>{open ? "Collapse" : "Expand"}</Button></div>
    <Collapse open={open}><div style={{ padding: 16, background: "var(--surface)", borderRadius: 10 }}>Collapsible content, 380ms</div></Collapse>
    <AutoHeight max={120}><div>{Array.from({ length: open ? 12 : 3 }, (_, i) => <div key={i} style={{ padding: "6px 0" }} className="lg-row">Row {i + 1}</div>)}</div></AutoHeight>
  </>;
}

export default function TokensPage() {
  return (
    <div style={{ background: "var(--bg)", color: "var(--ink)", fontFamily: "var(--font-ui)", minHeight: "100vh", padding: "30px 44px" }}>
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
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 14 }}>+91 1144454640 · Geist Mono 14</div>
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
    </div>
  );
}
