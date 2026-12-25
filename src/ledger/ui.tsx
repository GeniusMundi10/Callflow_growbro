import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type HTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, CaretDown, Check, Copy, DotsThree, Info, Sparkle, Warning, WarningCircle, X, type Icon } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import type { CompanyStatus } from "../contracts/core";
import type { StepState } from "../contracts/platform";
import { Modal } from "../components/Modal";
import { useDialog } from "./useDialog";

type BtnVariant = "ink" | "outline" | "accent" | "accent-outline" | "danger-soft" | "answer";

/** `busy` = its work is being saved: it looks off and does nothing, but unlike `disabled` it keeps the keyboard, so Esc and Tab still reach the dialog around it. */
export function Button({ variant = "ink", size = 38, sm, busy, className = "", onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement>; variant?: BtnVariant; size?: 34 | 38 | 50 | 58; sm?: boolean; busy?: boolean }) {
  return <button type="button" {...p} aria-disabled={busy || undefined} onClick={busy ? undefined : onClick} className={`lg-btn ${className}`} data-v={variant} data-size={size} data-sm={sm} />;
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

/** `busy` = a change is being saved: the switch has already moved, shows it, and ignores taps until the answer comes (it stays focusable, so the keyboard isn't lost). */
export function Toggle({ checked, onChange, label, busy }: { checked: boolean; onChange: (v: boolean) => void; label: string; busy?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} aria-busy={busy || undefined} data-busy={busy} className="lg-toggle" onClick={() => { if (!busy) onChange(!checked); }} />;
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

/* ---- Page parts. Copy these four screens: pages/platform/{Clients,NewClient,ClientDetail}Page.tsx and pages/crm/PipelinePage.tsx ---- */

/** Page shell: eyebrow, title and actions, then the content. Use once per screen. */
export function Page({ title, eyebrow, badge, back, actions, children }: { title: string; eyebrow?: ReactNode; badge?: ReactNode; back?: { to: string; label: string }; actions?: ReactNode; children: ReactNode }) {
  return <div className="lg-page">
    <header className="lg-pagehead">
      <div>
        {back && <Link to={back.to} className="lg-back"><ArrowLeft size={14} />{back.label}</Link>}
        {eyebrow && <span className="lg-eyebrow">{eyebrow}</span>}
        <div className="lg-titleline"><h1>{title}</h1>{badge}</div>
      </div>
      {actions && <div className="lg-pageactions">{actions}</div>}
    </header>
    {children}
  </div>;
}

/** Titled block: heading on an ink rule, content on hairlines under it. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className="lg-section">
    <div className="lg-sechead"><h2 id={id}>{title}</h2>{aside && <div className="lg-secaside">{aside}</div>}</div>
    {children}
  </section>;
}

/** Label and value rows, e.g. phone or usage details. */
export function Facts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return <dl className="lg-facts">{items.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>;
}

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Numbers, minutes and money: "right". */
  align?: "right";
  width?: string;
  /** The header becomes a button (see Table's `sort`). */
  sortable?: boolean;
  /** Under 768 px a row is stacked: title first, aside to its right, then the rest as "label value". "wide" and "half" put the label above, "bare" has no label. */
  mobile?: "title" | "aside" | "wide" | "half" | "bare" | "hide";
}

/** Real table; rows stack under 768 px. With onRowClick the first cell holds a real button, so the keyboard and screen readers get the row action too. */
export function Table<T>({ label, columns, rows, rowKey, onRowClick, sort, onSort }: { label: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; onRowClick?: (row: T) => void; sort?: { key: string; dir: "asc" | "desc" } | null; onSort?: (key: string) => void }) {
  const click = (row: T) => (event: MouseEvent<HTMLElement>) => {
    const control = (event.target as HTMLElement).closest("a,button,input,select,label");
    if (!control || control.classList.contains("lg-rowlink")) onRowClick?.(row);
  };
  return <table className="lg-table" data-click={!!onRowClick}>
    <caption className="sr-only">{label}</caption>
    <thead><tr>{columns.map((c) => {
      const on = sort?.key === c.key;
      return <th key={c.key} scope="col" data-align={c.align} style={{ width: c.width }} aria-sort={c.sortable ? (on ? (sort.dir === "asc" ? "ascending" : "descending") : "none") : undefined}>
        {c.sortable && onSort ? <button type="button" className="lg-sortbtn" onClick={() => onSort(c.key)}>{c.header}{on && (sort.dir === "asc" ? <ArrowUp size={11} weight="bold" aria-hidden /> : <ArrowDown size={11} weight="bold" aria-hidden />)}</button> : c.header}
      </th>;
    })}</tr></thead>
    <tbody>{rows.map((row) => <tr key={rowKey(row)} onClick={onRowClick && click(row)}>
      {columns.map((c, i) => <td key={c.key} data-align={c.align} data-m={c.mobile} data-label={c.header}>
        {i === 0 && onRowClick ? <button type="button" className="lg-rowlink">{c.cell(row)}</button> : c.cell(row)}
      </td>)}
    </tr>)}</tbody>
  </table>;
}

type FieldWiring = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };
const FieldContext = createContext<FieldWiring | undefined>(undefined);

