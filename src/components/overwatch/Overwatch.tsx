import { deadlineState, type Deadline } from "@/lib/deadlines";
import Link from "next/link";
import { headers } from "next/headers";
import { currency } from "@/components/propertyPanels";
import { ownerChannels } from "@/lib/chatData";
import { getBoardData } from "@/lib/ops/data";
import { diffDays, todayIn } from "@/lib/ops/board";
import { buildAlerts, pulse, type Alert, type AlertTone, type OverwatchInput, type RentInput } from "@/lib/overwatch";
import type { PortfolioData } from "@/lib/property/rows";
import { ROLE_HEADER } from "@/lib/roles";
import { getStocksView } from "@/lib/stocks/data";
import { stocksSummary } from "@/lib/stocks/view";
import { createClient } from "@/lib/supabase/server";
import { isUnreadForOwner, type TicketRow } from "@/lib/tickets";

const TONE: Record<AlertTone, { bar: string; dot: string; label: string }> = {
  red: { bar: "border-l-red-500", dot: "bg-red-500", label: "Overdue / urgent" },
  amber: { bar: "border-l-amber-400", dot: "bg-amber-400", label: "Due soon" },
  gold: { bar: "border-l-gold-400", dot: "bg-gold-400", label: "New" },
  teal: { bar: "border-l-teal-400", dot: "bg-teal-400", label: "Coming up" },
};
const ICON: Record<Alert["kind"], string> = { message: "💬", repair: "🔧", request: "📨", task: "⏰", rent: "💵", lease: "📄", deadline: "🗓️" };
const SHOWN = 8;

/** Any one source failing (offline, not migrated) must not take Overwatch down. */
async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch {
    return fallback;
  }
}

/**
 * The top of Overwatch: pulse tiles for every area and one ranked alert
 * list — new messages, new or urgent repairs, overdue and due-soon tasks,
 * rent owed, leases ending.
 */
