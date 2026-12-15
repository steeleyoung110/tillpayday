import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { DeadlineForm } from "@/components/deadlines/DeadlineForm";
import { DeadlineRow } from "@/components/deadlines/DeadlineRow";
import { daysUntil, groupDeadlines, prettyDate, whenLabel, type Deadline } from "@/lib/deadlines";
import { todayIn } from "@/lib/ops/board";
import { getPortfolioData } from "@/lib/property/data";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const COLS = "id, property_id, title, category, due_date, repeat, remind_days, notes, done_at, last_done_on, created_at";
const pretty = prettyDate;

/**
 * Deadlines: insurance renewals, licenses, inspections, tax dates — each with
 * warnings ahead of time on Overwatch. Lease end dates show here too,
 * straight from your leases.
 */
export default async function DeadlinesPage() {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const today = todayIn();
  const [{ data }, portfolio] = await Promise.all([supabase.from("deadlines").select(COLS).order("due_date").limit(1000), getPortfolioData()]);
  const list = (data ?? []) as Deadline[];
  const g = groupDeadlines(list, today);
  const properties = portfolio.properties.filter((p) => !p.is_archived).map((p) => ({ id: p.id, name: p.name }));
  const propName = new Map(portfolio.properties.map((p) => [p.id, p.name]));

  // Lease ends in the next year, from the leases themselves (nothing to enter).
  const unitProp = new Map(portfolio.units.map((u) => [u.id, u]));
  const tenant = new Map(portfolio.tenants.map((t) => [t.id, t.full_name]));
  const leaseEnds = portfolio.leases
    .filter((l) => l.status === "active" && l.end_date && daysUntil(today, l.end_date) <= 365)
    .map((l) => ({ l, unit: unitProp.get(l.unit_id) }))
    .sort((a, b) => a.l.end_date!.localeCompare(b.l.end_date!));

  const section = (title: string, items: Deadline[], note?: string) =>
    items.length > 0 && (
      <section>
        <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-300">{`${title} · ${items.length}`}</h2>
        {note && <p className="-mt-1 mb-2 text-xs text-slate-400">{note}</p>}
        <ul className="space-y-2">
          {items.map((d) => (
            <DeadlineRow key={d.id} d={d} today={today} propertyName={d.property_id ? (propName.get(d.property_id) ?? null) : null} properties={properties} />
          ))}
        </ul>
      </section>
    );

  return (
    <AppShell active="dashboard">
      <div className="mx-auto max-w-3xl space-y-6 px-4 pb-16 pt-6 md:px-6">
        <div>
          <Link href="/" className="text-xs text-slate-400 hover:text-slate-200">← Overwatch</Link>
          <h1 className="mt-1 text-2xl font-bold text-white">Deadlines</h1>
          <p className="mt-1 text-sm text-slate-400">
            Insurance, licenses, inspections, taxes and permits. Overwatch warns you ahead of each one; only you can see these.
          </p>
        </div>

        {list.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-700 p-5 text-sm text-slate-300">
            Nothing tracked yet. Start with the ones that cost money if missed: insurance renewals, rental licenses, fire and boiler inspections, property tax dates.
          </p>
        )}

        {section("Overdue", g.overdue)}
        {section("Next 30 days", g.next30)}
        {section("Later", g.later)}

        <details className="rounded-2xl border border-slate-800 bg-slate-900 p-4" open={list.length === 0}>
          <summary className="cursor-pointer font-semibold text-emerald-300">+ Add a deadline</summary>
          <div className="mt-4">
            <DeadlineForm properties={properties} />
          </div>
        </details>

        {leaseEnds.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-300">Lease ends · from your leases</h2>
            <ul className="space-y-1.5 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-sm">
              {leaseEnds.map(({ l, unit }) => (
                <li key={l.id} className="flex flex-wrap justify-between gap-2">
                  <Link href={unit ? `/properties/${unit.property_id}/units/${unit.id}` : "/properties"} className="text-slate-100 hover:text-emerald-300">
                    {`📄 ${[unit ? propName.get(unit.property_id) : null, unit?.label, l.tenant_id ? tenant.get(l.tenant_id) : null].filter(Boolean).join(" · ")}`}
                  </Link>
                  <span className={daysUntil(today, l.end_date!) < 0 ? "text-red-300" : daysUntil(today, l.end_date!) <= 60 ? "text-amber-300" : "text-slate-400"}>
                    {`${whenLabel(daysUntil(today, l.end_date!)).replace("Due", "Ends").replace("overdue", "ago")} · ${pretty(l.end_date!)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {g.done.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-slate-400">{`Done · ${g.done.length}`}</summary>
            <ul className="mt-2 space-y-2">
              {g.done.map((d) => (
                <DeadlineRow key={d.id} d={d} today={today} propertyName={d.property_id ? (propName.get(d.property_id) ?? null) : null} properties={properties} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </AppShell>
  );
}
