import { describe, expect, it } from "vitest";
import { buildUnitHistory, historyCsv, parseHistoryFilter, type UnitHistoryInput } from "./unitHistory";
import type { BookingRow, LeaseRow, PropertyExpenseRow, RentPaymentRow, UnitRow } from "./rows";

const unit: UnitRow = { id: "u1", property_id: "p1", label: "Unit A", notes: null, sort_order: 0, rental_type: "long_term", created_at: "2023-01-01T00:00:00Z" };
const lease = (over: Partial<LeaseRow>): LeaseRow => ({ id: "l1", unit_id: "u1", tenant_id: "t1", rent_amount: 1200, due_day: 1, start_date: "2024-01-01", end_date: "2024-12-31", deposit_amount: 1200, status: "ended", notes: null, created_at: "2024-01-01T00:00:00Z", ...over });
const rent = (id: string, lease_id: string, paid: string, amount = 1200, status: RentPaymentRow["status"] = "received"): RentPaymentRow =>
  ({ id, property_id: "p1", lease_id, amount, paid_date: paid, period_month: `${paid.slice(0, 7)}-01`, status, expected_date: null, note: null, method: null, created_at: paid }) as unknown as RentPaymentRow;
const expense = (over: Partial<PropertyExpenseRow>): PropertyExpenseRow => ({ id: "e1", property_id: "p1", unit_id: "u1", amount: 300, expense_date: "2024-06-10", category: "repairs", cadence: "one_time", vendor: "Ace Plumbing", note: null, created_at: "2024-06-10", ...over }) as PropertyExpenseRow;

const base = (): UnitHistoryInput => ({
  unit,
  leases: [lease({}), lease({ id: "l2", tenant_id: "t2", start_date: "2025-02-01", end_date: "2027-01-31", status: "active", rent_amount: 1300 }), lease({ id: "lx", unit_id: "other" })],
  tenants: [
    { id: "t1", full_name: "Ana Diaz", email: null, phone: null, notes: null, is_archived: true, created_at: "" },
    { id: "t2", full_name: "Ben Ito", email: null, phone: null, notes: null, is_archived: false, created_at: "" },
  ],
  rents: [rent("r1", "l1", "2024-01-02"), rent("r2", "l1", "2024-02-01"), rent("r3", "l2", "2025-02-03", 1300), rent("r4", "l2", "2025-03-01", 1300, "pending"), rent("r5", "lx", "2024-03-01")],
  expenses: [expense({}), expense({ id: "e2", unit_id: null }), expense({ id: "e3", amount: 50, cadence: "monthly", category: "utilities", vendor: null, expense_date: "2025-01-05" })],
  bookings: [],
  tickets: [
    { id: "k1", title: "Leaky sink", category: "repair", urgency: "urgent", status: "resolved", author_name: "Ben Ito", created_at: "2025-03-01T09:00:00Z", resolved_at: "2025-03-04T10:00:00Z" },
    { id: "k2", title: "Door sticks", category: "repair", urgency: "normal", status: "open", author_name: "Ben Ito", created_at: "2025-04-01T09:00:00Z", resolved_at: null },
  ],
  files: [{ id: "f1", lease_id: "l2", kind: "lease", file_name: "lease-ben.pdf", created_at: "2025-02-01T12:00:00Z" }, { id: "f2", lease_id: "lx", kind: "lease", file_name: "other.pdf", created_at: "2025-02-01T12:00:00Z" }],
});

