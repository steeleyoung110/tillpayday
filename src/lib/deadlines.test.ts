import { describe, expect, it } from "vitest";
import { deadlineState, groupDeadlines, isISODate, nextDue, parseDeadline, remindKey, whenLabel, type Deadline } from "./deadlines";

const dl = (over: Partial<Deadline>): Deadline => ({
  id: "d1",
  property_id: null,
  title: "Insurance",
  category: "insurance",
  due_date: "2027-01-01",
  repeat: "yearly",
  remind_days: [60, 30, 7],
  notes: null,
  done_at: null,
  last_done_on: null,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("parseDeadline", () => {
  it("accepts a full form and maps the reminder preset", () => {
    const r = parseDeadline({ title: "  Building   insurance ", category: "insurance", due_date: "2027-02-01", repeat: "yearly", remind: "90-30-7", notes: " Policy #123 ", property_id: "7b83801b-d4a9-43fb-bec4-affa683cf74c" });
    expect(r).toEqual({ ok: true, value: { title: "Building insurance", category: "insurance", due_date: "2027-02-01", repeat: "yearly", remind_days: [90, 30, 7], notes: "Policy #123", property_id: "7b83801b-d4a9-43fb-bec4-affa683cf74c" } });
  });
  it("defaults type, repeat and reminders; empty property is none", () => {
    const r = parseDeadline({ title: "Tax", due_date: "2027-04-15", property_id: "" });
    expect(r).toMatchObject({ ok: true, value: { category: "other", repeat: "none", remind_days: [60, 30, 7], property_id: null, notes: null } });
  });
  it("refuses bad input", () => {
    expect(parseDeadline({ title: " ", due_date: "2027-01-01" })).toMatchObject({ ok: false });
    expect(parseDeadline({ title: "x", due_date: "2027-02-30" })).toMatchObject({ ok: false, error: "Pick a due date." });
    expect(parseDeadline({ title: "x", due_date: "2027-01-01", category: "party" })).toMatchObject({ ok: false });
    expect(parseDeadline({ title: "x", due_date: "2027-01-01", repeat: "daily" })).toMatchObject({ ok: false });
    expect(parseDeadline({ title: "x", due_date: "2027-01-01", remind: "1-2-3" })).toMatchObject({ ok: false });
    expect(parseDeadline({ title: "x", due_date: "2027-01-01", property_id: "../x" })).toMatchObject({ ok: false });
    expect(parseDeadline({ title: "x".repeat(121), due_date: "2027-01-01" })).toMatchObject({ ok: false });
  });
  it("isISODate and remindKey", () => {
    expect(isISODate("2028-02-29")).toBe(true);
    expect(isISODate("2027-02-29")).toBe(false);
    expect(remindKey([7, 30])).toBe("30-7");
    expect(remindKey([5])).toBe("60-30-7");
  });
});

describe("nextDue", () => {
  it("rolls forward and clamps month ends", () => {
    expect(nextDue("2027-01-31", "monthly")).toBe("2027-02-28");
    expect(nextDue("2027-11-30", "quarterly")).toBe("2028-02-29");
    expect(nextDue("2028-02-29", "yearly")).toBe("2029-02-28");
    expect(nextDue("2027-12-15", "monthly")).toBe("2028-01-15");
    expect(nextDue("2027-05-01", "none")).toBe("2027-05-01");
  });
});

describe("deadlineState", () => {
  const today = "2026-12-15";
  it("classifies by reminder windows", () => {
    expect(deadlineState(dl({ due_date: "2026-12-10" }), today)).toEqual({ state: "overdue", days: -5 });
    expect(deadlineState(dl({ due_date: "2026-12-15" }), today).state).toBe("today");
    expect(deadlineState(dl({ due_date: "2026-12-20" }), today).state).toBe("soon");
    expect(deadlineState(dl({ due_date: "2027-01-20" }), today).state).toBe("warning");
    expect(deadlineState(dl({ due_date: "2027-03-01" }), today).state).toBe("later");
    expect(deadlineState(dl({ due_date: "2027-03-01", remind_days: [90, 30, 7] }), today).state).toBe("warning");
    // Within 30 days is amber even between reminder steps; outside a short window shows nothing.
    expect(deadlineState(dl({ due_date: "2026-12-28" }), today).state).toBe("soon");
    expect(deadlineState(dl({ due_date: "2027-01-04", remind_days: [7, 1] }), today).state).toBe("later");
    expect(deadlineState(dl({ due_date: "2026-12-20", remind_days: [7, 1] }), today).state).toBe("soon");
    expect(deadlineState(dl({ due_date: "2026-12-01", done_at: "2026-12-01T00:00:00Z", repeat: "none" }), today).state).toBe("done");
  });
  it("labels", () => {
    expect([whenLabel(0), whenLabel(1), whenLabel(-1), whenLabel(-3), whenLabel(12), whenLabel(200)]).toEqual([
      "Due today",
      "Due tomorrow",
      "1 day overdue",
      "3 days overdue",
      "Due in 12 days",
      "Due in about 7 months",
    ]);
  });
});

describe("groupDeadlines", () => {
  it("splits overdue / next 30 days / later / done, soonest first", () => {
    const g = groupDeadlines(
      [
        dl({ id: "a", due_date: "2027-06-01" }),
        dl({ id: "b", due_date: "2026-12-01" }),
        dl({ id: "c", due_date: "2027-01-10" }),
        dl({ id: "d", due_date: "2026-12-20" }),
        dl({ id: "e", due_date: "2026-11-01", repeat: "none", done_at: "2026-11-01T10:00:00Z" }),
      ],
      "2026-12-15",
    );
    expect([g.overdue, g.next30, g.later, g.done].map((x) => x.map((d) => d.id))).toEqual([["b"], ["d", "c"], ["a"], ["e"]]);
  });
});
