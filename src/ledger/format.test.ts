import { describe, expect, it } from "vitest";
import { day, endOfDay, groupPhone, money } from "./format";

describe("groupPhone", () => {
  it("groups Indian numbers as +91 XXXXX XXXXX", () => {
    expect(groupPhone("+919900000118")).toBe("+91 99000 00118");
    expect(groupPhone("919900000118")).toBe("+91 99000 00118");
    expect(groupPhone("9900000118")).toBe("+91 99000 00118");
    expect(groupPhone("+91 11400 00642")).toBe("+91 11400 00642");
  });
  it("leaves other values alone", () => {
    expect(groupPhone("+14155550100")).toBe("+14155550100");
    expect(groupPhone("1001")).toBe("1001");
    expect(groupPhone(null)).toBe("—");
  });
});

describe("money and dates", () => {
  it("writes paise as rupees with Indian grouping", () => {
    expect(money(1250000)).toBe("₹12,500");
    expect(money(12500050)).toBe("₹1,25,000.50");
    expect(money(0)).toBe("₹0");
    expect(money(null)).toBe("—");
  });
  it("uses the company's date, not the browser's", () => {
    const lateEvening = `${new Date().getUTCFullYear()}-03-21T20:00:00Z`;
    expect(day(lateEvening, "Asia/Kolkata")).toBe("22 Mar");
    expect(day(lateEvening, "Europe/London")).toBe("21 Mar");
    expect(day("2020-03-21T20:00:00Z")).toBe("22 Mar 2020");
    expect(endOfDay("2026-12-31", "Asia/Kolkata")).toBe("2026-12-31T18:29:59.000Z");
    expect(endOfDay("2026-12-31", "America/New_York")).toBe("2027-01-01T04:59:59.000Z");
  });
});
