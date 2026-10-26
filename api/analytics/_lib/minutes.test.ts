import { describe, expect, it } from "vitest";
import { normalizeMinutes } from "./minutes.js";

describe("normalizeMinutes", () => {
  it("keeps valid fields and drops bad dates, empty items and non-strings", () => {
    const result = normalizeMinutes({
      summary: "  Onboarding plan agreed. ",
      meetingTitle: null,
      attendees: [{ name: "Asha", role: "HR" }, { name: "  ", role: null }, null],
      topics: ["Onboarding", 5, ""],
      decisions: ["Start on 1 Nov"],
      actionItems: [
        { task: "Send offer letter", owner: "Asha", dueDate: "2026-10-20" },
        { task: "Book laptop", owner: null, dueDate: "tomorrow" },
        { task: "", owner: "X", dueDate: null },
        { task: "Bad date", owner: null, dueDate: "2026-02-31" },
      ],
      nextFollowUpDate: "2026-10-25T10:00:00Z",
      nextSteps: "Asha sends the letter.",
    });
    expect(result.summary).toBe("Onboarding plan agreed.");
    expect(result.attendees).toEqual([{ name: "Asha", role: "HR" }]);
    expect(result.topics).toEqual(["Onboarding"]);
    expect(result.action_items.map((item) => [item.task, item.due_date, item.status])).toEqual([
      ["Send offer letter", "2026-10-20", "open"], ["Book laptop", null, "open"], ["Bad date", null, "open"],
    ]);
    expect(result.next_follow_up_date).toBe("2026-10-25");
  });
  it("falls back safely on garbage", () => {
    expect(normalizeMinutes({})).toMatchObject({ summary: "No usable conversation", attendees: [], action_items: [], next_follow_up_date: null });
  });
});