describe("buildUnitHistory", () => {
  it("summarises only this unit's tenancies, money and repairs", () => {
    const h = buildUnitHistory(base(), "2025-06-01");
    expect(h.summary).toEqual({ since: "2024-01-01", tenancies: 2, rentCollected: 3700, stayPayouts: 0, spent: 350, repairs: 2, openRepairs: 1, avgDaysToFix: 3 });
  });

  it("everything view: newest first, rent rolled up per tenancy per year, future lease end under upcoming", () => {
    const h = buildUnitHistory(base(), "2025-06-01");
    expect(h.events.map((e) => e.title)).toEqual([
      "Request: Door sticks",
      "Fixed: Leaky sink",
      "Request: Leaky sink",
      "2025 rent from Ben Ito",
      "Lease added",
      "Ben Ito moved in",
      "Utilities",
      "Ana Diaz's lease ended",
      "Repairs — Ace Plumbing",
      "2024 rent from Ana Diaz",
      "Ana Diaz moved in",
    ]);
    expect(h.events.find((e) => e.title === "2024 rent from Ana Diaz")).toMatchObject({ amount: 2400, detail: "2 payments" });
    expect(h.events.find((e) => e.title === "Fixed: Leaky sink")).toMatchObject({ detail: "after 3 days", href: "/tickets/k1" });
    expect(h.events.find((e) => e.title === "Request: Leaky sink")?.icon).toBe("🚨");
    expect(h.events.find((e) => e.title === "Ana Diaz moved in")?.detail).toBe("$1,200/mo rent · $1,200 deposit · lease to Dec 31, 2024");
    expect(h.upcoming.map((e) => [e.date, e.title])).toEqual([["2027-01-31", "Ben Ito's lease ends"]]);
  });

  it("money view lists each payment; pending and other units' payments are left out", () => {
    const h = buildUnitHistory(base(), "2025-06-01", "money");
    expect(h.events.filter((e) => e.kind === "rent").map((e) => e.id)).toEqual(["r-r3", "r-r2", "r-r1"]);
    expect(h.events.find((e) => e.id === "e-e3")).toMatchObject({ amount: -50, detail: "repeats monthly" });
    expect(h.events.some((e) => e.kind === "repair_open" || e.kind === "lease_start")).toBe(false);
  });

  it("short-term stays roll up per month (canceled left out), listed singly under money", () => {
    const stay = (id: string, ci: string, co: string, payout: number, status: BookingRow["status"] = "completed") =>
      ({ id, property_id: "p1", unit_id: "u1", guest_name: id === "b1" ? "Cy" : null, platform: "airbnb", check_in: ci, check_out: co, payout, gross_amount: null, cleaning_fee: null, platform_fee: null, status, external_id: null, source: "manual", note: null, created_at: ci }) as BookingRow;
    const input = { ...base(), leases: [], rents: [], expenses: [], tickets: [], files: [], bookings: [stay("b1", "2025-03-01", "2025-03-04", 400), stay("b2", "2025-03-10", "2025-03-12", 250), stay("b3", "2025-03-20", "2025-03-22", 999, "canceled")] };
    const all = buildUnitHistory(input, "2025-06-01");
    expect(all.events).toHaveLength(1);
    expect(all.events[0]).toMatchObject({ title: "March 2025 stays", detail: "2 stays · 5 nights", amount: 650 });
    expect(buildUnitHistory(input, "2025-06-01", "money").events.map((e) => e.title)).toEqual(["Stay: Guest", "Stay: Cy"]);
  });

  it("filters", () => {
    expect(buildUnitHistory(base(), "2025-06-01", "files").events.map((e) => e.detail)).toEqual(["lease-ben.pdf"]);
    expect(buildUnitHistory(base(), "2025-06-01", "repairs").events).toHaveLength(3);
    expect(parseHistoryFilter("money")).toBe("money");
    expect(parseHistoryFilter("../etc")).toBe("all");
  });
});

describe("historyCsv", () => {
  it("quotes commas and neutralises spreadsheet formulas", () => {
    const csv = historyCsv("Unit A", [
      { id: "1", date: "2025-01-01", kind: "expense", icon: "", title: "=HYPERLINK(\"x\")", detail: "a, b", amount: -50, href: null },
    ]);
    expect(csv.split("\n")).toEqual(["Date,Unit,What,Details,Amount", `2025-01-01,Unit A,"'=HYPERLINK(""x"")","a, b",-50.00`]);
  });
});
