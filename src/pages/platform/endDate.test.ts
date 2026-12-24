import { describe, expect, it } from "vitest";
import { endDateNote } from "./endDate";

const ends = "2026-12-31T18:29:59.000Z"; // the end of 31 Dec in Kolkata
describe("endDateNote", () => {
  it("says how a new date compares with the one now, counted in the company's own days", () => {
    expect(endDateNote(ends, "2026-12-23", "Asia/Kolkata")).toBe("8 days earlier than now");
    expect(endDateNote(ends, "2027-01-01", "Asia/Kolkata")).toBe("1 day later than now");
    expect(endDateNote(ends, "2026-12-31", "Asia/Kolkata")).toBe("The same day as now");
  });
  it("says so when there is no end date now, or when it is being removed", () => {
    expect(endDateNote(null, "2026-12-31", "Asia/Kolkata")).toBe("This client has no end date now");
    expect(endDateNote(null, null, "Asia/Kolkata")).toBe("This client has no end date now");
    expect(endDateNote(ends, null, "Asia/Kolkata")).toMatch(/^Removes the end date\. It ends on 31 Dec/); // the year follows when it isn't this one
  });
  it("stays quiet until something is chosen", () => { expect(endDateNote(ends, undefined, "Asia/Kolkata")).toBeNull(); expect(endDateNote(ends, "", "Asia/Kolkata")).toBeNull(); });
});
