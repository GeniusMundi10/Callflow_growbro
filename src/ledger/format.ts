/** "+91 82523 14860" for Indian numbers (+91 or 91 plus 10 digits, or a bare 10-digit number); anything else is returned unchanged. */
export function groupPhone(value: string | null | undefined) {
  if (!value) return "—";
  const digits = value.replace(/[\s-]/g, "");
  const m = /^(?:\+?91)?(\d{10})$/.exec(digits);
  return m ? `+91 ${m[1].slice(0, 5)} ${m[1].slice(5)}` : value;
}

const IST = "Asia/Kolkata";

/** Whole paise to "₹12,500" (paise shown only when there are any). */
export function money(paise: number | null | undefined) {
  if (paise == null) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(paise / 100);
}

/** "22 Dec", with the year only when it isn't this year. */
export function day(iso: string | null | undefined, timeZone = IST) {
  if (!iso) return "—";
  const date = new Date(iso), year = (d: Date) => d.toLocaleDateString("en-IN", { year: "numeric", timeZone });
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone, ...(year(date) === year(new Date()) ? {} : { year: "numeric" }) });
}

/** "Today, 4:12 pm" · "Yesterday, 4:12 pm" · "22 Dec, 4:12 pm". */
export function dayTime(iso: string | null | undefined, timeZone = IST) {
  if (!iso) return "—";
  const date = new Date(iso), key = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const word = key(date) === key(new Date()) ? "Today" : key(date) === key(new Date(Date.now() - 864e5)) ? "Yesterday" : day(iso, timeZone);
  return `${word}, ${date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone }).toLowerCase()}`;
}

/** Last second of a picked date ("2026-12-31") where the company is, as ISO. */
export function endOfDay(date: string, timeZone = IST) {
  const utc = Date.parse(`${date}T23:59:59Z`);
  const offset = Date.parse(`${new Date(utc).toLocaleString("en-US", { timeZone })} UTC`) - utc;
  return new Date(utc - offset).toISOString();
}
