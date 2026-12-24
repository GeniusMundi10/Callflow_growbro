import { describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: vi.fn() } }));
vi.stubEnv("VITE_API_URL", "https://calls.example.test");
const { apiUrl } = await import("./apiUrl");
describe("shared web/native API origin", () => {
  it("leaves web requests same-origin", () => { vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false); expect(apiUrl("/api/auth/register")).toBe("/api/auth/register"); });
  it("sends the Android app to the address it was built for", () => { vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true); expect(apiUrl("/api/webrtc/credentials")).toBe("https://calls.example.test/api/webrtc/credentials"); });
});
