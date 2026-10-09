import { apiUrl } from "./apiUrl";
import { validateRegistration, type RegistrationInput } from "./registration";

export async function registerAccount(input: RegistrationInput) {
  const validated = validateRegistration(input);
  let response: Response;
  try {
    response = await fetch(apiUrl("/api/auth/register"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(validated) });
  } catch { throw new Error("Registration service is temporarily unreachable. Please try again."); }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to create the account. Please try again.");
  return { verification_required: true, message: "Check your ELT work inbox to verify your email, then sign in." };
}
