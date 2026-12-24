import { useMemo, useState } from "react";
import { Buildings, MagnifyingGlass, Plus } from "@phosphor-icons/react";
import { useNavigate } from "react-router-dom";
import type { CompanyStatus } from "../../contracts/core";
import type { CompanyRow } from "../../contracts/platform";
import { day, dayTime } from "../../ledger/format";
import { Banner, Button, EmptyState, Meter, Page, SearchInput, Select, Skeleton, StatusPill, Table, statusLabel, type Column } from "../../ledger/ui";
import { needsAttention, nextSort, sortClients, type Sort, type SortKey } from "./clients";

const STATUSES: CompanyStatus[] = ["active", "trial", "past_due", "suspended", "cancelled"];
type Filter = CompanyStatus | "all" | "attention";

const columns: Column<CompanyRow>[] = [
  { key: "name", header: "Client", cell: (c) => c.name, width: "24%", mobile: "title", sortable: true },
  // Sorting this column puts the soonest end date first; the date itself is shown under the status of a trial or an unpaid client.
  { key: "ends", header: "Status / ends", cell: (c) => <><StatusPill status={c.status} />{(c.status === "trial" || c.status === "past_due") && c.access_until && <span className="lg-sub">{Date.parse(c.access_until) < Date.now() ? "ended" : "ends"} {day(c.access_until, c.timezone)}</span>}</>, mobile: "aside", sortable: true },
  { key: "plan", header: "Plan", cell: (c) => c.plan?.name ?? "No plan", mobile: "bare" },
  { key: "people", header: "People", align: "right", cell: (c) => <span className="lg-num">{c.people}/{c.seats}</span> },
  { key: "setup", header: "Setup", align: "right", cell: (c) => (c.steps_done >= c.steps_total ? <span className="lg-num">Done</span> : <span className="lg-num">{c.steps_done} of {c.steps_total}</span>) },
  { key: "minutes", header: "AI minutes", width: "16%", cell: (c) => (!c.plan ? "—" : <Meter used={c.minutes_used} included={c.minutes_included} label={`AI minutes used by ${c.name}`} />), mobile: "wide" },
  { key: "last", header: "Last call", align: "right", cell: (c) => <span className="lg-num">{c.last_call_at ? dayTime(c.last_call_at, c.timezone) : "No calls yet"}</span>, sortable: true },
];
const SORTS: { value: string; label: string }[] = [{ value: "", label: "Sort: as listed" }, { value: "name:asc", label: "Sort: name, A to Z" }, { value: "last:desc", label: "Sort: last call, newest" }, { value: "ends:asc", label: "Sort: ends soonest" }];

/** `clients` undefined = loading. `error` replaces the list only when there is nothing older to show. */
export function ClientsView({ clients, error, onRetry, onOpen, onNew }: { clients?: CompanyRow[]; error?: boolean; onRetry: () => void; onOpen: (id: string) => void; onNew: () => void }) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort | null>(null);
  const shown = useMemo(() => {
    const words = text.trim().toLowerCase();
    return sortClients(clients?.filter((c) => (status === "all" || (status === "attention" ? needsAttention(c) : c.status === status)) && c.name.toLowerCase().includes(words)) ?? [], sort);
  }, [clients, text, status, sort]);
  const count = (s: CompanyStatus) => clients?.filter((c) => c.status === s).length ?? 0;

  return <Page title="Clients" eyebrow={clients ? `${clients.length} ${clients.length === 1 ? "company" : "companies"} · ${count("active")} active` : "Every company on Callflow"} actions={<Button variant="accent" onClick={onNew}><Plus size={15} weight="bold" />New client</Button>}>
    {error && <Banner tone="danger" action={{ label: "Try again", onClick: onRetry }}>Couldn't load clients. Check your connection and try again.</Banner>}
    {!clients ? !error && <Skeleton rows={8} />
      : clients.length === 0 ? <EmptyState icon={Buildings} title="No clients yet" action={<Button variant="outline" onClick={onNew}>Create the first client</Button>}>Set up a company, its owner and its team in about five minutes.</EmptyState>
      : <div>
        <div className="lg-toolbar" style={{ marginBottom: 18 }}>
          <SearchInput type="search" icon={<MagnifyingGlass size={16} />} placeholder="Search clients" aria-label="Search clients" value={text} onChange={(event) => setText(event.target.value)} />
          <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: "all", label: "All statuses" }, { value: "attention", label: `Needs attention (${clients.filter((c) => needsAttention(c)).length})` }, ...STATUSES.map((s) => ({ value: s, label: `${statusLabel(s)} (${count(s)})` }))]} />
          {/* The table's own headings do this on a wide screen; a phone has no headings. */}
          <span className="lg-m-only" style={{ flex: "1 1 140px" }}><Select aria-label="Sort by" value={sort ? `${sort.key}:${sort.dir}` : ""} onChange={(value) => setSort(value ? { key: value.split(":")[0] as SortKey, dir: value.endsWith("asc") ? "asc" : "desc" } : null)} options={SORTS} /></span>
        </div>
        {shown.length ? <Table label="Clients" columns={columns} rows={shown} rowKey={(c) => c.id} onRowClick={(c) => onOpen(c.id)} sort={sort} onSort={(key) => setSort(nextSort(sort, key as SortKey))} />
          : <EmptyState icon={MagnifyingGlass} title="No client matches" action={<Button variant="outline" onClick={() => { setText(""); setStatus("all"); }}>Clear search</Button>}>Try part of the name, or another status.</EmptyState>}
      </div>}
  </Page>;
}

/** Shown in its loading state until stream 3A connects GET /api/platform/companies. */
export default function ClientsPage() {
  const navigate = useNavigate();
  return <ClientsView onRetry={() => {}} onOpen={(id) => navigate(`/platform/clients/${id}`)} onNew={() => navigate("/platform/new")} />;
}
