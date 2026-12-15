import { NextResponse } from "next/server";
import { todayIn } from "@/lib/ops/board";
import { cronAuthorized, runDailyAlerts } from "@/lib/pushServer";

/**
 * The daily alert run (Vercel Cron, see vercel.json). Vercel sends
 * "Authorization: Bearer $CRON_SECRET"; anything else is refused. It queues
 * today's deadline warnings and sends everything waiting.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "not allowed" }, { status: 401 });
  }
  try {
    const result = await runDailyAlerts(todayIn());
    return NextResponse.json(result);
  } catch (e) {
    console.error("daily alerts:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
