import { describe, expect, it } from "vitest";
import { groupPhone } from "./format";

describe("groupPhone", () => {
  it("groups Indian numbers as +91 XXXXX XXXXX", () => {
    expect(groupPhone("+919930478018")).toBe("+91 99304 78018");
    expect(groupPhone("919930478018")).toBe("+91 99304 78018");
    expect(groupPhone("9930478018")).toBe("+91 99304 78018");
    expect(groupPhone("+91 11444 54642")).toBe("+91 11444 54642");
  });
  it("leaves other values alone", () => {
    expect(groupPhone("+14155550100")).toBe("+14155550100");
    expect(groupPhone("1001")).toBe("1001");
    expect(groupPhone(null)).toBe("—");
  });
});
