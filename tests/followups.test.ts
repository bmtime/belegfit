import { describe, expect, it } from "vitest";
import { daysBetween, dueLabel, followUpBuckets } from "@/lib/followups";

const j = (id: string, follow_up_at: string | null, status = "applied") => ({ id, follow_up_at, status }) as { id: string; follow_up_at: string | null; status: "applied" };

describe("followUpBuckets", () => {
  const today = "2027-01-02";
  it("splits due (today or overdue) from this week, sorted by date", () => {
    const { due, soon } = followUpBuckets(
      [j("late", "2026-12-30"), j("today", "2027-01-02"), j("tue", "2027-01-05"), j("week", "2027-01-09"), j("later", "2027-01-10"), j("none", null)],
      today,
    );
    expect(due.map((x) => x.id)).toEqual(["late", "today"]);
    expect(soon.map((x) => x.id)).toEqual(["tue", "week"]);
  });

  it("ignores jobs that aren't open applications", () => {
    const { due, soon } = followUpBuckets([{ id: "a", follow_up_at: "2027-01-03", status: "rejected" } as never, j("b", "2027-01-03", "interview")], today);
    expect(due).toEqual([]);
    expect(soon.map((x: { id: string }) => x.id)).toEqual(["b"]);
  });
});

describe("labels", () => {
  it("counts days across month and year ends", () => {
    expect(daysBetween("2026-12-31", "2027-01-02")).toBe(2);
  });
  it("reads naturally", () => {
    expect(dueLabel("2027-01-01", "2027-01-02")).toBe("overdue by 1 day");
    expect(dueLabel("2027-01-02", "2027-01-02")).toBe("due today");
    expect(dueLabel("2027-01-03", "2027-01-02")).toBe("tomorrow");
    expect(dueLabel("2027-01-06", "2027-01-02")).toBe("in 4 days");
  });
});
