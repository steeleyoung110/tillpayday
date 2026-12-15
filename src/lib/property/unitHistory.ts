/**
 * Unit history: everything that ever happened in one unit — tenancies,
 * repairs, money in and out, documents — as one timeline, newest first.
 * Pure; the page passes in rows it already read (owner-only by RLS).
 *
 * To keep years of history readable, the "all" view rolls rent up to one
 * line per tenancy per year and short-term stays to one line per month; the
 * "money" view lists every payment and stay.
 */
import type { BookingRow, LeaseRow, PropertyExpenseRow, RentPaymentRow, TenantRow, UnitRow } from "./rows";

export type HistoryFilter = "all" | "leases" | "repairs" | "money" | "files";
export const HISTORY_FILTERS: { key: HistoryFilter; label: string }[] = [
  { key: "all", label: "Everything" },
  { key: "leases", label: "Tenancies" },
  { key: "repairs", label: "Repairs" },
  { key: "money", label: "Money" },
  { key: "files", label: "Documents" },
];

export function parseHistoryFilter(v: unknown): HistoryFilter {
  return HISTORY_FILTERS.some((f) => f.key === v) ? (v as HistoryFilter) : "all";
}

export interface HistoryTicket {
  id: string;
  title: string;
  category: string;
  urgency: string;
  status: string;
  author_name: string;
  created_at: string;
  resolved_at: string | null;
}

export interface HistoryFile {
  id: string;
  lease_id: string | null;
  kind: string;
  file_name: string;
  created_at: string;
}

export type HistoryKind = "lease_start" | "lease_end" | "rent" | "rent_year" | "stay" | "stay_month" | "expense" | "repair_open" | "repair_done" | "file";

export interface HistoryEvent {
  id: string;
  /** YYYY-MM-DD. */
  date: string;
  kind: HistoryKind;
  icon: string;
  title: string;
  detail: string | null;
  /** Money in (+) or out (-), for the money column; null when not money. */
  amount: number | null;
  href: string | null;
}

export interface UnitHistory {
  events: HistoryEvent[];
  upcoming: HistoryEvent[];
  summary: {
    since: string | null;
    tenancies: number;
    rentCollected: number;
    stayPayouts: number;
    spent: number;
    repairs: number;
    openRepairs: number;
    /** Average whole days from request to resolved, over resolved repairs. */
    avgDaysToFix: number | null;
  };
}