export async function Overwatch({ data, rent }: { data: PortfolioData; rent: RentInput[] }) {
  const isOwner = (await headers()).get(ROLE_HEADER) === "owner";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const today = todayIn();

  const [board, chats, tickets, stocks, deadlines] = await Promise.all([
    safe(getBoardData(), { sections: [], lines: [], tasks: [], schedules: [] }),
    isOwner ? safe(ownerChannels(supabase), []) : Promise.resolve([]),
    isOwner
      ? safe(
          Promise.resolve(
            supabase
              .from("tickets")
              .select("id, title, category, urgency, status, author_name, last_activity_at, last_activity_by, owner_seen_at")
              .in("status", ["open", "in_progress", "waiting"])
              .limit(500),
          ).then((r) => (r.data ?? []) as Pick<TicketRow, "id" | "title" | "category" | "urgency" | "status" | "author_name" | "last_activity_at" | "last_activity_by" | "owner_seen_at">[]),
          [],
        )
      : Promise.resolve([]),
    safe(getStocksView().then(stocksSummary), null),
    // Your own deadlines (RLS: own rows only). Empty before the table exists.
    safe(
      Promise.resolve(supabase.from("deadlines").select("id, title, category, due_date, done_at, remind_days").is("done_at", null).limit(500)).then(
        (r) => (r.data ?? []) as Pick<Deadline, "id" | "title" | "category" | "due_date" | "done_at" | "remind_days">[],
      ),
      [],
    ),
  ]);

  const lineOf = new Map(board.lines.map((l) => [l.id, l]));
  const sectionOf = new Map(board.sections.map((s) => [s.id, s]));
  const propertyName = new Map(data.properties.map((p) => [p.id, p.name]));
  const unitProperty = new Map(data.units.map((u) => [u.id, u.property_id]));
  const tenantName = new Map(data.tenants.map((t) => [t.id, t.full_name]));

  const input: OverwatchInput = {
    today,
    chats: chats.map((c) => ({ key: c.key, title: c.title, group: c.channel.kind === "org", unread: c.unread, lastAt: c.lastAt })),
    tickets: tickets.map((t) => ({ ...t, unread: user ? isUnreadForOwner(t, user.id) : false })),
    tasks: board.tasks
      .filter((t) => !t.is_sample)
      .flatMap((t) => {
        const line = lineOf.get(t.line_id);
        const section = line ? sectionOf.get(line.section_id) : undefined;
        if (!line || !section || !line.dated) return [];
        return [{ id: t.id, title: t.title, due_date: t.due_date, done_at: t.done_at, where: `${section.name} · ${line.name}`, sectionId: section.id }];
      }),
    rent,
    leaseEnds: data.leases
      .filter((l) => l.status === "active" && l.end_date && l.start_date <= today)
      .map((l) => {
        const pid = unitProperty.get(l.unit_id) ?? "";
        return { id: l.id, propertyId: pid, property: propertyName.get(pid) ?? "Property", tenant: l.tenant_id ? (tenantName.get(l.tenant_id) ?? null) : null, end: l.end_date!, daysLeft: diffDays(today, l.end_date!) };
      }),
  };
  input.deadlines = deadlines;
  const alerts = buildAlerts(input);
  const dl = deadlines.map((d) => deadlineState(d, today).state);
  const dlOverdue = dl.filter((x) => x === "overdue").length;
  const dlSoon = dl.filter((x) => x === "today" || x === "soon").length;
  const p = pulse(input);
  const red = alerts.filter((a) => a.tone === "red").length;

  const tiles: { href: string; icon: string; label: string; value: string; note: string; tone: "red" | "amber" | "gold" | "ok"; owner?: boolean }[] = [
    {
      href: "/chat",
      icon: "💬",
      label: "Messages",
      value: String(p.unreadMessages),
      note: p.unreadMessages ? "unread" : "all read",
      tone: p.unreadMessages ? "gold" : "ok",
      owner: true,
    },
    {
      href: "/tickets",
      icon: "🔧",
      label: "Repairs & requests",
      value: String(p.openRequests),
      note: p.urgentRepairs ? `${p.urgentRepairs} urgent repair${p.urgentRepairs === 1 ? "" : "s"}` : p.openRepairs ? `${p.openRepairs} repair${p.openRepairs === 1 ? "" : "s"} open` : "open",
      tone: p.urgentRepairs ? "red" : p.openRepairs ? "amber" : "ok",
      owner: true,
    },
    {
      href: "/board",
      icon: "⏰",
      label: "Tasks",
      value: String(p.overdueTasks + p.dueSoonTasks),
      note: p.overdueTasks ? `${p.overdueTasks} overdue · ${p.dueSoonTasks} due soon` : p.dueSoonTasks ? "due this week" : "nothing due this week",
      tone: p.overdueTasks ? "red" : p.dueSoonTasks ? "amber" : "ok",
    },
    {
      href: "/deadlines",
      icon: "🗓️",
      label: "Deadlines",
      value: String(dlOverdue + dlSoon),
      note: dlOverdue ? `${dlOverdue} overdue · ${dlSoon} in 30 days` : dlSoon ? "in the next 30 days" : deadlines.length ? "nothing in 30 days" : "add insurance, licenses…",
      tone: dlOverdue ? "red" : dlSoon ? "amber" : "ok",
    },
    {
      href: "/properties",
      icon: "💵",
      label: "Rent owed",
      value: currency.format(p.rentOwed),
      note: p.rentOwed > 0.005 ? `${rent.filter((r) => r.owed > 0.005).length} behind` : "everyone's paid up",
      tone: p.rentOwed > 0.005 ? "red" : "ok",
    },
  ];
  if (stocks) {
    const day = stocks.total.changes.day;
    tiles.push({
      href: "/stocks",
      icon: "📈",
      label: "Stocks",
      value: currency.format(stocks.total.value),
      note: `${day.amount >= 0 ? "+" : "−"}${currency.format(Math.abs(day.amount))} today`,
      tone: "ok",
    });
  }
  const shownTiles = tiles.filter((t) => !t.owner || isOwner);
  const toneCls = { red: "text-red-300", amber: "text-amber-300", gold: "text-gold-300", ok: "text-white" };

  const row = (a: Alert) => (
    <li key={a.id}>
      <Link href={a.href} className={`flex items-center gap-3 rounded-xl border border-slate-800 border-l-4 ${TONE[a.tone].bar} bg-slate-900 px-4 py-3 transition hover:border-slate-600`}>
        <span className="text-lg" aria-hidden>{ICON[a.kind]}</span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 block font-semibold text-white">{a.title}</span>
          <span className="block text-xs text-slate-400">{a.detail}</span>
        </span>
        <span className="sr-only">{TONE[a.tone].label}</span>
        <span className="text-slate-500" aria-hidden>›</span>
      </Link>
    </li>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
          <span aria-hidden>🛰️</span>Overwatch
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {alerts.length === 0
            ? "All clear. Nothing needs you right now."
            : `${alerts.length} ${alerts.length === 1 ? "thing needs" : "things need"} you${red ? ` · ${red} overdue or urgent` : ""}`}
        </p>
      </div>

      <div className={`grid grid-cols-2 gap-3 ${shownTiles.length >= 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        {shownTiles.map((t) => (
          <Link key={t.label} href={t.href} className="rounded-2xl border border-slate-800 bg-slate-900 p-4 transition hover:border-slate-600">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
              <span aria-hidden>{t.icon}</span>
              {t.label}
            </p>
            <p className={`mt-1 text-2xl font-bold ${toneCls[t.tone]}`}>{t.value}</p>
            <p className={`mt-0.5 text-xs ${t.tone === "ok" ? "text-slate-400" : toneCls[t.tone]}`}>{t.note}</p>
          </Link>
        ))}
      </div>

      <section aria-labelledby="ow-alerts">
        <h2 id="ow-alerts" className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Alerts</h2>
        {alerts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-700 p-5 text-center text-sm text-slate-400">
            No new messages, open repairs, overdue tasks, late rent or leases ending soon.
          </p>
        ) : (
          <>
            <ul className="space-y-2">{alerts.slice(0, SHOWN).map(row)}</ul>
            {alerts.length > SHOWN && (
              <details className="mt-2">
                <summary className="cursor-pointer rounded-lg px-2 py-1.5 text-sm font-semibold text-emerald-300">{`Show ${alerts.length - SHOWN} more`}</summary>
                <ul className="mt-2 space-y-2">{alerts.slice(SHOWN).map(row)}</ul>
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}
