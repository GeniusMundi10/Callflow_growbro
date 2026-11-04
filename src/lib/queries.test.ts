import { afterEach, describe, expect, it, vi } from "vitest";

const fetchCallDay = vi.fn();
vi.mock("./telephony", async (importOriginal) => ({ ...(await importOriginal<typeof import("./telephony")>()), fetchCallDay }));
vi.mock("./zohoSync", async (importOriginal) => ({ ...(await importOriginal<typeof import("./zohoSync")>()), fetchZohoCallsByKeys: vi.fn(async () => []) }));

const { callsKey, fetchNewestCalls, isCallHistoryComplete, loadOlderCalls, startBackgroundFill } = await import("./queries");
const { queryClient } = await import("./liveData");
const { istDayStart } = await import("./telephony");

const call = (id: string, startedAt: string) => ({ id, started_at: startedAt, created_at: startedAt });
const day = (iso: string) => istDayStart(Date.parse(iso));

afterEach(() => { queryClient.clear(); fetchCallDay.mockReset(); });

describe("istDayStart", () => {
  it("cuts days at Indian midnight, not UTC midnight", () => {
    // 2026-10-13 23:30 IST is 18:00 UTC; its day starts 2026-10-13 00:00 IST = 2026-10-12 18:30 UTC.
    expect(new Date(istDayStart(Date.parse("2026-10-13T18:00:00Z"))).toISOString()).toBe("2026-10-12T18:30:00.000Z");
    // Five minutes later it is already the 14th in India.
    expect(new Date(istDayStart(Date.parse("2026-10-13T18:35:00Z"))).toISOString()).toBe("2026-10-13T18:30:00.000Z");
  });
});

describe("loadOlderCalls", () => {
  it("does nothing until the first page has set the day cursor", async () => {
    expect(await loadOlderCalls("Nobody")).toBe(false);
    expect(fetchCallDay).not.toHaveBeenCalled();
  });

  it("loads the previous day before the oldest loaded one, shares one request, and stops at the end of history", async () => {
    // First page: the newest day. Its queryFn sets the cursor; the Call logs page then starts the background fill.
    fetchCallDay
      .mockResolvedValueOnce({ calls: [call("today", "2026-10-13T05:00:00Z")], dayStart: day("2026-10-13T05:00:00Z") })
      .mockResolvedValueOnce({ calls: [call("older", "2026-10-10T05:00:00Z")], dayStart: day("2026-10-10T05:00:00Z") })
      .mockResolvedValue({ calls: [], dayStart: null });
    await queryClient.fetchQuery({ queryKey: callsKey("Asha"), queryFn: () => fetchNewestCalls("Asha") });
    // Dashboards never start the fill: after the first page only that one request has been made.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchCallDay).toHaveBeenCalledTimes(1);
    // The Call logs page starts it: exactly one older day (BACKGROUND_DAYS = 1), then it stops, and a second start does nothing.
    startBackgroundFill("Asha");
    startBackgroundFill("Asha");
    await vi.waitFor(() => expect(fetchCallDay).toHaveBeenCalledTimes(2));
    expect(isCallHistoryComplete("Asha")).toBe(false);
    expect(await loadOlderCalls("Asha")).toBe(false); // scrolling on: no older day, history ends
    expect(isCallHistoryComplete("Asha")).toBe(true);

    expect(fetchCallDay).toHaveBeenNthCalledWith(1, "Asha");
    expect(fetchCallDay).toHaveBeenNthCalledWith(2, "Asha", day("2026-10-13T05:00:00Z")); // before today's start
    expect(fetchCallDay).toHaveBeenNthCalledWith(3, "Asha", day("2026-10-10T05:00:00Z")); // skipped the empty days
    expect(queryClient.getQueryData<Array<{ id: string }>>(callsKey("Asha"))!.map((row) => row.id)).toEqual(["today", "older"]);

    expect(await loadOlderCalls("Asha")).toBe(false); // history ended: no further requests
    expect(fetchCallDay).toHaveBeenCalledTimes(3);
  });
});


describe("callRangeBounds", async () => {
  const { callRangeBounds } = await import("./telephony");
  const now = Date.parse("2026-10-14T06:00:00Z"); // 11:30 IST on 14 Oct
  const todayIst = Date.parse("2026-10-13T18:30:00Z"); // 14 Oct 00:00 IST
  it("uses IST days: today, yesterday and the last 7 days including today", () => {
    expect(callRangeBounds("today", now)).toEqual({ from: todayIst, to: Infinity });
    expect(callRangeBounds("yesterday", now)).toEqual({ from: todayIst - 864e5, to: todayIst });
    expect(callRangeBounds("week", now)).toEqual({ from: todayIst - 6 * 864e5, to: Infinity });
  });
});