export interface UnitHistoryInput {
  unit: UnitRow;
  leases: LeaseRow[];
  tenants: TenantRow[];
  rents: RentPaymentRow[];
  expenses: PropertyExpenseRow[];
  bookings: BookingRow[];
  tickets: HistoryTicket[];
  files: HistoryFile[];
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (iso: string) => iso.slice(0, 10);
/** "2027-01-14" → "Jan 14, 2027". */
const pretty = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function buildUnitHistory(input: UnitHistoryInput, todayISO: string, filter: HistoryFilter = "all"): UnitHistory {
  const { unit } = input;
  const leases = input.leases.filter((l) => l.unit_id === unit.id);
  const leaseIds = new Set(leases.map((l) => l.id));
  const tenantName = new Map(input.tenants.map((t) => [t.id, t.full_name]));
  const who = (l: LeaseRow) => (l.tenant_id && tenantName.get(l.tenant_id)) || "Unnamed tenant";
  const leaseById = new Map(leases.map((l) => [l.id, l]));
  const rents = input.rents.filter((r) => r.lease_id && leaseIds.has(r.lease_id) && r.status === "received" && r.paid_date);
  const expenses = input.expenses.filter((e) => e.unit_id === unit.id);
  const stays = input.bookings.filter((b) => b.unit_id === unit.id && b.status !== "canceled");
  const files = input.files.filter((f) => f.lease_id && leaseIds.has(f.lease_id));
  const tickets = input.tickets;

  const all: HistoryEvent[] = [];
  const upcoming: HistoryEvent[] = [];
  const want = (k: HistoryFilter) => filter === "all" || filter === k;

  if (want("leases")) {
    for (const l of leases) {
      const name = who(l);
      const start: HistoryEvent = {
        id: `ls-${l.id}`,
        date: l.start_date,
        kind: "lease_start",
        icon: "🔑",
        title: `${name} moved in`,
        detail: [`${money.format(Number(l.rent_amount))}/mo rent`, Number(l.deposit_amount) > 0 ? `${money.format(Number(l.deposit_amount))} deposit` : null, l.end_date ? `lease to ${pretty(l.end_date)}` : "month to month"]
          .filter(Boolean)
          .join(" · "),
        amount: null,
        href: null,
      };
      (l.start_date > todayISO ? upcoming : all).push(start);
      if (l.end_date) {
        const ended = l.end_date <= todayISO || l.status === "ended";
        const ev: HistoryEvent = {
          id: `le-${l.id}`,
          date: l.end_date,
          kind: "lease_end",
          icon: ended ? "📦" : "📅",
          title: ended ? `${name}'s lease ended` : `${name}'s lease ends`,
          detail: `${plural(Math.max(0, Math.round(daysBetween(l.start_date, l.end_date) / 30.44)), "month")} in the unit`,
          amount: null,
          href: null,
        };
        (l.end_date > todayISO ? upcoming : all).push(ev);
      }
    }
  }

  if (want("money")) {
    if (filter === "money") {
      for (const r of rents) {
        const l = leaseById.get(r.lease_id!)!;
        const covers = r.period_month ? `for ${MONTHS[Number(r.period_month.slice(5, 7)) - 1]} ${r.period_month.slice(0, 4)}` : null;
        all.push({ id: `r-${r.id}`, date: r.paid_date!, kind: "rent", icon: "💵", title: `Rent from ${who(l)}`, detail: [covers, r.note].filter(Boolean).join(" · ") || null, amount: Number(r.amount), href: null });
      }
      for (const b of stays) {
        const nights = Math.max(0, daysBetween(b.check_in, b.check_out));
        all.push({ id: `b-${b.id}`, date: b.check_in, kind: "stay", icon: "🛏️", title: `Stay: ${b.guest_name || "Guest"}`, detail: plural(nights, "night"), amount: Number(b.payout), href: null });
      }
    } else {
      // One line per tenancy per year.
      const byKey = new Map<string, { lease: LeaseRow; year: string; total: number; n: number; last: string }>();
      for (const r of rents) {
        const year = r.paid_date!.slice(0, 4);
        const k = `${r.lease_id}|${year}`;
        const g = byKey.get(k) ?? { lease: leaseById.get(r.lease_id!)!, year, total: 0, n: 0, last: r.paid_date! };
        g.total += Number(r.amount);
        g.n += 1;
        if (r.paid_date! > g.last) g.last = r.paid_date!;
        byKey.set(k, g);
      }
      for (const [k, g] of byKey)
        all.push({ id: `ry-${k}`, date: g.last, kind: "rent_year", icon: "💵", title: `${g.year} rent from ${who(g.lease)}`, detail: plural(g.n, "payment"), amount: g.total, href: null });
      // One line per month of short-term stays.
      const byMonth = new Map<string, { total: number; n: number; nights: number; last: string }>();
      for (const b of stays) {
        const m = b.check_in.slice(0, 7);
        const g = byMonth.get(m) ?? { total: 0, n: 0, nights: 0, last: b.check_in };
        g.total += Number(b.payout);
        g.n += 1;
        g.nights += Math.max(0, daysBetween(b.check_in, b.check_out));
        if (b.check_in > g.last) g.last = b.check_in;
        byMonth.set(m, g);
      }
      for (const [m, g] of byMonth)
        all.push({ id: `sm-${m}`, date: g.last, kind: "stay_month", icon: "🛏️", title: `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)} stays`, detail: `${plural(g.n, "stay")} · ${plural(g.nights, "night")}`, amount: g.total, href: null });
    }
    for (const e of expenses) {
      const repeat = e.cadence === "one_time" ? null : `repeats ${e.cadence}`;
      all.push({ id: `e-${e.id}`, date: e.expense_date, kind: "expense", icon: "🧾", title: `${titleCase(e.category)}${e.vendor ? ` — ${e.vendor}` : ""}`, detail: [e.note, repeat].filter(Boolean).join(" · ") || null, amount: -Number(e.amount), href: null });
    }
  }

  if (want("repairs")) {
    for (const t of tickets) {
      all.push({ id: `to-${t.id}`, date: day(t.created_at), kind: "repair_open", icon: t.urgency === "urgent" ? "🚨" : "🔧", title: `Request: ${t.title}`, detail: [`from ${t.author_name}`, t.urgency === "urgent" ? "urgent" : null, t.resolved_at ? null : t.status.replace(/_/g, " ")].filter(Boolean).join(" · "), amount: null, href: `/tickets/${t.id}` });
      if (t.resolved_at) {
        const d = Math.max(0, daysBetween(day(t.created_at), day(t.resolved_at)));
        all.push({ id: `td-${t.id}`, date: day(t.resolved_at), kind: "repair_done", icon: "✅", title: `Fixed: ${t.title}`, detail: d === 0 ? "same day" : `after ${plural(d, "day")}`, amount: null, href: `/tickets/${t.id}` });
      }
    }
  }

  if (want("files")) {
    for (const f of files) all.push({ id: `f-${f.id}`, date: day(f.created_at), kind: "file", icon: "📄", title: `${titleCase(f.kind)} added`, detail: f.file_name, amount: null, href: null });
  }

  const byDateDesc = (a: HistoryEvent, b: HistoryEvent) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1);
  all.sort(byDateDesc);
  upcoming.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // Summary always covers everything, whatever the filter.
  const resolved = tickets.filter((t) => t.resolved_at);
  const firsts = [...leases.map((l) => l.start_date), ...stays.map((b) => b.check_in), ...expenses.map((e) => e.expense_date), ...tickets.map((t) => day(t.created_at))].filter((d) => d <= todayISO).sort();
  return {
    events: all,
    upcoming,
    summary: {
      since: firsts[0] ?? null,
      tenancies: leases.filter((l) => l.start_date <= todayISO).length,
      rentCollected: rents.reduce((s, r) => s + Number(r.amount), 0),
      stayPayouts: stays.reduce((s, b) => s + Number(b.payout), 0),
      spent: expenses.reduce((s, e) => s + Number(e.amount), 0),
      repairs: tickets.length,
      openRepairs: tickets.filter((t) => !t.resolved_at && t.status !== "closed" && t.status !== "resolved").length,
      avgDaysToFix: resolved.length ? Math.round(resolved.reduce((s, t) => s + Math.max(0, daysBetween(day(t.created_at), day(t.resolved_at!))), 0) / resolved.length) : null,
    },
  };
}

/** Rows for a CSV export (for insurance, resale or a new manager). */
export function historyCsv(unitLabel: string, events: HistoryEvent[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [["Date", "Unit", "What", "Details", "Amount"], ...events.map((e) => [e.date, unitLabel, e.title, e.detail ?? "", e.amount === null ? "" : e.amount.toFixed(2)])];
  // Guard against spreadsheet formula injection in free-text fields.
  return rows.map((r) => r.map((c) => esc(/^[=+\-@]/.test(c) && !/^-?\d/.test(c) ? `'${c}` : c)).join(",")).join("\n");
}
