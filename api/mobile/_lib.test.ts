import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEVICE_TOKEN_DAYS, issueDeviceToken, mayStoreCall, mobileStoragePath, numberTail, recordingContentType, safeFilename, storedFilename, verifyDeviceToken } from "./_lib.js";

process.env.CALLFLOW_SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
const COMPANY = "11111111-1111-4111-8111-111111111111";

describe("mobile recording metadata", () => {
  it("normalizes Samsung m4a recordings to the Supabase-supported MIME type", () => {
    expect(recordingContentType("Call_6207575711_260930_113538.m4a", "audio/mpeg")).toBe("audio/mp4");
  });

  it("keeps a valid provided MIME type for supported extensions", () => {
    expect(recordingContentType("call.mp3", "audio/mpeg")).toBe("audio/mpeg");
  });

  it("sanitizes named recording filenames without removing the extension", () => {
    expect(safeFilename("Call 6207575711_260930_113538.m4a")).toBe("Call_6207575711_260930_113538.m4a");
  });
});

describe("stored names", () => {
  it("differ per record, keep the extension and sit in the company's folder", () => {
    const a = storedFilename("mobile:agent-a:1", "20261026_in_123.m4a");
    expect(a).toMatch(/^20261026_in_123_[0-9a-f]{10}\.m4a$/);
    expect(storedFilename("mobile:agent-b:1", "20261026_in_123.m4a")).not.toBe(a);
    expect(mobileStoragePath(COMPANY, "agent-a", "mobile:agent-a:1", a).startsWith(`${COMPANY}/mobile/agent-a/`)).toBe(true);
  });
});

describe("device tokens for the background worker", () => {
  const signed = (data: object) => {
    const key = createHmac("sha256", Buffer.alloc(32, 7)).update("callflow-device-token-v1").digest();
    const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
    return `dt.${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
  };

  it("round-trips agent, company and version, and rejects tampering and expiry", () => {
    const { token } = issueDeviceToken("agent-1", COMPANY, 3, 1_000);
    expect(verifyDeviceToken(token, 2_000)).toEqual({ agentId: "agent-1", companyId: COMPANY, version: 3 });
    expect(verifyDeviceToken(token.slice(0, -2) + "xx", 2_000)).toBeNull();
    expect(verifyDeviceToken("dt.bad", 2_000)).toBeNull();
    expect(verifyDeviceToken("eyJ.supabase.jwt", 2_000)).toBeNull();
    expect(verifyDeviceToken(token, 1_000 + DEVICE_TOKEN_DAYS * 86_400_000 + 1)).toBeNull();
  });

  it("refuses a correctly signed token that names no company", () => {
    expect(verifyDeviceToken(signed({ a: "agent-1", e: Date.now() + 1e6 }))).toBeNull();
    expect(verifyDeviceToken(signed({ a: "agent-1", c: "everyone", e: Date.now() + 1e6 }))).toBeNull();
    expect(verifyDeviceToken(signed({ a: "agent-1", c: COMPANY, e: Date.now() + 1e6 }))).not.toBeNull();
  });

  it("says 503 without the server key", () => {
    const key = process.env.CALLFLOW_SECRETS_KEY;
    delete process.env.CALLFLOW_SECRETS_KEY;
    expect(() => issueDeviceToken("agent-1", COMPANY)).toThrow(expect.objectContaining({ statusCode: 503 }));
    process.env.CALLFLOW_SECRETS_KEY = key;
  });
});

describe("number matching", () => {
  it("compares phone numbers by their last 10 digits regardless of formatting", () => {
    expect(numberTail("+91 11 4000 0647")).toBe("1140000647");
    expect(numberTail("01140000647")).toBe("1140000647");
    expect(numberTail("+911140000647")).toBe(numberTail("1140000647"));
    expect(numberTail(null)).toBe("");
  });
});

describe("which handset calls may be stored", () => {
  const lines = ["1140000647"];
  const caller = (companyPhone: boolean, everyCall: boolean) => ({ agent: { sync_all_calls: companyPhone }, company: { upload_all_calls: everyCall } });
  it("stores calls with a company line for everyone", () => {
    expect(mayStoreCall(caller(false, false), "+911140000647", lines)).toBe(true);
  });
  it("stores other numbers only from a company phone or when the company stores every call", () => {
    expect(mayStoreCall(caller(false, false), "+919876543210", lines)).toBe(false);
    expect(mayStoreCall(caller(false, false), null, lines)).toBe(false);
    expect(mayStoreCall(caller(true, false), "+919876543210", lines)).toBe(true);
    expect(mayStoreCall(caller(false, true), "+919876543210", lines)).toBe(true);
  });
});
