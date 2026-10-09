import { describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { apiUrl } from "./apiUrl";
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: vi.fn() } }));
describe("shared web/native API origin", () => {
  it("leaves web requests same-origin", () => { vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false); expect(apiUrl("/api/auth/register")).toBe("/api/auth/register"); });
  it("uses canonical production for bundled Android APIs", () => { vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true); expect(apiUrl("/api/webrtc/credentials")).toBe("https://callflow.eltcorporate.com/api/webrtc/credentials"); });
});
