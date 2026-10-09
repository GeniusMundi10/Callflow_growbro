import { describe, expect, it } from "vitest";
import { nativeCors } from "./nativeCors.js";
function res() { return { code: 200, headers: {} as Record<string, string>, setHeader(key: string, value: string) { this.headers[key] = value; }, status(code: number) { this.code = code; return this; }, json() { return this; }, end() { return this; } }; }
describe("native API CORS", () => {
  it("allows Android preflight", () => { const response = res(); expect(nativeCors({ method: "OPTIONS", headers: { origin: "https://localhost" } }, response, "POST")).toBe(true); expect(response.code).toBe(204); });
  it("keeps authenticated requests in the normal handler", () => { expect(nativeCors({ method: "POST", headers: { origin: "https://localhost" } }, res(), "POST")).toBe(false); });
  it("blocks other browser origins", () => { const response = res(); expect(nativeCors({ method: "POST", headers: { origin: "https://external.example" } }, response, "POST")).toBe(true); expect(response.code).toBe(403); });
});
