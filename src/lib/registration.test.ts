import { describe, expect, it } from "vitest";
import { validateRegistration } from "./registration";
const valid = { full_name: "New Agent", email: "new.agent@eltcorporate.com", mobile: "9000000000", password: "test-password-only" };
describe("ELT registration validation", () => {
  it("normalizes email, names and +91 numbers", () => {
    expect(validateRegistration({ ...valid, email: " New.Agent@ELTCorporate.com ", full_name: " New   Agent ", mobile: "+91 90000 00000" })).toEqual(valid);
  });
  it.each(["new@gmail.com", "new@eltcorporate.com.evil.com", "new@sub.eltcorporate.com", "new@eltcorporate.com@evil.com", "@eltcorporate.com", "new@eltcorporateXcom"])("rejects non-ELT or malformed domain %s", (email) => {
    expect(() => validateRegistration({ ...valid, email })).toThrow("@eltcorporate.com");
  });
  it.each([{ full_name: "" }, { mobile: "123" }, { mobile: "5000000000" }, { password: "short" }])("requires valid profile and password %j", (patch) => {
    expect(() => validateRegistration({ ...valid, ...patch })).toThrow();
  });
  it("drops any requested role or activation flag", () => {
    expect(validateRegistration({ ...valid, role: "admin", active: true })).toEqual(valid);
  });
});
