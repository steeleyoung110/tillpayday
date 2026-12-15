/**
 * Server side of phone alerts: drain the database's alert queue and send each
 * alert with the app's VAPID key. Server-only — it reads secrets.
 *
 * Needs three settings (Vercel → Environment Variables):
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET.
 * Until all three are set, nothing is drained: queued alerts simply wait.
 */
import { createClient as createPlainClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import webpush from "web-push";
import { deliver, type DeliveryReport, type PushRow } from "./push";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./supabase/config";

type Settings = { publicKey: string; privateKey: string; secret: string; subject: string };

function settings(): Settings | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (!publicKey || !privateKey || secret.length < 32 || !SUPABASE_URL) return null;
  const site = process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://tillpayday.vercel.app";
  return { publicKey, privateKey, secret, subject: site.startsWith("https://") ? site : "https://tillpayday.vercel.app" };
}

export function pushConfigured(): boolean {
  return settings() !== null;
}

/**
 * The queue is drained with the server secret, not a user's login: the
 * database only hands alerts out to whoever proves they are this server.
 */
function db() {
  return createPlainClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Send everything waiting in the queue. Safe to call often; a no-op when empty. */
export async function flushPush(): Promise<DeliveryReport & { skipped?: true }> {
  const s = settings();
  if (!s) return { sent: 0, failed: 0, dropped: 0, skipped: true };
  const supabase = db();
  const total: DeliveryReport = { sent: 0, failed: 0, dropped: 0 };
  for (let round = 0; round < 5; round++) {
    const { data, error } = await supabase.rpc("push_claim", { p_secret: s.secret, p_limit: 200 });
    if (error) throw new Error(`push_claim: ${error.message}`);
    const rows = (data ?? []) as PushRow[];
    if (!rows.length) break;
    const r = await deliver(
      rows,
      async (row, payload) => {
        await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, {
          vapidDetails: { subject: s.subject, publicKey: s.publicKey, privateKey: s.privateKey },
          TTL: 60 * 60 * 24,
          urgency: row.title.startsWith("🚨") ? "high" : "normal",
        });
      },
      async (endpoint) => {
        await supabase.rpc("push_drop_endpoint", { p_secret: s.secret, p_endpoint: endpoint });
      },
    );
    total.sent += r.sent;
    total.failed += r.failed;
    total.dropped += r.dropped;
    if (rows.length < 200) break;
  }
  return total;
}

/** Queue the daily deadline warnings for `today`, then send them. */
export async function runDailyAlerts(today: string): Promise<{ queued: number } & DeliveryReport> {
  const s = settings();
  if (!s) throw new Error("Phone alerts aren't set up (missing keys).");
  const { data, error } = await db().rpc("push_queue_deadlines", { p_secret: s.secret, p_today: today });
  if (error) throw new Error(`push_queue_deadlines: ${error.message}`);
  const sent = await flushPush();
  return { queued: Number(data ?? 0), sent: sent.sent, failed: sent.failed, dropped: sent.dropped };
}

/** After this response goes out, send whatever the action just queued. */
export function sendQueuedAlertsSoon(): void {
  if (!pushConfigured()) return;
  after(async () => {
    try {
      await flushPush();
    } catch (e) {
      console.error("phone alerts:", e instanceof Error ? e.message : e);
    }
  });
}

/** Constant-time check of the daily run's "Authorization: Bearer <secret>". */
export function cronAuthorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < 32 || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
