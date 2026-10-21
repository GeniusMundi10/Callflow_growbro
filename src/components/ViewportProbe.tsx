import { useEffect, useState } from "react";

// DEV ONLY (Login renders it for ?vv=1 when import.meta.env.DEV): live viewport numbers to diagnose the keyboard gap on a real phone.
export function ViewportProbe() {
  const [text, setText] = useState("");
  useEffect(() => {
    const read = () => {
      const r = (selector: string) => { const b = document.querySelector(selector)?.getBoundingClientRect(); return b ? `${Math.round(b.top)}..${Math.round(b.bottom)}` : "-"; };
      const vv = window.visualViewport;
      setText([
        `inner ${innerWidth}x${innerHeight}  vv ${vv ? `${Math.round(vv.height)} top ${Math.round(vv.offsetTop)} scale ${vv.scale}` : "-"}`,
        `docEl client ${document.documentElement.clientHeight} scroll ${document.documentElement.scrollHeight} y ${Math.round(scrollY)}`,
        `html ${r("html")} body ${r("body")} root ${r("#root")}`,
        `shell ${r(".login-shell")} focus ${document.activeElement?.tagName ?? "-"}`,
        `dvh ${Math.round(document.body.appendChild(Object.assign(document.createElement("div"), { style: "position:fixed;height:100dvh;width:0;top:0" })).getBoundingClientRect().height)}`,
      ].join("\n"));
      document.body.querySelectorAll("div[style*='100dvh']").forEach((node) => node.remove());
    };
    read();
    const timer = window.setInterval(read, 400);
    return () => window.clearInterval(timer);
  }, []);
  return <pre style={{ position: "fixed", top: 0, left: 0, zIndex: 9999, margin: 0, padding: 6, background: "rgba(0,0,0,.82)", color: "#7CFC00", font: "11px/1.35 monospace", pointerEvents: "none", whiteSpace: "pre-wrap", maxWidth: "100vw" }}>{text}</pre>;
}
