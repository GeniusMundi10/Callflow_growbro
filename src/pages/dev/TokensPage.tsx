import { Phone, PhoneIncoming, Play, Gear, Users, ClockCounterClockwise } from "@phosphor-icons/react";
import { AppearanceToggle } from "../../components/AppearanceToggle";
import tokens from "../../ledger/tokens.css?raw";

const swatches = [...tokens.matchAll(/--([\w-]+):(#[0-9A-Fa-f]{3,8}|rgba?\([^)]*\))/g)]
  .filter((m, i, all) => all.findIndex((x) => x[1] === m[1]) === i);
const sizes = [14, 16, 18, 20, 22];
const icons = [Phone, PhoneIncoming, Play, Gear, Users, ClockCounterClockwise];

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
    </div>
  );
}
