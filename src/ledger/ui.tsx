import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

type BtnVariant = "ink" | "outline" | "accent" | "accent-outline" | "danger-soft" | "answer";

export function Button({ variant = "ink", size = 38, sm, className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 34 | 38 | 50 | 58; sm?: boolean }) {
  return <button type="button" {...p} className={`lg-btn ${className}`} data-v={variant} data-size={size} data-sm={sm} />;
}

export function IconButton({ label, danger, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; danger?: boolean }) {
  return <button type="button" aria-label={label} title={label} {...p} className="lg-icon-btn" data-danger={danger} />;
}

export function StatusChip({ children, small }: { children: ReactNode; small?: boolean }) {
  return <span className="lg-chip" data-sm={small}><i />{children}</span>;
}

export function OutcomeDot({ outcome }: { outcome: "answered" | "missed" | "failed" }) {
  return <span className="lg-dot" data-o={outcome}><i />{outcome[0].toUpperCase() + outcome.slice(1)}</span>;
}

export function MonoLabel({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <span className="lg-mono-label" style={style}>{children}</span>;
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return <div className="lg-seg" role="tablist" aria-label={label}>{options.map((o) => <button key={o.value} type="button" role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="lg-toggle" onClick={() => onChange(!checked)} />;
}

export function SearchInput({ icon, ...p }: InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }) {
  return <label className="lg-input">{icon}<input {...p} /></label>;
}

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return <span className="lg-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.375) }}>{initials}</span>;
}

export function Kpi({ items }: { items: { label: string; value: ReactNode; sub?: ReactNode; accent?: boolean }[] }) {
  return <section className="lg-kpis" style={{ gridTemplateColumns: `repeat(${items.length},minmax(0,1fr))` }}>
    {items.map((k) => <div key={k.label}><span className="k">{k.label}</span><span className="v" style={k.accent ? { color: "var(--accent-text)" } : undefined}>{k.value}</span>{k.sub && <span className="s">{k.sub}</span>}</div>)}
  </section>;
}

export function ThinScroll({ className = "", ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={`lg-thin ${className}`} />;
}

/** Expand/collapse: grid-template-rows 0fr<->1fr plus opacity. Children stay mounted. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  // A Collapse that mounts already open would just appear. Commit it closed, force a style flush, then open it before paint, so the transition runs.
  const box = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(!open);
  useLayoutEffect(() => {
    if (armed) return;
    void box.current?.offsetHeight;
    setArmed(true);
  }, [armed]);
  const on = open && armed;
  return <div ref={box} className="lg-collapse" data-open={on} aria-hidden={!on}><div>{children}</div></div>;
}

/** Animates its height to the content height (ResizeObserver), capped at `max` and scrolling past it. */
export function AutoHeight({ children, max }: { children: ReactNode; max?: number }) {
  const inner = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number>();
  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = h === undefined ? undefined : Math.min(h, max ?? Infinity);
  return <ThinScroll className="lg-auto" style={{ height, maxHeight: max }}><div ref={inner}>{children}</div></ThinScroll>;
}
