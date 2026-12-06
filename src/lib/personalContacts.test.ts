import { describe, expect, it } from "vitest";
import { addManualNumber, isBlocked, numberKey, toggleContact } from "./personalContacts";

describe("personal contacts list", () => {
  it("compares numbers the way the phone does", () => {
    expect(numberKey("+91 98765-43210")).toBe("9876543210");
    expect(numberKey("09876543210")).toBe("9876543210");
  });

  it("toggles a contact on and off by any of its numbers", () => {
    const mom = { name: "Mom", numbers: ["+919876543210", "011 2345 6789"] };
    const on = toggleContact([], mom);
    expect(on).toHaveLength(1);
    expect(isBlocked(on, { name: "Mom (work)", numbers: ["01123456789"] })).toBe(true);
    expect(toggleContact(on, { name: "Mom", numbers: ["9876543210"] })).toEqual([]);
  });

  it("adds a typed number once and rejects too-short input", () => {
    const one = addManualNumber([], "98765 43210");
    expect(one).toHaveLength(1);
    expect(addManualNumber(one, "+91 9876543210")).toBe(one);
    expect(addManualNumber([], "123")).toEqual([]);
  });
});
