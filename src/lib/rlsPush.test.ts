/**
 * Phone alerts (0053), live as the probe accounts.
 *
 * Always runs (changes nothing anyone else depends on):
 *  - no login can read the alert queue or the secret store;
 *  - the server-only functions refuse a missing or wrong secret;
 *  - you can only add a device for yourself, with sane values.
 *
 * Opt-in (PUSH_LIVE_CLAIM=1 and CRON_SECRET in .env.local): who an alert is
 * queued for. This drains the WHOLE live queue and runs the deadline check
 * for a far-future date, so only run it while no real person has alerts
 * switched on, or their pending alerts are lost.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, env, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;
const TAG = `rls-push-${Date.now().toString(36)}`;
const KEY = "B".repeat(87);
const AUTH = "a".repeat(22);
const endpoint = (who: string) => `https://push.invalid/${TAG}/${who}`;
const SECRET = env.CRON_SECRET ?? "";

type Claimed = { user_id: string; endpoint: string; title: string; body: string; url: string; tag: string };

describe.runIf(configured)("phone alerts — private queue and secret-gated server functions", () => {
  const c = new Map<string, SupabaseClient>();
  const ids = new Map<string, string>();
  const anon = mkClient();

  beforeAll(async () => {
    for (const [k, email] of [["a", USER_A], ["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
      ids.set(k, r.data.user!.id);
    }
  }, 60_000);

  afterAll(async () => {
    for (const k of c.keys()) await c.get(k)!.from("push_subscriptions").delete().like("endpoint", `https://push.invalid/${TAG}/%`);
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 60_000);

  it("nobody can read the queue or the secret store", { timeout: TIMEOUT }, async () => {
    for (const [k, client] of [...c.entries(), ["anon", anon] as const]) {
      for (const t of ["push_outbox", "lodgebook_secrets"]) {
        const { data, error } = await client.from(t).select("*").limit(1);
        expect(error ?? (data as unknown[]).length === 0, `${k} ${t}`).toBeTruthy();
        expect(data ?? [], `${k} ${t}`).toEqual([]);
      }
      const ins = await client.from("push_outbox").insert({ user_id: ids.get("a"), title: "forged" });
      expect(ins.error, `${k} insert`).not.toBeNull();
    }
  });

  it("the server functions refuse a missing or wrong secret; internal ones can't be called", { timeout: TIMEOUT }, async () => {
    for (const client of [anon, c.get("tenant")!, c.get("a")!]) {
      for (const s of ["", "x".repeat(40)]) {
        expect((await client.rpc("push_claim", { p_secret: s })).error).not.toBeNull();
        expect((await client.rpc("push_queue_deadlines", { p_secret: s, p_today: "2027-01-01" })).error).not.toBeNull();
        expect((await client.rpc("push_drop_endpoint", { p_secret: s, p_endpoint: "https://x" })).error).not.toBeNull();
      }
      for (const [fn, args] of [
        ["lodgebook_push_enqueue", { p_user: ids.get("a"), p_title: "x", p_body: "", p_url: "/", p_tag: null }],
        ["lodgebook_secret_ok", { p_name: "push", p_secret: "x" }],
        ["lodgebook_owners", {}],
      ] as const) {
        expect((await client.rpc(fn, args)).error, fn).not.toBeNull();
      }
    }
  });

  it("you add devices only for yourself, and only real push addresses", { timeout: TIMEOUT }, async () => {
    const t = c.get("tenant")!;
    expect((await anon.rpc("push_subscribe", { p_endpoint: endpoint("anon"), p_p256dh: KEY, p_auth: AUTH })).error).not.toBeNull();
    expect((await t.rpc("push_subscribe", { p_endpoint: "http://push.invalid/x", p_p256dh: KEY, p_auth: AUTH })).error).not.toBeNull();
    expect((await t.rpc("push_subscribe", { p_endpoint: endpoint("bad"), p_p256dh: "<script>", p_auth: AUTH })).error).not.toBeNull();
    // Direct insert for someone else bounces.
    const forged = await t.from("push_subscriptions").insert({ user_id: ids.get("a"), endpoint: endpoint("forged"), p256dh: KEY, auth: AUTH });
    expect(forged.error).not.toBeNull();

    expect((await t.rpc("push_subscribe", { p_endpoint: endpoint("tenant"), p_p256dh: KEY, p_auth: AUTH })).error).toBeNull();
    expect((await t.from("push_subscriptions").select("endpoint")).data).toEqual([{ endpoint: endpoint("tenant") }]);
    for (const k of ["a", "board", "committee"]) {
      expect((await c.get(k)!.from("push_subscriptions").select("endpoint").eq("endpoint", endpoint("tenant"))).data, k).toEqual([]);
    }
    // Same phone, new person: the device moves to whoever turned alerts on last.
    expect((await c.get("a")!.rpc("push_subscribe", { p_endpoint: endpoint("tenant"), p_p256dh: KEY, p_auth: AUTH })).error).toBeNull();
    expect((await t.from("push_subscriptions").select("endpoint")).data).toEqual([]);
    expect((await c.get("a")!.from("push_subscriptions").select("endpoint").like("endpoint", `%${TAG}%`)).data).toHaveLength(1);
    // The portal roles can't see A's device — or anyone's but their own.
    for (const k of ["tenant", "board", "committee"]) {
      const { data } = await c.get(k)!.from("push_subscriptions").select("user_id");
      expect((data ?? []).filter((r) => r.user_id !== ids.get(k)), k).toEqual([]);
    }
    // Others can't remove your device.
    await t.from("push_subscriptions").delete().eq("endpoint", endpoint("tenant"));
    expect((await c.get("a")!.from("push_subscriptions").select("endpoint").like("endpoint", `%${TAG}%`)).data).toHaveLength(1);
    // Test alert: only with a device.
    expect((await c.get("committee")!.rpc("push_test_self")).data).toBe(false);
    expect((await anon.rpc("push_test_self")).error).not.toBeNull();
  });

  describe.runIf(env.PUSH_LIVE_CLAIM === "1" && SECRET.length >= 32)("who gets queued (drains the live queue)", () => {
    const claim = async () => {
      const { data, error } = await anon.rpc("push_claim", { p_secret: SECRET, p_limit: 500 });
      expect(error).toBeNull();
      return (data as Claimed[]).filter((r) => r.endpoint.includes(TAG));
    };

    it("routes chat and request alerts to the right people only", { timeout: 60_000 }, async () => {
      for (const k of ["tenant", "board", "committee"]) {
        expect((await c.get(k)!.rpc("push_subscribe", { p_endpoint: endpoint(k), p_p256dh: KEY, p_auth: AUTH })).error).toBeNull();
      }
      await claim(); // start empty

      // Board posts in its group chat: committee (same group) only — not the author, not the tenant.
      const g = await c.get("board")!.from("chat_messages").insert({ org: "rls-probe", body: `${TAG} group`, author_id: ids.get("board") }).select("id").single();
      expect(g.error).toBeNull();
      let got = await claim();
      expect(got.map((r) => r.endpoint)).toEqual([endpoint("committee")]);
      expect(got[0]).toMatchObject({ body: `${TAG} group`, url: "/portal/chat?c=org:rls-probe", tag: "chat:org:rls-probe" });

      // Tenant's DM to the owner: none of the other probe accounts.
      const d = await c.get("tenant")!.from("chat_messages").insert({ dm_member: ids.get("tenant"), body: `${TAG} dm`, author_id: ids.get("tenant") }).select("id").single();
      expect(d.error).toBeNull();
      expect(await claim()).toEqual([]);

      // Tenant's new request: nobody but the owner (who has no device here).
      const tk = await c.get("tenant")!.from("tickets").insert({ title: `${TAG} leak`, category: "repair", created_by: ids.get("tenant") }).select("id").single();
      expect(tk.error).toBeNull();
      got = await claim();
      expect(got).toEqual([]);

      // Test alert reaches only yourself, once.
      expect((await c.get("committee")!.rpc("push_test_self")).data).toBe(true);
      expect((await c.get("committee")!.rpc("push_test_self")).data).toBe(true);
      got = await claim();
      expect(got.map((r) => [r.endpoint, r.tag])).toEqual([[endpoint("committee"), "test"]]);

      // Clean up what the probes created.
      await c.get("board")!.from("chat_messages").delete().eq("id", g.data!.id);
      await c.get("tenant")!.from("chat_messages").delete().eq("id", d.data!.id);
      await c.get("tenant")!.rpc("rls_probe_delete_my_tickets");
    });

    it("the daily run queues a due deadline once per day", { timeout: 60_000 }, async () => {
      const a = c.get("a")!;
      expect((await a.rpc("push_subscribe", { p_endpoint: endpoint("a"), p_p256dh: KEY, p_auth: AUTH })).error).toBeNull();
      const d = await a.from("deadlines").insert({ title: `${TAG} permit`, category: "permit", due_date: "2031-03-08", remind_days: [7] }).select("id").single();
      expect(d.error).toBeNull();
      await claim();
      const today = "2031-03-01";
      expect((await anon.rpc("push_queue_deadlines", { p_secret: SECRET, p_today: today })).error).toBeNull();
      const got = await claim();
      expect(got.filter((r) => r.title.includes(TAG)).map((r) => [r.title, r.url])).toEqual([[`📅 Due in 7 days: ${TAG} permit`, "/deadlines"]]);
      expect((await anon.rpc("push_queue_deadlines", { p_secret: SECRET, p_today: today })).error).toBeNull();
      expect((await claim()).filter((r) => r.title.includes(TAG))).toEqual([]);
      await a.from("deadlines").delete().eq("id", d.data!.id);
    });
  });
});
