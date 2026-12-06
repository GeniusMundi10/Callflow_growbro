import type { PersonalContact } from "./mobileCallSync";

/** Same rule as the phone (RecordingMatcher.digits): the last 10 digits, ignoring leading zeros and the 91 country code. */
export function numberKey(value: string): string {
  let d = value.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  return d.length > 10 ? d.slice(-10) : d;
}

export function isBlocked(list: PersonalContact[], contact: PersonalContact): boolean {
  const keys = new Set(list.flatMap((c) => c.numbers.map(numberKey)));
  return contact.numbers.some((n) => keys.has(numberKey(n)));
}

/** Adds the contact, or removes it when one of its numbers is already on the list. */
export function toggleContact(list: PersonalContact[], contact: PersonalContact): PersonalContact[] {
  if (!isBlocked(list, contact)) return [...list, contact];
  const keys = new Set(contact.numbers.map(numberKey));
  return list.filter((c) => !c.numbers.some((n) => keys.has(numberKey(n))));
}

/** A typed-in number: needs at least 7 digits; ignored when it is already on the list. */
export function addManualNumber(list: PersonalContact[], raw: string): PersonalContact[] {
  const number = raw.trim();
  if (numberKey(number).length < 7) return list;
  const entry = { name: "", numbers: [number] };
  return isBlocked(list, entry) ? list : [...list, entry];
}
