export const TEAMS = ["sales", "hr", "ops", "marketing", "admin", "founders_office", "accounts", "technical"] as const;
export const TEAM_LABELS: Record<(typeof TEAMS)[number], string> = { sales: "Sales", hr: "HR", ops: "Operations", marketing: "Marketing", admin: "Admin", founders_office: "Founders Office", accounts: "Accounts", technical: "Technical" };
export type Team = (typeof TEAMS)[number];
export type RegistrationInput = { full_name: string; email: string; mobile: string; password: string; team: Team; username: string };
export const USERNAME_PATTERN = /^[a-z][a-z0-9._-]{1,29}$/;

export function validateRegistration(value: unknown): RegistrationInput {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const full_name = typeof input.full_name === "string" ? input.full_name.trim().replace(/\s+/g, " ") : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const phone = typeof input.mobile === "string" ? input.mobile.trim().replace(/[\s()-]/g, "") : "";
  const mobile = phone.startsWith("+91") ? phone.slice(3) : phone.length === 12 && phone.startsWith("91") ? phone.slice(2) : phone;
  const password = typeof input.password === "string" ? input.password : "";
  if (!/^[a-z0-9]+(?:[._+-][a-z0-9]+)*@eltcorporate\.com$/.test(email) || email.length > 254) throw new Error("Use your @eltcorporate.com work email address.");
  if (full_name.length < 2 || full_name.length > 100 || /[\u0000-\u001f\u007f]/.test(full_name)) throw new Error("Enter your full name (2–100 characters).");
  if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error("Enter a valid 10-digit Indian mobile number.");
  if (password.length < 8 || password.length > 128) throw new Error("Choose a password with 8–128 characters.");
  const team = TEAMS.find((candidate) => candidate === input.team) ?? "sales";
  const username = typeof input.username === "string" ? input.username.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username)) throw new Error("Choose a username of 2–30 characters: start with a letter, then letters, numbers, dots, dashes or underscores.");
  return { full_name, email, mobile, password, team, username };
}
