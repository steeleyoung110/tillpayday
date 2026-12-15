import { describe, expect, it } from "vitest";
import { buildAlerts, pulse, type OverwatchInput } from "./overwatch";

const base: OverwatchInput = { today: "2026-12-14", chats: [], tickets: [], tasks: [], rent: [], leaseEnds: [] };
const ticket = (o: Partial<OverwatchInput["tickets"][number]>) => ({
  id: "t1", title: "Leak", category: "repair", urgency: "normal", status: "open", author_name: "Ana", last_activity_at: "2026-12-13T10:00:00Z", unread: true, ...o,
});
const task = (o: Partial<OverwatchInput["tasks"][number]>) => ({ id: "k1", title: "Pay water", due_date: "2026-12-10", done_at: null, where: "Elm St · Bills", sectionId: "s1", ...o });

describe("buildAlerts", () => {
  it("is empty when nothing needs attention", () => {
    expect(buildAlerts(base)).toEqual([]);
  });

  it("surfaces unread chats only", () => {
    const a = buildAlerts({ ...base, chats: [
      { key: "org:innovation-hub", title: "Innovation Hub", group: true, unread: 3, lastAt: "2026-12-14T09:00:00Z" },
      { key: "dm:x", title: "Ana", group: false, unread: 0, lastAt: null },
    ] });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: "message", tone: "gold", title: "3 new messages · Innovation Hub", href: "/chat?c=org%3Ainnovation-hub" });
  });

  it("ranks urgent repairs red, repairs amber, other requests gold; closed ones never show", () => {
    const a = buildAlerts({ ...base, tickets: [
      ticket({ id: "q", category: "question", title: "Parking?" }),
      ticket({ id: "u", urgency: "urgent", title: "No heat" }),
      ticket({ id: "r", title: "Fan" }),
      ticket({ id: "c", status: "closed", urgency: "urgent", title: "Old" }),
    ] });
    expect(a.map((x) => [x.id, x.tone])).toEqual([["ticket:u", "red"], ["ticket:r", "amber"], ["ticket:q", "gold"]]);
    expect(a[0].title).toBe("Urgent repair: No heat");
  });

  it("keeps an urgent open repair up even after it's been read; read normal ones drop off", () => {
    const a = buildAlerts({ ...base, tickets: [ticket({ id: "u", urgency: "urgent", unread: false }), ticket({ id: "n", unread: false })] });
    expect(a.map((x) => x.id)).toEqual(["ticket:u"]);
    expect(a[0].detail).toContain("still open");
  });

  it("flags overdue tasks red (oldest first) and due-soon amber; ignores done and far-off", () => {
    const a = buildAlerts({ ...base, tasks: [
      task({ id: "late2", due_date: "2026-12-12" }),
      task({ id: "late9", due_date: "2026-12-05" }),
      task({ id: "today", due_date: "2026-12-14" }),
      task({ id: "far", due_date: "2027-01-30" }),
      task({ id: "done", done_at: "2026-12-01T00:00:00Z" }),
      task({ id: "undated", due_date: null }),
    ] });
    expect(a.map((x) => x.id)).toEqual(["task:late9", "task:late2", "task:today"]);
    expect(a[0].detail).toBe("Elm St · Bills · 9 days late");
    expect(a[2]).toMatchObject({ tone: "amber", title: "Due today: Pay water", href: "/board/s1" });
  });

  it("rent owed is red, biggest first; lease endings by window", () => {
    const a = buildAlerts({ ...base,
      rent: [
        { leaseId: "l1", propertyId: "p1", property: "Elm", tenant: "Ana", owed: 200, label: "1 payment behind" },
        { leaseId: "l2", propertyId: "p2", property: "Oak", tenant: null, owed: 1450, label: "2 payments behind" },
        { leaseId: "l3", propertyId: "p2", property: "Oak", tenant: null, owed: 0, label: "" },
      ],
      leaseEnds: [
        { id: "e1", propertyId: "p1", property: "Elm", tenant: "Ana", end: "2027-01-05", daysLeft: 22 },
        { id: "e2", propertyId: "p2", property: "Oak", tenant: "Bo", end: "2027-02-01", daysLeft: 49 },
        { id: "e3", propertyId: "p2", property: "Oak", tenant: "Cy", end: "2027-06-01", daysLeft: 169 },
      ],
    });
    expect(a.map((x) => [x.id, x.tone])).toEqual([["rent:l2", "red"], ["rent:l1", "red"], ["lease:e1", "amber"], ["lease:e2", "teal"]]);
    expect(a[0].title).toBe("Rent owed: $1,450 · Oak");
    expect(a[2].title).toBe("Lease ends in 22 days · Elm");
  });

  it("orders across kinds: red before amber before gold before teal", () => {
    const a = buildAlerts({ ...base,
      chats: [{ key: "dm:x", title: "Ana", group: false, unread: 1, lastAt: "2026-12-14T09:00:00Z" }],
      tasks: [task({ due_date: "2026-12-16" }), task({ id: "k2", due_date: "2026-12-01" })],
      leaseEnds: [{ id: "e2", propertyId: "p2", property: "Oak", tenant: "Bo", end: "2027-02-01", daysLeft: 49 }],
    });
    expect(a.map((x) => x.tone)).toEqual(["red", "amber", "gold", "teal"]);
  });
});

describe("deadline alerts", () => {
  const d = (id: string, due: string, over: object = {}) => ({ id, title: `T${id}`, category: "insurance" as const, due_date: due, done_at: null, remind_days: [60, 30, 7], ...over });
  it("warns inside the reminder window, red when overdue, nothing far off or done", () => {
    const a = buildAlerts({
      ...base,
      deadlines: [d("1", "2026-12-10"), d("2", "2026-12-18"), d("3", "2027-01-30"), d("4", "2027-06-01"), d("5", "2026-12-01", { done_at: "2026-12-01T00:00:00Z" }), d("6", "2026-12-14", { category: "tax" })],
    });
    expect(a.map((x) => [x.id, x.tone, x.title])).toEqual([
      ["deadline:1", "red", "Overdue: T1"],
      ["deadline:6", "amber", "Due today: T6"],
      ["deadline:2", "amber", "Insurance due: T2"],
      ["deadline:3", "teal", "Insurance due: T3"],
    ]);
    expect(a[0]).toMatchObject({ href: "/deadlines", kind: "deadline", detail: "🛡️ 4 days overdue · Dec 10, 2026" });
  });
});

describe("pulse", () => {
  it("counts across every area", () => {
    const p = pulse({ ...base,
      chats: [{ key: "a", title: "A", group: true, unread: 2, lastAt: null }, { key: "b", title: "B", group: false, unread: 1, lastAt: null }],
      tickets: [ticket({ urgency: "urgent" }), ticket({ id: "2" }), ticket({ id: "3", category: "idea" }), ticket({ id: "4", status: "resolved" })],
      tasks: [task({}), task({ id: "2", due_date: "2026-12-15" }), task({ id: "3", due_date: "2027-03-01" })],
      rent: [{ leaseId: "l", propertyId: "p", property: "Elm", tenant: null, owed: 300, label: "" }],
    });
    expect(p).toEqual({ unreadMessages: 3, openRequests: 3, openRepairs: 2, urgentRepairs: 1, overdueTasks: 1, dueSoonTasks: 1, rentOwed: 300 });
  });
});
