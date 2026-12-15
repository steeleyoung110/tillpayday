/**
 * GET /properties/:id/units/:unitId/csv — the unit's full history as CSV
 * (every payment, stay, expense, repair and document). Owner only via RLS.
 */
import { historyCsv } from "@/lib/property/unitHistory";
import { loadUnitHistory } from "@/lib/property/unitHistoryData";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; unitId: string }> }) {
  if (!isSupabaseConfigured()) return new Response("Not set up yet.", { status: 503 });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Sign in to download this history.", { status: 401 });

  const { id, unitId } = await params;
  // Every individual payment and stay, plus tenancies, repairs and documents.
  const [money, rest] = await Promise.all([loadUnitHistory(id, unitId, "money"), loadUnitHistory(id, unitId, "all")]);
  if (!money || !rest) return new Response("Unit not found.", { status: 404 });
  const events = [...money.history.events, ...rest.history.events.filter((e) => !["rent_year", "stay_month", "expense"].includes(e.kind))].sort((a, b) =>
    a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1,
  );

  const label = `${money.property.name} ${money.unit.label}`.replace(/[^A-Za-z0-9 ._-]/g, "").trim() || "Unit";
  return new Response(historyCsv(money.unit.label, events), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${label} history ${money.todayISO}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
