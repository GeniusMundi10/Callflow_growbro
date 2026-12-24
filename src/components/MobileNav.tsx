import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DotsThreeOutline } from "@phosphor-icons/react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { SidePanel } from "../ledger/ui";
import { isHere, linksFor, type NavItem } from "../routes/nav";

const MORE: NavItem = { to: "", label: "More", icon: DotsThreeOutline };

/** Floating pill bar (option 1c): one orange pill slides under the active item; its label expands. Maths in docs/03-mobile-nav-spec.md. */
export function MobileNav() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const bar = useRef<HTMLElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const [m, setM] = useState({ w: 0, tw: [] as number[] });
  const [ready, setReady] = useState(false);
  const [more, setMore] = useState(false);
  const all = user ? linksFor(user) : [];
  // Five fit. A longer menu shows four and puts the rest behind "More"; today's single-company menu keeps all six.
  const links = user?.workspace && all.length > 5 ? [...all.slice(0, 4), MORE] : all;
  const rest = links.includes(MORE) ? all.slice(4) : [];
  const here = (l: NavItem) => isHere(l, pathname);
  const active = Math.max(0, links.findIndex((l) => (l === MORE ? rest.some(here) : here(l))));

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const measure = () => setM({ w: el.clientWidth, tw: labels.current.map((l) => l?.scrollWidth ?? 0) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [links.length]);

  // Labels can mount (or load their font) after the first measure: re-read after every render, set only on change.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const tw = labels.current.map((l) => l?.scrollWidth ?? 0);
    if (el.clientWidth !== m.w || tw.length !== m.tw.length || tw.some((v, i) => v !== m.tw[i])) setM({ w: el.clientWidth, tw });
  });

  // No slide on first paint: transitions switch on once the labels have been measured.
  useEffect(() => { if (m.tw.some((v) => v > 0)) { const id = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(id); } }, [m.tw]);

  if (!user) return null;
  // The active label is always shown in full. When the bar is too narrow (long label, many items), the inactive icons
  // get closer together instead (42px each at most, 28px at the very least).
  const activeFull = 32 + 19 + 7 + (m.tw[active] ?? 0);
  const iconW = m.w > 0 && links.length > 1 ? Math.max(28, Math.min(42, Math.floor((m.w - 16 - activeFull - 2) / (links.length - 1)))) : 42;
  const widths = links.map((_, i) => (i === active ? activeFull : iconW));
  const sum = widths.reduce((a, b) => a + b, 0);
  const gap = links.length > 1 ? Math.max(0, (m.w - 16 - sum) / (links.length - 1)) : 0;
  const left = 8 + widths.slice(0, active).reduce((a, b) => a + b, 0) + gap * active;

  return <div className="fixed inset-x-0 bottom-0 z-40 md:hidden" style={{ padding: "10px 16px calc(22px + env(safe-area-inset-bottom))", background: "var(--bg)" }}>
    <nav ref={bar} aria-label="Workspace navigation" className="lg-pillbar" data-ready={ready}>
      <span aria-hidden className="lg-pill" style={{ left, width: widths[active] }} />
      {links.map(({ to, label, short, icon: I }, i) => {
        const on = i === active;
        const body = <>
          <I size={on ? 19 : 21} weight={on ? "fill" : "regular"} />
          <span ref={(el) => { labels.current[i] = el; }} style={{ maxWidth: on ? m.tw[i] : 0, marginLeft: on ? 7 : 0, opacity: on ? 1 : 0 }}>{short ?? label}</span>
        </>;
        const look = { "aria-current": on ? "page" as const : undefined, "aria-label": label, className: "lg-pillitem", style: { width: widths[i] } };
        return to ? <Link key={to} to={to} {...look}>{body}</Link> : <button key="more" type="button" aria-expanded={more} onClick={() => setMore(true)} {...look}>{body}</button>;
      })}
    </nav>
    <SidePanel open={more} onClose={() => setMore(false)} title="More">
      <nav aria-label="More pages" className="lg-nav lg-morenav">{rest.map(({ to, label, icon: I, ...l }) => <Link key={to} to={to} aria-current={here({ to, label, icon: I, ...l }) ? "page" : undefined} onClick={() => setMore(false)}><I size={18} />{label}</Link>)}</nav>
    </SidePanel>
  </div>;
}
