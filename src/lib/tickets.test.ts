import { describe, expect, it, vi } from "vitest";
import { sendEmail } from "./email";
import {
  DEFAULT_FILTERS,
  ago,
  buildAlert,
  categoriesFor,
  filterTickets,
  filtersToQuery,
  isTestAddress,
  isUnreadForOwner,
  parseComment,
  parseFilters,
  parseTicket,
  sortTickets,
  statusChangeNote,
  type TicketRow,
} from "./tickets";

const OWNER = "owner-id";
const row = (over: Partial<TicketRow>): TicketRow => ({
  id: "t1",
  created_by: "u1",
  author_name: "Pat",
  author_role: "tenant",
  org: null,
  unit_id: null,
  title: "Leaky faucet",
  body: "Kitchen sink drips",
  category: "repair",
  urgency: "normal",
  status: "open",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  last_activity_at: "2026-12-01T10:00:00Z",
  last_activity_by: "u1",
  owner_seen_at: null,
  resolved_at: null,
  ...over,
});

describe("parseTicket", () => {
  it("trims, collapses title whitespace and defaults category/urgency", () => {
    const r = parseTicket({ title: "  Leaky \n faucet ", body: " drip\r\ndrip ", category: "bogus", urgency: "x" });
    expect(r).toEqual({ ok: true, value: { title: "Leaky faucet", body: "drip\ndrip", category: "repair", urgency: "normal" } });
  });
  it("requires a title and bounds lengths", () => {
    expect(parseTicket({ title: "   " }).ok).toBe(false);
    expect(parseTicket({ title: "x".repeat(141) }).ok).toBe(false);
    expect(parseTicket({ title: "ok", body: "x".repeat(5001) }).ok).toBe(false);
    expect(parseTicket({ title: "x".repeat(140), body: "x".repeat(5000) }).ok).toBe(true);
  });
  it("keeps valid category and urgent", () => {
    const r = parseTicket({ title: "Idea", category: "idea", urgency: "urgent" });
    expect(r.ok && r.value).toMatchObject({ category: "idea", urgency: "urgent" });
  });
  it("ignores non-string input", () => {
    expect(parseTicket({ title: 42 as unknown }).ok).toBe(false);
  });
});

describe("parseComment", () => {
  it("rejects blank, accepts trimmed text, bounds length", () => {
    expect(parseComment("  ").ok).toBe(false);
    expect(parseComment(null).ok).toBe(false);
    expect(parseComment(" hi ")).toEqual({ ok: true, value: "hi" });
    expect(parseComment("x".repeat(5001)).ok).toBe(false);
  });
});

describe("categoriesFor", () => {
  it("hides ideas from tenants", () => {
    expect(categoriesFor("tenant")).not.toContain("idea");
    expect(categoriesFor("board")).toContain("idea");
  });
});

describe("statusChangeNote", () => {
  it("reads naturally", () => {
    expect(statusChangeNote("in_progress")).toBe("Marked in progress");
    expect(statusChangeNote("resolved")).toBe("Marked resolved");
  });
});

describe("isUnreadForOwner", () => {
  it("is unread when never seen and someone else acted", () => {
    expect(isUnreadForOwner(row({}), OWNER)).toBe(true);
  });
  it("is read when the owner acted last", () => {
    expect(isUnreadForOwner(row({ last_activity_by: OWNER }), OWNER)).toBe(false);
  });
  it("compares activity to owner_seen_at", () => {
    expect(isUnreadForOwner(row({ owner_seen_at: "2026-12-01T11:00:00Z" }), OWNER)).toBe(false);
    expect(isUnreadForOwner(row({ owner_seen_at: "2026-12-01T09:00:00Z" }), OWNER)).toBe(true);
  });
});

describe("filters", () => {
  const rows = [
    row({ id: "a", status: "open", category: "repair", author_role: "tenant" }),
    row({ id: "b", status: "resolved", category: "question", author_role: "board", org: "maple-hoa", author_name: "Lee" }),
    row({ id: "c", status: "waiting", category: "idea", author_role: "committee", org: "maple-hoa", title: "Garden plan", owner_seen_at: "2026-12-02T00:00:00Z" }),
  ];
  const ids = (f: Partial<typeof DEFAULT_FILTERS>) => filterTickets(rows, { ...DEFAULT_FILTERS, ...f }, OWNER).map((t) => t.id);

  it("active hides resolved/closed by default", () => expect(ids({})).toEqual(["a", "c"]));
  it("all shows everything", () => expect(ids({ status: "all" })).toEqual(["a", "b", "c"]));
  it("exact status", () => expect(ids({ status: "resolved" })).toEqual(["b"]));
  it("category", () => expect(ids({ status: "all", category: "idea" })).toEqual(["c"]));
  it("from role", () => expect(ids({ status: "all", from: "board" })).toEqual(["b"]));
  it("search title, body, name and org", () => {
    expect(ids({ status: "all", q: "garden" })).toEqual(["c"]);
    expect(ids({ status: "all", q: "LEE" })).toEqual(["b"]);
    expect(ids({ status: "all", q: "maple" })).toEqual(["b", "c"]);
  });
  it("unread only", () => expect(ids({ status: "all", unread: true })).toEqual(["a", "b"]));

  it("parses and round-trips query params, rejecting junk", () => {
    const f = parseFilters({ status: "waiting", category: "idea", from: "board", q: "  hoa ", unread: "1" });
    expect(f).toEqual({ status: "waiting", category: "idea", from: "board", q: "hoa", unread: true });
    expect(filtersToQuery(f)).toBe("?status=waiting&category=idea&from=board&q=hoa&unread=1");
    expect(parseFilters({ status: "x", category: ["repair", "idea"], from: "owner" })).toEqual({ ...DEFAULT_FILTERS, category: "repair" });
    expect(filtersToQuery(DEFAULT_FILTERS)).toBe("");
  });
});

