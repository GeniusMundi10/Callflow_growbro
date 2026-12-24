import { afterEach, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ SUPABASE_URL: "https://project.example", SUPABASE_KEY: "public-key", accessTokenForData: async () => "user-token" }));
import { startRealtime } from "./realtime";

afterEach(() => vi.unstubAllGlobals());

it("joins the live channel as the signed-in person, not as anon", async () => {
  const sent: string[] = [];
  class FakeSocket {
    readyState = 0;
    onopen?: (event: unknown) => void;
    onclose?: (event: unknown) => void;
    constructor() { setTimeout(() => { this.readyState = 1; this.onopen?.({}); }); }
    send(message: string) { sent.push(message); }
    close() { this.readyState = 3; this.onclose?.({}); }
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal("window", { addEventListener: vi.fn(), setInterval, clearInterval, setTimeout, clearTimeout });
  const stop = startRealtime();
  await vi.waitFor(() => expect(sent.some((message) => message.includes("phx_join"))).toBe(true), { timeout: 5000 });
  expect(sent.find((message) => message.includes("phx_join"))).toContain("user-token");
  stop();
});