/** Label, hint and error around one TextInput, Select or TextArea; ties them together for screen readers. */
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  const id = useId();
  const note = error ? `${id}-e` : hint ? `${id}-h` : undefined;
  return <div className="lg-field">
    <label htmlFor={id}>{label}</label>
    <FieldContext value={{ id, "aria-describedby": note, "aria-invalid": error ? true : undefined }}>{children}</FieldContext>
    {error ? <span id={note} className="lg-fielderr"><WarningCircle size={14} />{error}</span> : hint && <span id={note} className="lg-fieldhint">{hint}</span>}
  </div>;
}

export function TextInput({ mono, className = "", ...p }: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return <input type="text" {...useContext(FieldContext)} {...p} className={`lg-control ${className}`} data-mono={mono} />;
}

export function TextArea({ mono, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return <textarea rows={4} {...useContext(FieldContext)} {...p} className="lg-control" data-mono={mono} />;
}

/** Native select. Outside a Field, give it an aria-label. */
export function Select<T extends string>({ options, value, onChange, ...p }: Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange"> & { options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return <span className="lg-selectbox"><select {...useContext(FieldContext)} {...p} className="lg-control" value={value} onChange={(event) => onChange(event.target.value as T)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><CaretDown size={13} aria-hidden /></span>;
}

export function CheckRow({ label, hint, aside, checked, onChange, disabled }: { label: string; hint?: ReactNode; aside?: ReactNode; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="lg-checkrow"><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span><b>{label}</b>{hint && <small>{hint}</small>}</span>{aside}</label>;
}

export type StepperState = "done" | "current" | "failed" | "waiting" | "todo";
const STEPPER_WORD: Record<StepperState, string> = { done: "done", current: "current step", failed: "needs fixing", waiting: "waiting", todo: "not started" };

/** Progress through a short flow. With onSelect, finished steps (and ones that need fixing) can be reopened. */
export function Stepper({ steps, label, onSelect }: { steps: { key: string; label: string; state: StepperState }[]; label: string; onSelect?: (key: string) => void }) {
  const current = steps.findIndex((s) => s.state === "current");
  const at = current >= 0 ? current : steps.findIndex((s) => s.state === "failed");
  return <nav aria-label={label}>
    <ol className="lg-stepper">{steps.map((s, i) => {
      const body = <><i aria-hidden>{s.state === "done" ? <Check size={13} weight="bold" /> : s.state === "failed" ? <X size={12} weight="bold" /> : s.state === "waiting" ? <DotsThree size={16} weight="bold" /> : i + 1}</i><span>{s.label}<span className="sr-only">, {STEPPER_WORD[s.state]}</span></span></>;
      return <li key={s.key} data-s={s.state} aria-current={i === at ? "step" : undefined}>{onSelect && (s.state === "done" || s.state === "failed") ? <button type="button" onClick={() => onSelect(s.key)}>{body}</button> : <span className="b">{body}</span>}</li>;
    })}</ol>
    {at >= 0 && <p className="lg-stepnow" aria-hidden>Step {at + 1} of {steps.length} · {steps[at].label}</p>}
  </nav>;
}

/** Right-hand panel on desktop, bottom sheet on mobile. */
/** `locked` = something is being saved: Esc, the close button and a tap outside do nothing until it finishes. */
export function SidePanel({ open, onClose, title, children, footer, locked }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; locked?: boolean }) {
  const dialog = useDialog(open, onClose, locked);
  const id = useId();
  if (!open) return null;
  return <div className="lg-panelscrim" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); if (!locked) onClose(); } }}>
    <div {...dialog} aria-labelledby={id} className="lg-panel">
      <div className="lg-panelhead"><h2 id={id}>{title}</h2><IconButton label="Close" disabled={locked} onClick={onClose}><X size={16} /></IconButton></div>
      <div className="lg-panelbody">{children}</div>
      {footer && <div className="lg-panelfoot">{footer}</div>}
    </div>
  </div>;
}

