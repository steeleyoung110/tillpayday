import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { InstantAction } from "@/components/InstantAction";
import { LegalFooter } from "@/components/LegalFooter";
import { MoneyInput } from "@/components/MoneyInput";
import { LazyPropertyCashFlowChart } from "@/components/lazy/LazyCharts";
import {
  CategoryBreakdown,
  FinanceCards,
  YearPicker,
  currency,
  currencyCents,
} from "@/components/propertyPanels";
import {
  addBooking,
  addLease,
  addMortgage,
  addPropertyExpense,
  addUnit,
  deleteBooking,
  deleteLease,
  deleteMortgagePayment,
  deletePropertyExpense,
  deleteRentPayment,
  deleteUnit,
  endLease,
  logMortgagePayment,
  logRentPayment,
  markRentPaymentReceived,
  setPropertyArchived,
  setRentalShare,
  setUnitRentalType,
  updateMortgage,
  updatePropertyValue,
} from "@/app/propertyActions";
import { addRentSchedule, deleteRentSchedule, endRentSchedule } from "@/app/opsActions";
import { BookingCsvImport } from "@/components/BookingCsvImport";
import { LeaseCard, ReportPeriods, ReportSettingsForm } from "@/components/LeasePaperwork";
import { getPaperwork } from "@/lib/property/paperwork";
import { PropertyDocs, type PropertyDoc } from "@/components/PropertyDocs";
import { nightsBetween } from "@/lib/property/bookingCsv";
import { balanceLabel, leaseBalance } from "@/lib/property/tenancy";
import { getPortfolioData } from "@/lib/property/data";
import {
  equitySummary,
  isBookingPending,
  loanSplitEstimate,
  yearFinance,
  yearsWithActivity,
} from "@/lib/property/finance";
import {
  EXPENSE_CATEGORY_LABELS,
  PLATFORM_LABELS,
  PROPERTY_TYPE_LABELS,
  type ExpenseCategory,
} from "@/lib/property/rows";
import { FREQUENCY_LABELS, type RentScheduleRow } from "@/lib/ops/rows";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

const inputCls =
  "w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-sm text-white outline-none focus:border-emerald-400";
const btnCls =
  "rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400";
