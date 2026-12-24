import { describe, expect, it } from "vitest";
import { callerNameFor } from "./_lib.js";

const std = "20261026_151355_whatsappbusiness_unknown_unknown.ogg";

describe("callerNameFor", () => {
  it("reads the contact name the embedded recorder put at the end of its own file name", () => {
    expect(callerNameFor(null, null, std, "20261026_151355.046+0530_voip-WhatsAppBusiness_unknown_unknown_Amit Kumar.ogg")).toBe("Amit Kumar");
    expect(callerNameFor(null, null, std, "20261024_173441.986+0530_voip-WhatsApp_unknown_unknown_VED MD-15 TN.ogg")).toBe("VED MD-15 TN");
    expect(callerNameFor(null, null, std, "20261026_124250.879+0530_voip-WhatsApp_unknown_unknown_Bhawna👸🏻 FSSAI CENTRAL.ogg")).toBe("Bhawna👸🏻 FSSAI CENTRAL");
  });
  it("ignores scraped text that is not a caller and falls back to a label", () => {
    expect(callerNameFor(null, null, std, "20261026_152909.005+0530_voip-WhatsAppBusiness_unknown_unknown_Screenshot saved.ogg")).toBe("WhatsApp Business call");
  });
  it("labels a WhatsApp recording with no name and no number", () => {
    expect(callerNameFor(null, null, std, "20261026_152909.005+0530_voip-WhatsAppBusiness_unknown_unknown.ogg")).toBe("WhatsApp Business call");
    expect(callerNameFor("", "", "20261026_152909_whatsapp_in_unknown.ogg")).toBe("WhatsApp call");
  });
  it("keeps a call-log contact name and never labels a call that has a number", () => {
    expect(callerNameFor("  Gaurav  ", null, std, "x_voip-WhatsApp_unknown_unknown_Other.ogg")).toBe("Gaurav");
    expect(callerNameFor(null, "+918500000138", std, "x_voip-WhatsApp_unknown_8500000138.ogg")).toBeNull();
  });
  it("leaves ordinary phone calls alone", () => {
    expect(callerNameFor(null, null, "20261026_150420_other_out_7840078221.m4a", "Call recording 7840078221_261026_150420.m4a")).toBeNull();
    expect(callerNameFor(null, null, undefined)).toBeNull();
  });
  it("keeps the contact name when the app also sends the number it found", () => {
    expect(callerNameFor("Amit Kumar", "919700000133", std, "x_voip-WhatsAppBusiness_unknown_unknown_Amit Kumar.ogg")).toBe("Amit Kumar");
  });
});
