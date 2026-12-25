import { day } from "../../ledger/format";

const key = (iso: string, zone: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: zone });

/** Whole days from the current end date (an ISO time) to a picked one ("2026-12-31"), counted on the calendar where the company is. */
export const daysFrom = (current: string, picked: string, zone: string) => Math.round((Date.parse(picked) - Date.parse(key(current, zone))) / 864e5);

/** What changing the end date would do, in words, before it is saved. `picked` null = no end date; undefined = nothing chosen yet. */
export function endDateNote(current: string | null, picked: string | null | undefined, zone: string): string | null {
  if (picked === undefined || picked === "") return null;
  if (current === null) return "This client has no end date now";
  if (picked === null) return `Removes the end date. It ends on ${day(current, zone)} now`;
  const days = daysFrom(current, picked, zone);
  if (!days) return "The same day as now";
  return `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} ${days < 0 ? "earlier" : "later"} than now`;
}
