"use server";

/**
 * Turning phone alerts on and off for this device, and a test alert.
 * Each person can only add or remove their own devices (push_subscribe and
 * the push_subscriptions row policies enforce that in the database).
 */
import { flushPush, pushConfigured } from "@/lib/pushServer";
import { createClient } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

export async function subscribeDevice(sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }): Promise<Result> {
  const endpoint = typeof sub?.endpoint === "string" ? sub.endpoint : "";
  const p256dh = typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth : "";
  const supabase = await createClient();
  const { error } = await supabase.rpc("push_subscribe", { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth });
  if (error) return { ok: false, error: error.message.includes("Sign in") ? "You're signed out. Sign in again." : "This device can't receive alerts." };
  return { ok: true };
}

export async function unsubscribeDevice(endpoint: string): Promise<Result> {
  const supabase = await createClient();
  const { error } = await supabase.from("push_subscriptions").delete().eq("endpoint", String(endpoint ?? ""));
  return error ? { ok: false, error: "That didn't save. Try again." } : { ok: true };
}

export async function sendTestAlert(): Promise<Result> {
  if (!pushConfigured()) return { ok: false, error: "Alerts aren't switched on for the app yet." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("push_test_self");
  if (error) return { ok: false, error: "That didn't send. Try again." };
  if (data !== true) return { ok: false, error: "Turn alerts on for this device first." };
  try {
    await flushPush();
  } catch {
    return { ok: false, error: "That didn't send. Try again." };
  }
  return { ok: true };
}

/** Whether the server can send alerts at all (all three keys set). */
export async function alertsReady(): Promise<boolean> {
  return pushConfigured();
}
