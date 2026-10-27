import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeCors } from "./nativeCors.js";
function res() { return { code: 200, headers: {} as Record<string, string>, setHeader(key: string, value: string) { this.headers[key] = value; }, status(code: number) { this.code = code; return this; }, json() { return this; }, end() { return this; } }; }
describe("native API CORS", () => {
  it("allows Android preflight", () => { const response = res(); expect(nativeCors({ method: "OPTIONS", headers: { origin: "https://localhost" } }, response, "POST")).toBe(true); expect(response.code).toBe(204); });
  it("keeps authenticated requests in the normal handler", () => { expect(nativeCors({ method: "POST", headers: { origin: "https://localhost" } }, res(), "POST")).toBe(false); });
  it("blocks other browser origins", () => { const response = res(); expect(nativeCors({ method: "POST", headers: { origin: "https://external.example" } }, response, "POST")).toBe(true); expect(response.code).toBe(403); });
});

describe("local dev origins", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("allows the dev server on any port off Vercel", () => {
    expect(nativeCors({ method: "POST", headers: { origin: "http://localhost:5173" } }, res(), "POST")).toBe(false);
    expect(nativeCors({ method: "POST", headers: { origin: "http://127.0.0.1:3000" } }, res(), "POST")).toBe(false);
  });
  it("does not allow them on Vercel", () => {
    vi.stubEnv("VERCEL", "1");
    const response = res();
    expect(nativeCors({ method: "POST", headers: { origin: "http://localhost:5173" } }, response, "POST")).toBe(true);
    expect(response.code).toBe(403);
  });
});
