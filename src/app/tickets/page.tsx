import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { MetaChips } from "@/components/tickets/TicketBits";
import { createClient } from "@/lib/supabase/server";
import {
  CATEGORY_LABELS,
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  TICKET_STATUS_LABELS,
  ago,
  filterTickets,
  fromLabel,
  isUnreadForOwner,
  parseFilters,
  sortTickets,
  type TicketRow,
} from "@/lib/tickets";

type Row = TicketRow & { units: { label: string; properties: { name: string } | null } | null };

const SELECT = "rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-white outline-none focus:border-emerald-400";

/** The owner's inbox: every request from tenants, boards and committees. */
export default async function TicketsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) redirect("/");

  const f = parseFilters(await searchParams);
  const { data, error } = await supabase
    .from("tickets")
    .select("*, units(label, properties(name))")
    .order("last_activity_at", { ascending: false })
    .limit(1000);
  const all = (data ?? []) as Row[];
  const rows = sortTickets(filterTickets(all, f, user.id), user.id);
  const unread = all.filter((t) => isUnreadForOwner(t, user.id)).length;
  const now = new Date();
  const filtered = f.status !== "active" || f.category !== "all" || f.from !== "all" || f.q || f.unread;

  return (
    <AppShell active="requests">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 md:px-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Requests</h1>
          <p className="mt-1 text-sm text-slate-400">
            {unread ? `${unread} with news for you · ` : ""}
            {`${all.filter((t) => ["open", "in_progress", "waiting"].includes(t.status)).length} open of ${all.length}`}
          </p>
        </div>

        {error && <p className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{`Couldn't load requests: ${error.message}`}</p>}

        <form className="flex flex-wrap items-end gap-2 rounded-2xl border border-slate-800 bg-slate-900 p-3" method="get">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Status
            <select name="status" defaultValue={f.status} className={SELECT}>
              <option value="active">Open (all open kinds)</option>
              {TICKET_STATUSES.map((s) => <option key={s} value={s}>{TICKET_STATUS_LABELS[s]}</option>)}
              <option value="all">Everything</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Kind
            <select name="category" defaultValue={f.category} className={SELECT}>
              <option value="all">All kinds</option>
              {TICKET_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            From
            <select name="from" defaultValue={f.from} className={SELECT}>
              <option value="all">Everyone</option>
              <option value="tenant">Tenants</option>
              <option value="board">Board</option>
              <option value="committee">Committee</option>
            </select>
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-slate-400">
            Search
            <input name="q" defaultValue={f.q} placeholder="title, words, name…" className={SELECT} />
          </label>
          <label className="flex items-center gap-2 py-2 text-sm text-slate-300">
            <input type="checkbox" name="unread" value="1" defaultChecked={f.unread} className="h-4 w-4 accent-amber-400" />
            Unread only
          </label>
          <button type="submit" className="rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400">Filter</button>
          {filtered && <Link href="/tickets" className="px-2 py-2 text-sm text-slate-400 hover:text-white">Clear</Link>}
        </form>

        {rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
            {all.length ? "Nothing matches these filters." : "No requests yet. When a tenant, board or committee member opens one, it lands here and you get an email."}
          </p>
        ) : (
          <ul className="space-y-2">
            {rows.map((t) => {
              const isNew = isUnreadForOwner(t, user.id);
              const where = t.units ? `${t.units.properties?.name ?? "Property"} · ${t.units.label}` : null;
              return (
                <li key={t.id}>
                  <Link
                    href={`/tickets/${t.id}`}
                    className={`block rounded-2xl border bg-slate-900 p-4 transition hover:border-slate-500 ${isNew ? "border-gold-400/60" : "border-slate-800"}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className={`text-white ${isNew ? "font-bold" : "font-semibold"}`}>
                        {isNew && <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-gold-400 align-middle" aria-label="New" />}
                        {t.title}
                      </p>
                      <span className="shrink-0 text-xs text-slate-400">{ago(t.last_activity_at, now)}</span>
                    </div>
                    <p className="mt-1 text-sm text-slate-400">{[fromLabel(t), where].filter(Boolean).join(" · ")}</p>
                    <div className="mt-2">
                      <MetaChips category={t.category} urgency={t.urgency} status={t.status} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