describe("sortTickets", () => {
  it("puts open urgent first, then unread, then newest", () => {
    const rows = [
      row({ id: "old-read", last_activity_by: OWNER, last_activity_at: "2026-12-01T00:00:00Z" }),
      row({ id: "new-read", last_activity_by: OWNER, last_activity_at: "2026-12-05T00:00:00Z" }),
      row({ id: "unread", last_activity_at: "2026-11-01T00:00:00Z" }),
      row({ id: "urgent", urgency: "urgent", last_activity_by: OWNER, last_activity_at: "2026-10-01T00:00:00Z" }),
      row({ id: "urgent-closed", urgency: "urgent", status: "closed", last_activity_by: OWNER, last_activity_at: "2026-09-01T00:00:00Z" }),
    ];
    expect(sortTickets(rows, OWNER).map((t) => t.id)).toEqual(["urgent", "unread", "new-read", "old-read", "urgent-closed"]);
  });
});

describe("ago", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("formats relative times", () => {
    expect(ago("2026-12-14T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-14T11:55:00Z", now)).toBe("5 min ago");
    expect(ago("2026-12-14T09:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-12-13T12:00:00Z", now)).toBe("1 day ago");
    expect(ago("2026-11-01T12:00:00Z", now)).toBe("Nov 1, 2026");
  });
});

describe("alerts", () => {
  it("never emails probe accounts or blanks", () => {
    expect(isTestAddress("rls-test-tenant@tillpayday.local")).toBe(true);
    expect(isTestAddress(null)).toBe(true);
    expect(isTestAddress("someone@example.com")).toBe(false);
  });

  it("new ticket alert names who, what, and links", () => {
    const m = buildAlert(
      { kind: "new_ticket", ticket: { id: "t1", title: "No heat", body: "Radiator <cold>", category: "repair", urgency: "urgent", author_name: "Pat", author_role: "tenant", org: null } },
      "https://app.example/tickets/t1",
    );
    expect(m.subject).toBe("URGENT · New repair: No heat");
    expect(m.text).toContain("Pat — Tenant opened a request.");
    expect(m.text).toContain("https://app.example/tickets/t1");
    expect(m.html).toContain("Radiator &lt;cold&gt;");
    expect(m.html).not.toContain("<cold>");
  });

  it("comment and status alerts", () => {
    const c = buildAlert({ kind: "comment", ticket: { id: "t1", title: "No heat" }, author: "Steele", body: "Coming Tuesday" }, "https://x/portal/t1");
    expect(c.subject).toBe("Re: No heat");
    expect(c.text).toContain("Steele replied.");
    const s = buildAlert({ kind: "status", ticket: { id: "t1", title: "No heat" }, status: "resolved" }, "https://x/portal/t1");
    expect(s.subject).toBe("Resolved: No heat");
    expect(s.text).not.toMatch(/\n\n\n/);
  });

  it("clips very long bodies and subjects", () => {
    const m = buildAlert({ kind: "comment", ticket: { id: "t", title: "x".repeat(200) }, author: "A", body: "y".repeat(2000) }, "https://x");
    expect(m.subject.length).toBeLessThanOrEqual(120);
    expect(m.text.length).toBeLessThan(1000);
  });
});

describe("sendEmail", () => {
  const msg = { to: "a@example.com", subject: "S", text: "T", html: "<p>T</p>" };

  it("logs instead of sending when no API key is set", async () => {
    const f = vi.fn();
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sendEmail(msg, {}, f as unknown as typeof fetch)).toEqual({ status: "logged" });
    expect(f).not.toHaveBeenCalled();
    expect(log.mock.calls[0][0]).toContain("to=a@example.com");
    log.mockRestore();
  });

  it("posts to Resend with the configured sender", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: "em_1" }), { status: 200 }));
    const r = await sendEmail(msg, { RESEND_API_KEY: "re_x", LODGEBOOK_EMAIL_FROM: "Lodgebook <alerts@example.com>" }, f as unknown as typeof fetch);
    expect(r).toEqual({ status: "sent", id: "em_1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer re_x");
    expect(JSON.parse(init.body as string)).toMatchObject({ from: "Lodgebook <alerts@example.com>", to: ["a@example.com"], subject: "S" });
  });

  it("reports failures without throwing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = vi.fn(async () => new Response("nope", { status: 422 }));
    expect(await sendEmail(msg, { RESEND_API_KEY: "k" }, bad as unknown as typeof fetch)).toEqual({ status: "failed", error: "HTTP 422" });
    const boom = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await sendEmail(msg, { RESEND_API_KEY: "k" }, boom as unknown as typeof fetch)).toEqual({ status: "failed", error: "offline" });
    err.mockRestore();
  });
});
