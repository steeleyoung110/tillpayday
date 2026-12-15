import { todayIn } from "@/lib/ops/board";
import { getPortfolioData } from "@/lib/property/data";
import type { PropertyRow, UnitRow } from "@/lib/property/rows";
import { buildUnitHistory, type HistoryFile, type HistoryFilter, type HistoryTicket, type UnitHistory } from "@/lib/property/unitHistory";
import { createClient } from "@/lib/supabase/server";

/**
 * Everything for one unit's history. Owner-only: every read is the signed-in
 * person's own rows under RLS, so anyone else gets null (a 404).
 */
export async function loadUnitHistory(
  propertyId: string,
  unitId: string,
  filter: HistoryFilter,
): Promise<{ property: PropertyRow; unit: UnitRow; history: UnitHistory; todayISO: string } | null> {
  const supabase = await createClient();
  const data = await getPortfolioData();
  const property = data.properties.find((p) => p.id === propertyId);
  const unit = data.units.find((u) => u.id === unitId && u.property_id === propertyId);
  if (!property || !unit) return null;

  const leaseIds = data.leases.filter((l) => l.unit_id === unit.id).map((l) => l.id);
  const [{ data: tickets }, { data: files }] = await Promise.all([
    supabase
      .from("tickets")
      .select("id, title, category, urgency, status, author_name, created_at, resolved_at")
      .eq("unit_id", unit.id)
      .order("created_at", { ascending: false }),
    leaseIds.length
      ? supabase.from("property_files").select("id, lease_id, kind, file_name, created_at").in("lease_id", leaseIds)
      : Promise.resolve({ data: [] as HistoryFile[] }),
  ]);

  const todayISO = todayIn();
  const history = buildUnitHistory(
    {
      unit,
      leases: data.leases,
      tenants: data.tenants,
      rents: data.rentPayments,
      expenses: data.expenses,
      bookings: data.bookings,
      tickets: (tickets ?? []) as HistoryTicket[],
      files: (files ?? []) as HistoryFile[],
    },
    todayISO,
    filter,
  );
  return { property, unit, history, todayISO };
}
