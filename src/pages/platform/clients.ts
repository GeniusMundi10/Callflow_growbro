import type { CompanyRow } from "../../contracts/platform";

export type SortKey = "name" | "last" | "ends";
export interface Sort { key: SortKey; dir: "asc" | "desc" }
const FIRST: Record<SortKey, Sort["dir"]> = { name: "asc", last: "desc", ends: "asc" }; // A to Z, newest call, soonest end

/** The first click on a heading sorts the useful way round; the next one flips it. */
export const nextSort = (now: Sort | null, key: SortKey): Sort => (now?.key === key ? { key, dir: now.dir === "asc" ? "desc" : "asc" } : { key, dir: FIRST[key] });

/** Clients with nothing to sort by (no call yet, no end date) always go last, whichever way round. */
export function sortClients(rows: CompanyRow[], sort: Sort | null): CompanyRow[] {
  if (!sort) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  const value = (c: CompanyRow) => (sort.key === "name" ? c.name.toLowerCase() : Date.parse((sort.key === "last" ? c.last_call_at : c.access_until) ?? "") || null);
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (typeof x === "string" ? x.localeCompare(y as string) : x - (y as number)) * sign;
  });
}

/** Payment due, ending within 7 days, over its AI minutes, or a setup step failed or isn't finished. A closed client needs nobody. */
export function needsAttention(c: CompanyRow, now = Date.now()) {
  if (c.status === "cancelled") return false;
  const ends = c.access_until ? Date.parse(c.access_until) : null;
  return c.status === "past_due" || (ends !== null && ends - now <= 7 * 864e5) || (c.minutes_used > 0 && c.minutes_used >= c.minutes_included) || c.steps_done < c.steps_total;
}