/** One message about the whole screen, with at most one action. */
export function Banner({ tone = "info", children, action }: { tone?: "info" | "warn" | "danger"; children: ReactNode; action?: { label: string; onClick: () => void } }) {
  const I = tone === "info" ? Info : tone === "warn" ? Warning : WarningCircle;
  return <div className="lg-banner" data-tone={tone} role={tone === "danger" ? "alert" : "status"}><I size={18} aria-hidden /><div>{children}</div>{action && <Button variant="outline" size={34} onClick={action.onClick}>{action.label}</Button>}</div>;
}

/** Nothing to show: what this place is for, what to do next, one button. */
export function EmptyState({ icon: I, title, children, action, level = 2 }: { icon: Icon; title: string; children?: ReactNode; action?: ReactNode; level?: 1 | 2 }) {
  const H = `h${level}` as const; // a page that is only this message needs its h1
  return <div className="lg-empty"><I size={26} aria-hidden /><H>{title}</H>{children && <p>{children}</p>}{action}</div>;
}

type Tone = "good" | "warn" | "danger" | "idle";
const STATUS: Record<CompanyStatus | StepState, [label: string, tone: Tone]> = {
  trial: ["Trial", "warn"], active: ["Active", "good"], past_due: ["Payment due", "danger"], suspended: ["Suspended", "danger"], cancelled: ["Closed", "idle"],
  pending: ["Not started", "idle"], running: ["Working", "warn"], done: ["Done", "good"], failed: ["Failed", "danger"], waiting: ["Waiting", "warn"], skipped: ["Skipped", "idle"],
};
/** The words for a status, e.g. for a filter's options. */
export const statusLabel = (status: CompanyStatus | StepState) => STATUS[status][0];

/** A client's status or a setup step's state: a word and a dot. */
export function StatusPill({ status, label }: { status: CompanyStatus | StepState; label?: string }) {
  return <span className="lg-status" data-is={STATUS[status][1]}><i aria-hidden />{label ?? STATUS[status][0]}</span>;
}

/** Minutes used of included: amber from 80%, red from 100%. */
export function Meter({ used, included, label }: { used: number; included: number; label: string }) {
  const share = included > 0 ? used / included : used > 0 ? 1 : 0;
  const n = (value: number) => Math.round(value).toLocaleString("en-IN");
  return <div className="lg-meter" data-level={share >= 1 ? "over" : share >= 0.8 ? "near" : "ok"}>
    <span>{n(used)}<small> of {n(included)}</small></span>
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(included, used, 1)} aria-valuenow={used} aria-valuetext={`${n(used)} of ${n(included)}`}><i style={{ width: `${Math.min(100, share * 100)}%` }} /></div>
  </div>;
}

const DRAG_TYPE = "application/x-ledger-card";

/** One stage of a board. onDropCard gets the id of the BoardCard dropped here. */
export function BoardColumn({ title, count, total, onDropCard, children }: { title: string; count: number; total?: string; onDropCard?: (id: string) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const id = useId();
  return <section aria-labelledby={id} className="lg-col" data-over={over}
    onDragOver={onDropCard && ((event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) { event.preventDefault(); setOver(true); } })}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
    onDrop={onDropCard && ((event) => { event.preventDefault(); setOver(false); const card = event.dataTransfer.getData(DRAG_TYPE); if (card) onDropCard(card); })}>
    <div className="lg-colhead"><h2 id={id}>{title}<span>{count}</span></h2>{total && <span>{total}</span>}</div>
    <div className="lg-colbody">{children}</div>
  </section>;
}

