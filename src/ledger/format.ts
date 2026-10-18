/** "+91 82523 14860" for Indian numbers (+91 or 91 plus 10 digits, or a bare 10-digit number); anything else is returned unchanged. */
export function groupPhone(value: string | null | undefined) {
  if (!value) return "—";
  const digits = value.replace(/[\s-]/g, "");
  const m = /^(?:\+?91)?(\d{10})$/.exec(digits);
  return m ? `+91 ${m[1].slice(0, 5)} ${m[1].slice(5)}` : value;
}
