import type { ReactNode } from "react";
import { AppearanceToggle } from "./AppearanceToggle";

export function Logo() {
  return <span style={{ fontSize: 15, fontWeight: 600, letterSpacing: "-0.01em" }}>Callflow</span>;
}

/** The frame of the pages outside the menu: sign in, set a password, the second step. */
export function SoloPage({ title, children }: { title: string; children: ReactNode }) {
  return <main className="lg-solo" style={{ maxWidth: 440 }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}><Logo /><AppearanceToggle /></div>
    <div className="lg-form">
      <h1 style={{ margin: 0, fontSize: 28, fontWeight: 600, letterSpacing: "-0.025em" }}>{title}</h1>
      {children}
    </div>
  </main>;
}