const delCls = "text-xs text-slate-400 transition hover:text-red-400";

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** One property: records, ledgers, and its own yearly finances. */
export default async function PropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string }>;
}) {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ id }, sp, data] = await Promise.all([params, searchParams, getPortfolioData()]);
  const property = data.properties.find((p) => p.id === id);
  if (!property) notFound();

  const todayISO = new Date().toISOString().slice(0, 10);
  const currentYear = Number(todayISO.slice(0, 4));
  const years = yearsWithActivity(
    {
      rentPayments: data.rentPayments.filter((r) => r.property_id === id),
      expenses: data.expenses.filter((e) => e.property_id === id),
      mortgagePayments: data.mortgagePayments.filter((m) => m.property_id === id),
      bookings: data.bookings.filter((b) => b.property_id === id),
      mortgages: data.mortgages.filter((m) => m.property_id === id),
    },
    currentYear,
  );
  const requested = Number(sp.year);
  const year = years.includes(requested) ? requested : currentYear;

  const f = yearFinance(data, year, id, todayISO);
  const eq = equitySummary(data.properties, data.mortgages, id);

  const units = data.units.filter((u) => u.property_id === id);
  const unitIds = new Set(units.map((u) => u.id));
  const leases = data.leases.filter((l) => unitIds.has(l.unit_id));
  const tenantName = new Map(data.tenants.map((t) => [t.id, t.full_name]));
  const unitLabel = new Map(units.map((u) => [u.id, u.label]));

  // A lease that ran past its end date without being renewed or closed out is
  // still the tenant's lease (they're still there) — it shows as past due.
  const activeLeases = leases.filter((l) => l.status === "active" && l.start_date <= todayISO);
  const leaseByUnit = new Map(activeLeases.map((l) => [l.unit_id, l]));

  const rents = data.rentPayments.filter((r) => r.property_id === id);
  const expenses = data.expenses.filter((e) => e.property_id === id);
  const mortgages = data.mortgages.filter((m) => m.property_id === id);
  const mortgagePays = data.mortgagePayments.filter((m) => m.property_id === id);

  // Document vault: list this property's files with short-lived signed links.
  const { data: fileList } = await supabase.storage
    .from("property-docs")
    .list(`${user.id}/${id}`, { sortBy: { column: "created_at", order: "desc" } });
  const docs: PropertyDoc[] = await Promise.all(
    (fileList ?? [])
      .filter((f) => f.name && f.id)
      .map(async (f) => {
        const { data: signed } = await supabase.storage
          .from("property-docs")
          .createSignedUrl(`${user.id}/${id}/${f.name}`, 3600);
        return {
          name: f.name,
          url: signed?.signedUrl ?? "#",
          sizeKB: f.metadata?.size ? Math.max(1, Math.round(f.metadata.size / 1024)) : null,
        };
      }),
  );

  // Payment plans: when a lease's money is expected, if not monthly.
  const { data: scheduleRows } = await supabase
    .from("rent_schedules")
    .select("*")
    .eq("property_id", id)
    .order("start_date");
  const schedules = (scheduleRows as RentScheduleRow[]) ?? [];

  const paperwork = await getPaperwork(data, todayISO);
  const leaseVMs = paperwork.leases[id] ?? [];
  const reports = paperwork.reports[id] ?? null;
  const isShortTerm = paperwork.shortTerm.includes(id);

  const depositsHeld = activeLeases.reduce((s, l) => s + Number(l.deposit_amount), 0);
  const rentalShare = Number(property.rental_share ?? 100);

  const strUnits = units.filter((u) => u.rental_type === "short_term");
  const bookings = data.bookings.filter(
    (b) => b.property_id === id && b.status !== "canceled",
  );
  // A stay is PENDING (purple, counts toward nothing) through its check-out
  // day; it becomes real income the day after the guest leaves.
  const upcomingStays = bookings
    .filter((b) => isBookingPending(b, todayISO))
    .sort((a, b) => a.check_in.localeCompare(b.check_in));
  const pastStays = bookings
    .filter((b) => !isBookingPending(b, todayISO))
    .sort((a, b) => b.check_in.localeCompare(a.check_in));
  const showStays = strUnits.length > 0 || bookings.length > 0;
  const defaultCheckOut = (() => {
    const d = new Date(`${todayISO}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 2);
    return d.toISOString().slice(0, 10);
  })();

  const leaseLabel = (leaseId: string | null) => {
    const l = leases.find((x) => x.id === leaseId);
    if (!l) return null;
    const who = l.tenant_id ? tenantName.get(l.tenant_id) : null;
    return `${unitLabel.get(l.unit_id) ?? "Unit"}${who ? ` — ${who}` : ""}`;
  };

  return (
    <AppShell active="properties">
      <div className="mx-auto max-w-4xl space-y-6 px-6 pt-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link href="/properties" className="text-xs text-slate-400 hover:text-slate-200">
              ← All properties
            </Link>
            <h1 className="mt-1 text-2xl font-bold text-white">{property.name}</h1>
            <p className="mt-1 text-sm text-slate-400">
              {[property.address, PROPERTY_TYPE_LABELS[property.property_type]]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/properties/${id}/export`}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-200 transition hover:border-emerald-500 hover:text-emerald-300"
            >
              Download Excel
            </a>
            <YearPicker years={years} active={year} basePath={`/properties/${id}`} />
          </div>
        </div>

        {/* Value / debt / equity, with an inline value update. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Value</p>
            <p className="mt-1 text-2xl font-bold text-white">
              {eq.value > 0 ? currency.format(eq.value) : "not set"}
            </p>
            <form action={updatePropertyValue} className="mt-2 flex gap-2">
              <input type="hidden" name="id" value={id} />
              <MoneyInput
                name="current_value"
                placeholder="update value"
                className={inputCls}
                ariaLabel="Update current value"
              />
              <button type="submit" className="shrink-0 rounded-lg bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-600">
                save
              </button>
            </form>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Owed</p>
            <p className="mt-1 text-2xl font-bold text-rose-400">{currency.format(eq.debt)}</p>
            {eq.debtIncomplete && (
              <p className="mt-1 text-xs text-amber-300">
                A loan has no balance entered yet — Owed and Equity are missing it.
              </p>
            )}
            {property.purchase_price != null && (
              <p className="mt-1 text-xs text-slate-400">
                {`bought for ${currency.format(Number(property.purchase_price))}${property.purchase_date ? ` on ${fmtDate(property.purchase_date)}` : ""}`}
              </p>
            )}
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Equity</p>
            <p className="mt-1 text-2xl font-bold text-emerald-300">
              {currency.format(eq.equity)}
            </p>
          </div>
        </div>

        {/* House-hack share */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-900 px-4 py-3">
          <p className="text-xs text-slate-400">
            {rentalShare < 100
              ? `Counting ${rentalShare}% of this property's costs — the rest is the home you live in. Equity and the loan balance stay at 100%: you owe all of it.`
              : "Live in part of this one? Set the rental share and only that slice of the costs counts."}
          </p>
          <form action={setRentalShare} className="flex items-center gap-2">
            <input type="hidden" name="id" value={id} />
            <label className="text-xs text-slate-400">
              {"rental share % "}
              <input
                type="number"
                name="rental_share"
                min={1}
                max={100}
                step={1}
                defaultValue={rentalShare}
                className="ml-1 w-20 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-sm text-white outline-none focus:border-emerald-400"
              />
            </label>
            <button type="submit" className="rounded-lg bg-slate-700 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-600">
              save
            </button>
          </form>
        </div>

        {/* This year's numbers */}
        <FinanceCards
          f={f}
          throughMonth={year === currentYear ? Number(todayISO.slice(5, 7)) : 12}
        />

        <Panel title={`${year} month by month`}>
          <LazyPropertyCashFlowChart months={f.months} />
        </Panel>

        {/* Units & leases */}
        <Panel
          title={`Units & leases${depositsHeld > 0 ? ` — ${currency.format(depositsHeld)} in deposits held` : ""}`}
        >
          <ul className="space-y-3">
            {units.map((u) => {
              const lease = leaseByUnit.get(u.id);
              const pastLeases = leases.filter((l) => l.unit_id === u.id && l !== lease);
              return (
                <li key={u.id} className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-3 font-semibold text-white">
                      {u.label}
                      <Link href={`/properties/${id}/units/${u.id}`} className="text-xs font-semibold text-emerald-300 hover:text-emerald-200">
                        History →
                      </Link>
                    </p>
                    {u.rental_type === "short_term" ? (
                      <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-300">
                        short-term · nightly stays
                      </span>
                    ) : lease ? (
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                        {`rented · ${currencyCents.format(Number(lease.rent_amount))}/mo`}
                      </span>
                    ) : (
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                        vacant
                      </span>
                    )}
                  </div>

                  {u.rental_type === "short_term" ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300">
                      <span>Stays and income for this unit live in the Stays panel below.</span>
                      <InstantAction
                        action={setUnitRentalType}
                        values={{ id: u.id, property_id: id, rental_type: "long_term" }}
                        message={`${u.label} is a long-term rental again.`}
                        className="text-xs text-slate-400 transition hover:text-sky-300"
                      >
                        switch to long-term
                      </InstantAction>
                    </div>
                  ) : lease ? (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300">
                      <span>
                        {`${lease.tenant_id ? tenantName.get(lease.tenant_id) ?? "Tenant" : "Tenant"} · since ${fmtDate(lease.start_date)} · due day ${lease.due_day}${Number(lease.deposit_amount) > 0 ? ` · ${currency.format(Number(lease.deposit_amount))} deposit held` : ""}`}
                        {(() => {
                          const bal = leaseBalance(
                            lease,
                            data.rentPayments.filter((r) => r.lease_id === lease.id),
                            todayISO,
                          );
                          return bal.owed > 0.005 ? (
                            <span className="ml-2 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-semibold text-rose-300">
                              {`${currency.format(bal.owed)} owed · ${balanceLabel(bal)}`}
                            </span>
                          ) : (
                            <span className="ml-2 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                              {balanceLabel(bal)}
                            </span>
                          );
                        })()}
                      </span>
                      <InstantAction
                        action={endLease}
                        values={{ id: lease.id, property_id: id, end_date: todayISO }}
                        message={`Lease ended today — ${u.label} is now vacant.`}
                        className="text-xs text-slate-400 transition hover:text-amber-300"
                      >
                        end lease
                      </InstantAction>
                      {leaseVMs.find((v) => v.id === lease.id) && (
                        <div className="mt-2 w-full">
                          <LeaseCard lease={leaseVMs.find((v) => v.id === lease.id)!} userId={user.id} compact />
                        </div>
                      )}
                    </div>
                  ) : (
                    <form
                      action={addLease}
                      className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3"
                    >
                      <input type="hidden" name="unit_id" value={u.id} />
                      <input type="hidden" name="property_id" value={id} />
                      <input
                        name="tenant_name"
                        placeholder="tenant name"
                        className={`${inputCls} col-span-2 sm:col-span-1`}
                        aria-label={`Tenant name for ${u.label}`}
                      />
                      <MoneyInput
                        name="rent_amount"
                        placeholder="rent / month"
                        required
                        className={inputCls}
                        ariaLabel={`Monthly rent for ${u.label}`}
                      />
                      <input
                        type="date" min="2000-01-01" max="2100-12-31"
                        name="start_date"
                        defaultValue={todayISO}
                        required
                        className={inputCls}
                        aria-label="Lease start date"
                      />
                      <MoneyInput
                        name="deposit_amount"
                        placeholder="deposit (optional)"
                        className={inputCls}
                        ariaLabel="Deposit amount"
                      />
                      <label className="block text-xs text-slate-400">
                        lease ends (optional)
                        <input type="date" min="2000-01-01" max="2100-12-31" name="end_date" className={`mt-0.5 ${inputCls}`} />
                      </label>
                      <label className="block text-xs text-slate-400">
                        due day
                        <input
                          type="number"
                          name="due_day"
                          min={1}
                          max={28}
                          defaultValue={1}
                          className={`mt-0.5 ${inputCls}`}
                        />
                      </label>
                      <button type="submit" className={`${btnCls} self-end`}>
                        Start lease
                      </button>
                    </form>
                  )}

                  {u.rental_type === "long_term" && !lease && (
                    <div className="mt-2 text-right">
                      <InstantAction
                        action={setUnitRentalType}
                        values={{ id: u.id, property_id: id, rental_type: "short_term" }}
                        message={`${u.label} is now a short-term rental — log stays or import a CSV below.`}
                        className="text-xs text-slate-500 transition hover:text-sky-300"
                      >
                        {`rent ${u.label} nightly (short-term) instead`}
                      </InstantAction>
                    </div>
                  )}

                  {pastLeases.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-slate-800 pt-2">
                      {pastLeases.map((l) => (
                        <li
                          key={l.id}
                          className="flex items-center justify-between text-xs text-slate-500"
                        >
                          <span>
                            {`${l.tenant_id ? tenantName.get(l.tenant_id) ?? "Tenant" : "Tenant"} · ${currency.format(Number(l.rent_amount))}/mo · ${fmtDate(l.start_date)}${l.end_date ? ` → ${fmtDate(l.end_date)}` : " → open"}`}
                          </span>
                          <InstantAction
                            action={deleteLease}
                            values={{ id: l.id, property_id: id }}
                            message="Lease record deleted."
                            className={delCls}
                          >
                            delete
                          </InstantAction>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>

          <form action={addUnit} className="mt-3 flex gap-2">
            <input type="hidden" name="property_id" value={id} />
            <input
              name="label"
              placeholder="add a unit (e.g. Unit B, Garage apt)"
              className={inputCls}
              aria-label="New unit label"
            />
            <button type="submit" className="shrink-0 rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-slate-600">
              Add unit
            </button>
          </form>
          {units.length > 1 && (
            <p className="mt-2 text-xs text-slate-500">
              Deleting a unit removes its leases too — end leases instead if the history matters.
            </p>
          )}
          {units
            .filter((u) => !leaseByUnit.get(u.id) && leases.every((l) => l.unit_id !== u.id))
            .map((u) => (
              <div key={u.id} className="mt-1 text-right">
                <InstantAction
                  action={deleteUnit}
                  values={{ id: u.id, property_id: id }}
                  message={`${u.label} removed.`}
                  className={delCls}
                >
                  {`remove ${u.label}`}
                </InstantAction>
              </div>
            ))}
        </Panel>

        {/* Short-term stays: schedule, manual log, CSV import */}
        {showStays && (
          <Panel
            title={`Stays${f.bookedNights > 0 ? ` — ${f.bookedNights} nights booked in ${year}` : ""}`}
          >
            {f.bookedNights > 0 && (
              <div className="mb-4 grid grid-cols-3 gap-3">
                {(() => {
                  const daysInYear = Number(todayISO.slice(0, 4)) === year
                    ? Math.max(
                        1,
                        Math.round(
                          (Date.parse(`${todayISO}T00:00:00Z`) -
                            Date.parse(`${year}-01-01T00:00:00Z`)) /
                            86400000,
                        ) + 1,
                      )
                    : Math.round(
                        (Date.parse(`${year + 1}-01-01T00:00:00Z`) -
                          Date.parse(`${year}-01-01T00:00:00Z`)) /
                          86400000,
                      );
                  const occupancy = Math.round((f.bookedNights / daysInYear) * 100);
                  const busiest = f.months.reduce((a, b) =>
                    b.bookedNights > a.bookedNights ? b : a,
                  );
                  const stats = [
                    {
                      label: "Occupancy",
                      value: `${Math.min(100, occupancy)}%`,
                      foot: `${f.bookedNights} of ${daysInYear} nights${year === Number(todayISO.slice(0, 4)) ? " so far" : ""}`,
                    },
                    {
                      label: "Avg per night",
                      value: currencyCents.format(
                        f.bookedNights > 0 ? f.strIncome / f.bookedNights : 0,
                      ),
                      foot: `${currency.format(f.strIncome)} from stays`,
                    },
                    {
                      label: "Busiest month",
                      value: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][busiest.month - 1],
                      foot: `${busiest.bookedNights} nights`,
                    },
                  ];
                  return stats.map((s) => (
                    <div key={s.label} className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{s.label}</p>
                      <p className="mt-0.5 text-xl font-bold text-white">{s.value}</p>
                      <p className="text-xs text-slate-500">{s.foot}</p>
                    </div>
                  ));
                })()}
              </div>
            )}
            {upcomingStays.length > 0 && (
              <>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  {"Schedule — "}
                  <span className="normal-case text-violet-300">
                    purple payouts are pending until the day after checkout
                  </span>
                </h3>
                <ul className="mt-2 space-y-1.5">
                  {upcomingStays.map((b) => (
                    <li key={b.id} className="flex items-center justify-between text-sm">
                      <span className="text-slate-200">
                        {`${fmtDate(b.check_in)} → ${fmtDate(b.check_out)} · ${nightsBetween(b.check_in, b.check_out)} nights`}
                        <span className="text-violet-300">
                          {` · ${currencyCents.format(Number(b.payout))} pending`}
                        </span>
                        <span className="text-slate-400">
                          {`${b.guest_name ? ` · ${b.guest_name}` : ""} · ${PLATFORM_LABELS[b.platform]}`}
                        </span>
                      </span>
                      <InstantAction
                        action={deleteBooking}
                        values={{ id: b.id, property_id: id }}
                        message="Stay deleted."
                        className={delCls}
                      >
                        delete
                      </InstantAction>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {/* Log one stay by hand */}
            <form action={addBooking} className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-6">
              <input type="hidden" name="property_id" value={id} />
              {strUnits.length === 1 && (
                <input type="hidden" name="unit_id" value={strUnits[0].id} />
              )}
              <input name="guest_name" placeholder="guest (optional)" className={inputCls} aria-label="Guest name" />
              <input type="date" min="2000-01-01" max="2100-12-31" name="check_in" defaultValue={todayISO} required className={inputCls} aria-label="Check-in" />
              <input type="date" min="2000-01-01" max="2100-12-31" name="check_out" defaultValue={defaultCheckOut} required className={inputCls} aria-label="Check-out" />
              <MoneyInput name="payout" placeholder="payout" required className={inputCls} ariaLabel="Payout" />
              <select name="platform" className={inputCls} defaultValue="direct" aria-label="Platform">
                {Object.entries(PLATFORM_LABELS).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
              <button type="submit" className={`${btnCls} self-end`}>
                Log stay
              </button>
            </form>

            <div className="mt-4">
              <BookingCsvImport
                propertyId={id}
                units={(strUnits.length > 0 ? strUnits : units).map((u) => ({
                  id: u.id,
                  label: u.label,
                }))}
              />
            </div>

            {pastStays.length > 0 && (
              <ul className="mt-4 space-y-1.5 border-t border-slate-800 pt-3">
                {pastStays.slice(0, 10).map((b) => (
                  <li key={b.id} className="flex items-center justify-between text-sm">
                    <span className="text-slate-300">
                      {`${fmtDate(b.check_in)} · ${nightsBetween(b.check_in, b.check_out)} nights · ${currencyCents.format(Number(b.payout))}${b.guest_name ? ` · ${b.guest_name}` : ""} · ${PLATFORM_LABELS[b.platform]}`}
                    </span>
                    <InstantAction
                      action={deleteBooking}
                      values={{ id: b.id, property_id: id }}
                      message="Stay deleted."
                      className={delCls}
                    >
                      delete
                    </InstantAction>
                  </li>
                ))}
                {pastStays.length > 10 && (
                  <li className="text-xs text-slate-500">{`${pastStays.length - 10} older stays not shown — they still count in the yearly numbers`}</li>
                )}
              </ul>
            )}
          </Panel>
        )}

        {/* Rental reports (short-term units) */}
        {isShortTerm && (
          <Panel title="Rental reports">
            <p className="mb-3 text-xs text-slate-500">
              Upload each period&apos;s completed rentals (an owner statement or the Inn&apos;s revenue report). A period is
              due once it ends and past due after its grace days.
            </p>
            <ReportSettingsForm propertyId={id} reports={reports} />
            {reports && (
              <div className="mt-4">
                <ReportPeriods propertyId={id} userId={user.id} reports={reports} limit={6} />
              </div>
            )}
          </Panel>
        )}

        {/* Payment plans */}
        {leases.length > 0 && (
          <Panel title="Payment plan">
            <p className="text-xs text-slate-500">
              When a tenant pays on a different rhythm than the lease (say $700 every Monday toward monthly rent
              and a back balance). Rent still counts monthly on the lease, so the balance stays honest; the plan
              only sets when payments are expected. Each one shows on the Board, where you answer &ldquo;Has it
              been received?&rdquo;
            </p>
            {schedules.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {schedules.map((s) => {
                  const ended = !!s.end_date && s.end_date < todayISO;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className={ended ? "text-slate-500" : "text-slate-300"}>
                        {`${currencyCents.format(Number(s.amount))} ${FREQUENCY_LABELS[s.frequency]} from ${fmtDate(s.start_date)}${s.end_date ? ` to ${fmtDate(s.end_date)}` : ""}${leaseLabel(s.lease_id) ? ` · ${leaseLabel(s.lease_id)}` : ""}${s.note ? ` — ${s.note}` : ""}`}
                      </span>
                      <span className="flex items-center gap-3">
                        {!s.end_date && (
                          <InstantAction
                            action={endRentSchedule}
                            values={{ id: s.id, property_id: id }}
                            message="Plan ended today."
                            className="text-xs text-slate-400 transition hover:text-amber-300"
                          >
                            end plan
                          </InstantAction>
                        )}
                        <InstantAction
                          action={deleteRentSchedule}
                          values={{ id: s.id, property_id: id }}
                          message="Plan deleted. Payments already logged stay in the ledger."
                          className={delCls}
                        >
                          delete
                        </InstantAction>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            <form action={addRentSchedule} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-6">
              <input type="hidden" name="property_id" value={id} />
              <select name="lease_id" required className={inputCls} aria-label="Which lease" defaultValue={activeLeases[0]?.id ?? leases[0]?.id ?? ""}>
                {leases.map((l) => (
                  <option key={l.id} value={l.id}>
                    {`${leaseLabel(l.id) ?? "Lease"} (${l.start_date.slice(0, 7)})`}
                  </option>
                ))}
              </select>
              <MoneyInput name="amount" placeholder="amount" required className={inputCls} ariaLabel="Payment amount" />
              <select name="frequency" defaultValue="weekly" className={inputCls} aria-label="How often">
                <option value="weekly">every week</option>
                <option value="biweekly">every 2 weeks</option>
                <option value="monthly">every month</option>
              </select>
              <label className="block text-xs text-slate-400">
                first payment due
                <input type="date" min="2000-01-01" max="2100-12-31" name="start_date" required defaultValue={todayISO} className={`mt-0.5 ${inputCls}`} />
              </label>
              <label className="block text-xs text-slate-400">
                ends (optional)
                <input type="date" min="2000-01-01" max="2100-12-31" name="end_date" className={`mt-0.5 ${inputCls}`} />
              </label>
              <button type="submit" className={`${btnCls} self-end`}>
                Add plan
              </button>
            </form>
          </Panel>
        )}

        {/* Rent ledger */}
        <Panel title="Rent received">
          <form action={logRentPayment} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <input type="hidden" name="property_id" value={id} />
            <MoneyInput
              name="amount"
              placeholder="amount"
              required
              className={inputCls}
              ariaLabel="Rent amount received"
            />
            <select name="status" className={inputCls} defaultValue="received" aria-label="Received or pending">
              <option value="received">received</option>
              <option value="pending">pending — expected on…</option>
            </select>
            <input
              type="date" min="2000-01-01" max="2100-12-31"
              name="paid_date"
              defaultValue={todayISO}
              required
              className={inputCls}
              aria-label="Date received (or expected, if pending)"
            />
            <select name="lease_id" className={inputCls} aria-label="Which lease" defaultValue={activeLeases[0]?.id ?? ""}>
              <option value="">{units.length > 1 ? "which unit?" : "lease"}</option>
              {activeLeases.map((l) => (
                <option key={l.id} value={l.id}>
                  {leaseLabel(l.id)}
                </option>
              ))}
            </select>
            <label className="block text-xs text-slate-400">
              covers month
              <input type="month" name="period_month" className={`mt-0.5 ${inputCls}`} />
            </label>
            <button type="submit" className={`${btnCls} self-end`}>
              Log rent
            </button>
            <p className="col-span-2 text-xs text-slate-500 sm:col-span-6">
              Pending = promised money (a check in the mail, assistance approved). It
              shows in purple and counts toward nothing — not income, not the
              tenant&apos;s balance — until you mark it received.
            </p>
          </form>

          <ul className="mt-4 space-y-1.5">
            {rents.length === 0 && (
              <li className="text-sm text-slate-400">No rent logged yet.</li>
            )}
            {rents.slice(0, 12).map((r) => {
              const pending = r.status === "pending";
              const when = pending
                ? `expected ${fmtDate(r.expected_date ?? todayISO)}`
                : fmtDate(r.paid_date ?? r.created_at.slice(0, 10));
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className={pending ? "text-violet-300" : "text-slate-300"}>
                    {pending && (
                      <span className="mr-2 rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-semibold text-violet-300">
                        Pending
                      </span>
                    )}
                    {`${currencyCents.format(Number(r.amount))} · ${when}${r.period_month ? ` (covers ${r.period_month.slice(0, 7)})` : ""}${leaseLabel(r.lease_id) ? ` · ${leaseLabel(r.lease_id)}` : ""}${r.note ? ` — ${r.note}` : ""}`}
                  </span>
                  <span className="flex items-center gap-3">
                    {pending && (
                      <InstantAction
                        action={markRentPaymentReceived}
                        values={{ id: r.id, property_id: id, paid_date: todayISO }}
                        message="It landed — the payment now counts as received today."
                        className="text-xs font-semibold text-violet-300 transition hover:text-emerald-300"
                      >
                        mark received
                      </InstantAction>
                    )}
                    <InstantAction
                      action={deleteRentPayment}
                      values={{ id: r.id, property_id: id }}
                      message="Rent entry deleted."
                      className={delCls}
                    >
                      delete
                    </InstantAction>
                  </span>
                </li>
              );
            })}
            {rents.length > 12 && (
              <li className="text-xs text-slate-500">{`${rents.length - 12} older entries not shown`}</li>
            )}
          </ul>
        </Panel>

        {/* Expense ledger */}
        <Panel title="Expenses">
          <form action={addPropertyExpense} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <input type="hidden" name="property_id" value={id} />
            <MoneyInput
              name="amount"
              placeholder="amount"
              required
              className={inputCls}
              ariaLabel="Expense amount"
            />
            <input
              type="date" min="2000-01-01" max="2100-12-31"
              name="expense_date"
              defaultValue={todayISO}
              required
              className={inputCls}
              aria-label="Expense date"
            />
            <select name="category" className={inputCls} defaultValue="repairs" aria-label="Category">
              {(Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]).map((c) => (
                <option key={c} value={c}>
                  {EXPENSE_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <select name="cadence" className={inputCls} defaultValue="one_time" aria-label="Repeats">
              <option value="one_time">one-time</option>
              <option value="monthly">repeats monthly</option>
              <option value="quarterly">repeats quarterly</option>
              <option value="yearly">repeats yearly</option>
            </select>
            <input name="note" placeholder="note (optional)" className={inputCls} aria-label="Note" />
            <button type="submit" className={`${btnCls} self-end`}>
              Log expense
            </button>
            <p className="col-span-2 text-xs text-slate-500 sm:col-span-6">
              A repeating bill (COA dues, insurance) is one entry — it counts every
              scheduled month through today automatically, never the future.
            </p>
          </form>

          <ul className="mt-4 space-y-1.5">
            {expenses.length === 0 && (
              <li className="text-sm text-slate-400">No expenses logged yet.</li>
            )}
            {expenses.slice(0, 15).map((e) => (
              <li key={e.id} className="flex items-center justify-between text-sm">
                <span className="text-slate-300">
                  {`${currencyCents.format(Number(e.amount))} · ${EXPENSE_CATEGORY_LABELS[e.category]} · ${fmtDate(e.expense_date)}${e.cadence !== "one_time" ? ` · repeats ${e.cadence}` : ""}${e.note ? ` — ${e.note}` : ""}`}
                </span>
                <InstantAction
                  action={deletePropertyExpense}
                  values={{ id: e.id, property_id: id }}
                  message="Expense deleted."
                  className={delCls}
                >
                  delete
                </InstantAction>
              </li>
            ))}
            {expenses.length > 15 && (
              <li className="text-xs text-slate-500">{`${expenses.length - 15} older entries not shown`}</li>
            )}
          </ul>
        </Panel>

        {/* Where the year's money went */}
        <Panel title={`Where ${year}'s money went`}>
          <CategoryBreakdown f={f} />
        </Panel>

        {/* Mortgage */}
        <Panel title="Mortgage">
          {mortgages.length === 0 ? (
            <p className="text-sm text-slate-400">
              No loan on record. Free and clear, or add it below so debt service shows up
              in the yearly numbers.
            </p>
          ) : (
            <ul className="space-y-3">
              {mortgages.map((m) => (
                <li key={m.id} className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-white">{m.lender}</p>
                    <p className="text-sm text-slate-300">
                      {m.current_balance == null ? (
                        <span className="text-amber-300">balance not set yet</span>
                      ) : (
                        `${currency.format(Number(m.current_balance))} balance`
                      )}
                      {`${m.interest_rate != null ? ` · ${Number(m.interest_rate)}%` : ""}${Number(m.monthly_payment) > 0 ? ` · ${currencyCents.format(Number(m.monthly_payment))}/mo` : ""}${m.start_date ? ` · since ${fmtDate(m.start_date)}` : ""}${m.payoff_date ? ` · paid off ${fmtDate(m.payoff_date)}` : ""}`}
                    </p>
                  </div>
                  {(() => {
                    const est = loanSplitEstimate(
                      m.current_balance == null ? null : Number(m.current_balance),
                      m.interest_rate == null ? null : Number(m.interest_rate),
                      Number(m.monthly_payment),
                    );
                    if (!est) return null;
                    return (
                      <p className="mt-1 text-xs text-slate-400">
                        {est.underwater
                          ? `⚠ At ${Number(m.interest_rate)}%, interest alone is ${currencyCents.format(est.interest)}/mo — the payment doesn't cover it.`
                          : `Right now ≈ ${currencyCents.format(est.interest)} of each payment is interest, ${currencyCents.format(est.principal)} builds equity.`}
                      </p>
                    );
                  })()}

                  <form action={logMortgagePayment} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-6">
                    <input type="hidden" name="mortgage_id" value={m.id} />
                    <input type="hidden" name="property_id" value={id} />
                    <MoneyInput
                      name="amount"
                      defaultValue={Number(m.monthly_payment) > 0 ? Number(m.monthly_payment) : undefined}
                      placeholder="payment"
                      required
                      className={inputCls}
                      ariaLabel="Payment amount"
                    />
                    <input
                      type="date" min="2000-01-01" max="2100-12-31"
                      name="paid_date"
                      defaultValue={todayISO}
                      required
                      className={inputCls}
                      aria-label="Payment date"
                    />
                    <MoneyInput name="principal" placeholder="principal" className={inputCls} ariaLabel="Principal portion" />
                    <MoneyInput name="interest" placeholder="interest" className={inputCls} ariaLabel="Interest portion" />
                    <MoneyInput name="escrow" placeholder="escrow" className={inputCls} ariaLabel="Escrow portion" />
                    <button type="submit" className={`${btnCls} self-end`}>
                      Log payment
                    </button>
                    <p className="col-span-2 text-xs text-slate-500 sm:col-span-6">
                      The split is optional — but with it, principal counts as equity you kept,
                      and the balance steps down automatically.
                    </p>
                  </form>

                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs font-semibold text-slate-400 hover:text-slate-200">
                      {m.current_balance == null
                        ? "Add the balance, rate, and other details"
                        : "Update loan details"}
                    </summary>
                    <form action={updateMortgage} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-6">
                      <input type="hidden" name="id" value={m.id} />
                      <input type="hidden" name="property_id" value={id} />
                      <MoneyInput name="current_balance" placeholder="balance today" className={inputCls} ariaLabel="Current balance" />
                      <label className="block text-xs text-slate-400">
                        rate %
                        <input type="number" step="0.001" min="0" name="interest_rate" className={`mt-0.5 ${inputCls}`} />
                      </label>
                      <MoneyInput name="monthly_payment" placeholder="payment / mo" className={inputCls} ariaLabel="Monthly payment" />
                      <MoneyInput name="original_amount" placeholder="original loan" className={inputCls} ariaLabel="Original loan amount" />
                      <label className="block text-xs text-slate-400">
                        payoff date
                        <input type="date" min="2000-01-01" max="2100-12-31" name="payoff_date" className={`mt-0.5 ${inputCls}`} />
                      </label>
                      <button type="submit" className={`${btnCls} self-end`}>
                        Save details
                      </button>
                      <p className="col-span-2 text-xs text-slate-500 sm:col-span-6">
                        Fill in only what you know — blank fields keep their current value.
                      </p>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          )}

          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-400 hover:text-slate-200">
              Add a loan
            </summary>
            <form action={addMortgage} className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-6">
              <input type="hidden" name="property_id" value={id} />
              <input name="lender" placeholder="lender" required className={inputCls} aria-label="Lender" />
              <MoneyInput name="monthly_payment" placeholder="payment / mo" required className={inputCls} ariaLabel="Monthly payment" />
              <label className="block text-xs text-slate-400">
                first payment
                <input type="date" min="2000-01-01" max="2100-12-31" name="start_date" className={`mt-0.5 ${inputCls}`} aria-label="First payment date" />
              </label>
              <MoneyInput name="current_balance" placeholder="balance (optional)" className={inputCls} ariaLabel="Current balance, optional" />
              <label className="block text-xs text-slate-400">
                rate % (optional)
                <input type="number" step="0.001" min="0" name="interest_rate" className={`mt-0.5 ${inputCls}`} />
              </label>
              <button type="submit" className={`${btnCls} self-end`}>
                Add loan
              </button>
              <p className="col-span-2 text-xs text-slate-500 sm:col-span-6">
                Lender and monthly payment are enough to start — add the balance and
                rate whenever you get them.
              </p>
            </form>
          </details>

          {mortgagePays.length > 0 && (
            <ul className="mt-4 space-y-1.5 border-t border-slate-800 pt-3">
              {mortgagePays.slice(0, 12).map((p) => (
                <li key={p.id} className="flex items-center justify-between text-sm">
                  <span className="text-slate-300">
                    {`${currencyCents.format(Number(p.amount))} · ${fmtDate(p.paid_date)}${p.principal != null ? ` (${currencyCents.format(Number(p.principal))} principal)` : " (no split logged)"}`}
                  </span>
                  <InstantAction
                    action={deleteMortgagePayment}
                    values={{ id: p.id, property_id: id }}
                    message="Payment deleted — any principal went back on the balance."
                    className={delCls}
                  >
                    delete
                  </InstantAction>
                </li>
              ))}
              {mortgagePays.length > 12 && (
                <li className="text-xs text-slate-500">{`${mortgagePays.length - 12} older payments not shown`}</li>
              )}
            </ul>
          )}
        </Panel>

        {/* Documents */}
        <Panel title="Documents">
          <PropertyDocs userId={user.id} propertyId={id} docs={docs} />
        </Panel>

        {/* Archive */}
        <div className="text-right">
          <InstantAction
            action={setPropertyArchived}
            values={{ id, archived: "true" }}
            message={`${property.name} archived — its history stays; it just leaves your lists.`}
            className="text-xs text-slate-500 transition hover:text-amber-300"
          >
            {`archive ${property.name}`}
          </InstantAction>
        </div>

        <LegalFooter />
      </div>
    </AppShell>
  );
}