/** Card on a board. Drag it, or use "Move": a button that opens the list of stages (Enter or click, arrows to browse, Esc to close), so it works by keyboard, by tap and with a screen reader.
 * Browsing the list never moves the card: only choosing a stage does. `suggested` adds a quiet chip that opens the same list with that stage first. */
export function BoardCard({ id, title, onOpen, moveTo, onMove, suggested, children }: { id: string; title: string; onOpen: () => void; moveTo: { value: string; label: string }[]; onMove: (to: string) => void; suggested?: { value: string; label: string }; children: ReactNode }) {
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<string>();
  const sorted = first ? [...moveTo].sort((a, b) => Number(b.value === first) - Number(a.value === first)) : moveTo;
  return <article id={`card-${id}`} className="lg-card" draggable data-dragging={dragging} onDragStart={(event) => { event.dataTransfer.setData(DRAG_TYPE, id); event.dataTransfer.effectAllowed = "move"; setDragging(true); }} onDragEnd={() => setDragging(false)}>
    <button type="button" className="lg-cardtitle" onClick={onOpen}>{title}</button>
    {children}
    {suggested && <button type="button" className="lg-hintchip" aria-label={`Calls suggest ${suggested.label}. Choose where to move ${title}`} onClick={() => { setFirst(suggested.value); setOpen(true); }}><Sparkle size={13} aria-hidden />Calls suggest {suggested.label}</button>}
    <ActionsMenu quiet label="Move" ariaLabel={`Move ${title} to`} open={open} onOpenChange={(value) => { setOpen(value); if (!value) setFirst(undefined); }}
      items={sorted.map((o) => ({ label: o.label, note: o.value === first ? "Suggested by calls" : undefined, onClick: () => onMove(o.value) }))} />
  </article>;
}

/** Placeholder lines while a list loads. */
export function Skeleton({ rows = 6, height = 60 }: { rows?: number; height?: number }) {
  return <div role="status" className="lg-skeleton"><span className="sr-only">Loading…</span>{Array.from({ length: rows }, (_, i) => <i key={i} aria-hidden style={{ height }} />)}</div>;
}

/** A link that is shown once: copy it now, it can't be read again later. `onCopied` lets the screen know before it lets the person leave. */
export function CopyLink({ name, url, note, onCopied }: { name: string; url: string; note?: ReactNode; onCopied?: () => void }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const input = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setState("copied"); onCopied?.(); }
    catch { input.current?.select(); setState("failed"); } // clipboard blocked: leave it selected so Ctrl+C works
  };
  return <div className="lg-copylink">
    <div><b>{name}</b>{note && <small>{note}</small>}</div>
    <input ref={input} readOnly value={url} aria-label={`Link for ${name}`} className="lg-control" data-mono onFocus={(event) => event.target.select()} />
    <Button variant="outline" size={34} aria-label={state === "copied" ? `Copied the link for ${name}` : `Copy the link for ${name}`} onClick={() => void copy()}>{state === "copied" ? <Check size={15} /> : <Copy size={15} />}{state === "copied" ? "Copied" : "Copy"}</Button>
    <span role="status" className={state === "failed" ? "lg-fieldhint" : "sr-only"}>{state === "failed" ? "Couldn't copy. The link is selected, press Ctrl+C." : state === "copied" ? "Copied" : ""}</span>
  </div>;
}

/** Asks before something hard to undo. With reasonLabel the person must type a reason first (focus starts there); it is passed to onConfirm.
 * `busy` = saving: Cancel, the close button and Esc are off, and the button says `busyLabel` ("Suspending…"). */
export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmLabel, busyLabel, danger, reasonLabel, busy }: { open: boolean; onClose: () => void; onConfirm: (reason: string) => void; title: string; children?: ReactNode; confirmLabel: string; busyLabel?: string; danger?: boolean; reasonLabel?: string; busy?: boolean }) {
  const [reason, setReason] = useState("");
  const [was, setWas] = useState(open);
  if (was !== open) { setWas(open); setReason(""); } // a reason typed for one client must not be waiting in the next dialog
  return <Modal open={open} onClose={onClose} title={title} locked={busy}>
    <form className="lg-form" onSubmit={(event) => { event.preventDefault(); if (!busy) onConfirm(reason.trim()); }}>
      {children && <div className="lg-dialogtext">{children}</div>}
      {reasonLabel && <Field label={reasonLabel}><TextInput data-autofocus value={reason} maxLength={300} readOnly={busy} onChange={(event) => setReason(event.target.value)} /></Field>}
      <div className="lg-formactions"><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" variant={danger ? "danger-soft" : "ink"} busy={busy} disabled={!!reasonLabel && !reason.trim()}>{busy ? busyLabel ?? "Saving…" : confirmLabel}</Button></div>
    </form>
  </Modal>;
}

