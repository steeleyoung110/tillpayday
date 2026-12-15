import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { HISTORY_FILTERS, parseHistoryFilter, type HistoryEvent } from "@/lib/property/unitHistory";
import { loadUnitHistory } from "@/lib/property/unitHistoryData";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const dateLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** One unit's whole story: tenancies, repairs, money and documents, newest first. */
export default async function UnitHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; unitId: string }>;
  searchParams: Promise<{ show?: string }>;
}) {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ id, unitId }, sp] = await Promise.all([params, searchParams]);
  const filter = parseHistoryFilter(sp.show);
  const loaded = await loadUnitHistory(id, unitId, filter);
  if (!loaded) notFound();
  const { property, unit, history } = loaded;
  const s = history.summary;
  const base = `/properties/${id}/units/${unitId}`;

  // Group by year for scanning long histories.
  const years = new Map<string, HistoryEvent[]>();
  for (const e of history.events) {
    const y = e.date.slice(0, 4);
    years.set(y, [...(years.get(y) ?? []), e]);
  }

  const stats = [
    { label: "History since", value: s.since ? dateLabel(s.since) : "—" },
    { label: unit.rental_type === "short_term" ? "Stay payouts" : "Rent collected", value: money.format(unit.rental_type === "short_term" ? s.stayPayouts : s.rentCollected) },
    { label: "Spent on this unit", value: money.format(s.spent) },
    { label: "Repairs", value: s.repairs ? `${s.repairs}${s.openRepairs ? ` · ${s.openRepairs} open` : ""}` : "None" },
    { label: "Average fix time", value: s.avgDaysToFix === null ? "—" : s.avgDaysToFix === 0 ? "Same day" : `${s.avgDaysToFix} day${s.avgDaysToFix === 1 ? "" : "s"}` },
    { label: "Tenancies", value: String(s.tenancies) },
  ];

  return (
    <AppShell active="properties">
      <div className="mx-auto max-w-3xl space-y-6 px-4 pb-16 pt-6 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link href={`/properties/${id}`} className="text-xs text-slate-400 hover:text-slate-200">
              {`← ${property.name}`}
            </Link>
            <h1 className="mt-1 text-2xl font-bold text-white">{`${unit.label} history`}</h1>
            <p className="mt-1 text-sm text-slate-400">Every tenancy, repair, payment and document for this unit.</p>
          </div>
          <a
            href={`${base}/csv`}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 transition hover:border-emerald-500 hover:text-emerald-300"
          >
            Download CSV
          </a>
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stats.map((x) => (
            <div key={x.label} className="rounded-2xl border border-slate-800 bg-slate-900 p-3.5">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">{x.label}</dt>
              <dd className="mt-1 text-lg font-bold text-white">{x.value}</dd>
            </div>
          ))}
        </dl>

        {history.upcoming.length > 0 && (
          <section className="rounded-2xl border border-gold-400/30 bg-gold-400/10 p-4">
            <h2 className="text-sm font-bold uppercase tracking-wide text-gold-300">Coming up</h2>
            <ul className="mt-2 space-y-1.5">
              {history.upcoming.map((e) => (
                <li key={e.id} className="flex flex-wrap justify-between gap-2 text-sm text-cream">
                  <span>{`${e.icon} ${e.title}`}</span>
                  <span className="text-slate-300">{dateLabel(e.date)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Show">
          {HISTORY_FILTERS.map((f) => (
            <Link
              key={f.key}
              href={f.key === "all" ? base : `${base}?show=${f.key}`}
              aria-current={filter === f.key ? "page" : undefined}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                filter === f.key ? "bg-emerald-500 text-slate-950" : "border border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
            >
              {f.label}
            </Link>
          ))}
        </nav>

        {history.events.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">Nothing here yet.</p>
        ) : (
          [...years].map(([year, events]) => (
            <section key={year}>
              <h2 className="sticky top-0 z-10 bg-slate-950/90 py-2 text-sm font-bold text-slate-300 backdrop-blur">{year}</h2>
              <ol className="relative space-y-1 border-l border-slate-800 pl-5">
                {events.map((e) => {
                  const body = (
                    <>
                      <span aria-hidden className="absolute -left-[0.95rem] top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-sm ring-2 ring-slate-950">
                        {e.icon}
                      </span>
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-semibold text-slate-100">{e.title}</span>
                        {e.amount !== null && (
                          <span className={`tabular-nums font-semibold ${e.amount < 0 ? "text-red-300" : "text-emerald-300"}`}>
                            {e.amount < 0 ? `−${money.format(-e.amount)}` : `+${money.format(e.amount)}`}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-slate-400">{[dateLabel(e.date), e.detail].filter(Boolean).join(" · ")}</span>
                    </>
                  );
                  return (
                    <li key={e.id} className="relative">
                      {e.href ? (
                        <Link href={e.href} className="block rounded-xl px-3 py-2 transition hover:bg-slate-900">
                          {body}
                        </Link>
                      ) : (
                        <div className="px-3 py-2">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))
        )}
      </div>
    </AppShell>
  );
}
