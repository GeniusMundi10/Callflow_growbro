import { describe, expect, it } from "vitest";
import { recordingContentType, safeFilename } from "./_lib.js";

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