export interface MenuItem { label: string; icon?: Icon; note?: string; danger?: boolean; onClick: () => void }

/** A button that opens a short list: Enter, Space or click opens it, arrows browse (Home and End too), Enter or click on an item chooses it, Esc closes and gives the keyboard back.
 * The list is placed against the window, so a card inside a scrolling column can't clip it. `open` and `onOpenChange` are for a screen that opens it from somewhere else. */
export function ActionsMenu({ label, ariaLabel, items, quiet, open: openProp, onOpenChange }: { label: string; ariaLabel?: string; items: MenuItem[]; quiet?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(false);
  const open = openProp ?? own;
  const setOpen = (value: boolean) => { setOwn(value); onOpenChange?.(value); };
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pointer = useRef(false);
  const [place, setPlace] = useState<CSSProperties>();
  const was = useRef({ top: 0, left: 0 }); // where the button was when the list opened
  const entries = () => [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];

  useLayoutEffect(() => {
    if (!open || !button.current || !list.current) { setPlace(undefined); return; }
    const at = button.current.getBoundingClientRect(), height = list.current.scrollHeight;
    was.current = { top: at.top, left: at.left };
    const below = window.innerHeight - at.bottom - 12, above = at.top - 12, up = height > below && above > below;
    setPlace({ position: "fixed", right: Math.max(8, window.innerWidth - at.right), ...(up ? { top: "auto", bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 }), maxHeight: Math.max(160, up ? above : below), overflowY: "auto" });
  }, [open]);
  // Opened with the keyboard (or from outside): the first item gets the focus. Opened with the mouse: it stays on the button.
  useEffect(() => { if (open && !pointer.current) entries()[0]?.focus(); if (!open) pointer.current = false; }, [open]);
  // The list is fixed to the window, so it would drift away from its button when the page scrolls: close it then (a scroll that moved nothing is ignored).
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const at = button.current?.getBoundingClientRect();
      if (!list.current?.contains(event.target as Node) && (!at || Math.abs(at.top - was.current.top) > 1 || Math.abs(at.left - was.current.left) > 1)) setOpen(false);
    };
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const browse = (event: KeyboardEvent) => {
    if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); button.current?.focus(); return; }
    if (!open) { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); } return; }
    const keys = entries(), at = keys.indexOf(document.activeElement as HTMLElement);
    const to = event.key === "ArrowDown" ? (at + 1) % keys.length : event.key === "ArrowUp" ? (at <= 0 ? keys.length - 1 : at - 1) : event.key === "Home" ? 0 : event.key === "End" ? keys.length - 1 : -1;
    if (to < 0) return;
    event.preventDefault();
    keys[to]?.focus();
  };
  return <div className={quiet ? "lg-menuwrap lg-move" : "lg-menuwrap"} onKeyDown={browse} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <button ref={button} type="button" className={quiet ? "lg-movebtn" : "lg-btn"} data-v={quiet ? undefined : "outline"} data-size={quiet ? undefined : 38} data-move={quiet || undefined} aria-label={ariaLabel} aria-expanded={open} onClick={(event) => { event.currentTarget.focus(); pointer.current = event.detail > 0; setOpen(!open); }}>{label}<CaretDown size={quiet ? 11 : 13} aria-hidden /></button>
    {open && <ul ref={list} className="lg-menu" style={place} onMouseDown={(event) => event.preventDefault()}>{items.map(({ label: text, icon: I, note, danger, onClick }) => <li key={text}><button type="button" data-danger={danger} onClick={() => { button.current?.focus(); setOpen(false); onClick(); }}>{I && <I size={16} />}{text}{note && <small>{note}</small>}</button></li>)}</ul>}
  </div>;
}
