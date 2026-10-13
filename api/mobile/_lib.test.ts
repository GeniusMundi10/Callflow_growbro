import { describe, expect, it } from "vitest";
import { DEVICE_TOKEN_DAYS, issueDeviceToken, mayStoreCall, numberTail, recordingContentType, safeFilename, verifyDeviceToken } from "./_lib.js";

process.env.CALLINGFLOW_SUPABASE_URL = "https://example.test";
process.env.CALLINGFLOW_SUPABASE_SERVICE_ROLE_KEY = "fixture-service-key";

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

describe("device tokens for the background worker", () => {
  it("round-trips an agent id and rejects tampering and expiry", () => {
    const { token } = issueDeviceToken("agent-1", 1_000);
    expect(verifyDeviceToken(token, 2_000)).toBe("agent-1");
    expect(verifyDeviceToken(token.slice(0, -2) + "xx", 2_000)).toBeNull();
    expect(verifyDeviceToken("dt.bad", 2_000)).toBeNull();
    expect(verifyDeviceToken("eyJ.supabase.jwt", 2_000)).toBeNull();
    expect(verifyDeviceToken(token, 1_000 + DEVICE_TOKEN_DAYS * 86_400_000 + 1)).toBeNull();
  });
});

describe("ELT number matching", () => {
  it("compares phone numbers by their last 10 digits regardless of formatting", () => {
    expect(numberTail("+91 11 4445 4647")).toBe("1144454647");
    expect(numberTail("01144454647")).toBe("1144454647");
    expect(numberTail("+911144454647")).toBe(numberTail("1144454647"));
    expect(numberTail(null)).toBe("");
  });
});

describe("which handset calls may be stored", () => {
  const elt = ["1144454647"];
  it("stores ELT-number calls for every agent", () => {
    expect(mayStoreCall({}, "+911144454647", elt)).toBe(true);
  });
  it("blocks other numbers unless the phone is marked as a company phone", () => {
    expect(mayStoreCall({}, "+919876543210", elt)).toBe(false);
    expect(mayStoreCall({ sync_all_calls: false }, "+919876543210", elt)).toBe(false);
    expect(mayStoreCall({ sync_all_calls: true }, "+919876543210", elt)).toBe(true);
  });
});
