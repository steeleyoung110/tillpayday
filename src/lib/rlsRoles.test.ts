/**
 * Phase 13B — the isolation rule, proven live.
 *
 * Board, committee, and tenant accounts must have ZERO read access to the
 * owner's personal data: every pre-13B table, every storage object. This
 * signs in as one seeded account per role (supabase/seed/rls_role_users.sql)
 * and asserts each one reads nothing — from tables that really do hold rows
 * (the owner's real data, plus probe rows user A creates here).
 *
 * It also attacks the new role tables (no reading others' roles, no
 * self-promotion, no peeking at invites or access requests), the sign-up
 * gate (no account without a valid invite), and the table inventory (a new
 * table or view the suite doesn't know about fails the build until it's
 * classified and covered here).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FIXTURES,
  PASSWORD,
  USER_A,
  USER_B,
  USER_BOARD,
  USER_COMMITTEE,
  USER_TENANT,
  configured,
  mkClient,
} from "./rlsFixtures";

const TIMEOUT = 30_000;

/**
 * rls.test.ts runs in parallel as the same user A; stock_accounts is unique
 * per (user, key), so this suite's probe account gets its own key.
 */
const ROLE_FIXTURES = FIXTURES.map((f) =>
  f.table === "stock_accounts"
    ? { ...f, row: (ids: Map<string, string>) => ({ ...f.row(ids), key: "rls-role-probe" }) }
    : f,
);

/**
 * Every table that existed before roles: all of it is personal data that no
 * portal role may read. (The 17 property-era tables user A probes below,
 * plus the stock caches and the retired budget-era tables, which still hold
 * the owner's rows.)
 */
export const PERSONAL_TABLES = [
  // property era
  "properties", "units", "tenants", "leases", "rent_payments", "property_expenses",
  "mortgages", "mortgage_payments", "bookings", "ops_sections", "ops_lines", "ops_tasks",
  "rent_schedules", "property_files", "deadlines",
  // stocks
  "stock_accounts", "stock_lots", "stock_dividends", "stock_account_values",
  "stock_dividend_info", "stock_positions", "stock_prices", "stock_settings",
  // budget era (retired UI, data still present)
  "assets", "buckets", "calendar_tokens", "celebrated_paydays", "expense_amount_history",
  "expenses", "goals", "income_entries", "income_sources", "liabilities",
  "net_worth_items", "net_worth_snapshots", "transfers", "whatif_items", "review_checkins",
  // account plumbing
  "admins", "announcements", "announcement_dismissals", "api_usage", "login_events",
  "shared_access", "suggestions",
] as const;

/** Tables added for multi-user Lodgebook, each with its own role-scoped RLS. */
export const ROLE_TABLES = ["user_roles", "invites", "access_requests"] as const;

/** Shared by role (13C): covered by rlsTickets.test.ts. */
export const TICKET_TABLES = ["tickets", "ticket_comments"] as const;

/** Shared by role (13D): covered by rlsChat.test.ts. */
export const CHAT_TABLES = ["chat_messages", "chat_reads", "chat_polls", "chat_poll_votes", "chat_poll_ballots", "chat_poll_tally"] as const;

/** Server-only (0053): no policies and no grants at all. Covered by rlsPush.test.ts. */
export const PRIVATE_TABLES = ["lodgebook_secrets", "push_outbox"] as const;

/**
 * Every role keeps its own phones here (0053), so a portal account may read
 * its OWN rows. rlsPush.test.ts proves nobody reads anyone else's.
 */
export const OWN_DEVICE_TABLES = ["push_subscriptions"] as const;

const ROLE_USERS = [
  { label: "tenant", email: USER_TENANT, role: "tenant", org: null },
  { label: "board", email: USER_BOARD, role: "board", org: "rls-probe" },
  { label: "committee", email: USER_COMMITTEE, role: "committee", org: "rls-probe" },
] as const;

describe.runIf(configured)("roles — portal accounts read none of the owner's data", () => {
  let a: SupabaseClient;
  let b: SupabaseClient;
  let anon: SupabaseClient;
  let aUserId: string;
  let bUserId: string;
  const clients = new Map<string, SupabaseClient>();
  const userIds = new Map<string, string>();
  const createdIds = new Map<string, string>();
  const probePath = () => `${aUserId}/rls-role-probe.txt`;

  beforeAll(async () => {
    a = mkClient();
    b = mkClient();
    anon = mkClient();
    const ra = await a.auth.signInWithPassword({ email: USER_A, password: PASSWORD });
    const rb = await b.auth.signInWithPassword({ email: USER_B, password: PASSWORD });
    if (ra.error || rb.error) throw new Error(`A/B sign-in failed: ${ra.error?.message ?? rb.error?.message}`);
    aUserId = ra.data.user!.id;
    bUserId = rb.data.user!.id;

    for (const u of ROLE_USERS) {
      const c = mkClient();
      const r = await c.auth.signInWithPassword({ email: u.email, password: PASSWORD });
      if (r.error) {
        throw new Error(
          `Could not sign in ${u.email} (${r.error.message}). Seed it: supabase/seed/rls_role_users.sql`,
        );
      }
      clients.set(u.label, c);
      userIds.set(u.label, r.data.user!.id);
    }

    // User A plants one probe row per property-era table and one document,
    // so "empty" below can't pass just because a table happens to be empty.
    for (const f of ROLE_FIXTURES) {
      const { data, error } = await a.from(f.table).insert(f.row(createdIds)).select("id").single();
      if (error) throw new Error(`insert into ${f.table} failed: ${error.message}`);
      createdIds.set(f.table, (data as { id: string }).id);
    }
    const up = await a.storage
      .from("property-docs")
      .upload(probePath(), new Blob(["rls probe"], { type: "text/plain" }), { upsert: true });
    if (up.error) throw new Error(`storage probe upload failed: ${up.error.message}`);
  }, 60_000);

  // Sign-outs are scope "local": a global sign-out would end the parallel
  // suite's sessions for the same test users mid-run.
  afterAll(async () => {
    await a.storage.from("property-docs").remove([probePath()]);
    for (const f of [...ROLE_FIXTURES].reverse()) {
      const id = createdIds.get(f.table);
      if (id) await a.from(f.table).delete().eq("id", id);
    }
    await Promise.all([a.auth.signOut({ scope: "local" }), b.auth.signOut({ scope: "local" }), ...[...clients.values()].map((c) => c.auth.signOut({ scope: "local" }))]);
  }, 60_000);

  it("the probe rows really exist (owner side sees them)", { timeout: TIMEOUT }, async () => {
    for (const f of ROLE_FIXTURES) {
      const { data } = await a.from(f.table).select("id").eq("id", createdIds.get(f.table)!);
      expect(data, f.table).toHaveLength(1);
    }
  });

  for (const u of ROLE_USERS) {
    describe(`${u.label} account`, () => {
      it(`reads ZERO rows from all ${PERSONAL_TABLES.length} personal tables`, { timeout: 60_000 }, async () => {
        const c = clients.get(u.label)!;
        const leaks: string[] = [];
        for (const t of PERSONAL_TABLES) {
          const { data, count } = await c.from(t).select("*", { count: "exact" });
          const n = Math.max(data?.length ?? 0, count ?? 0);
          if (n > 0) leaks.push(`${t}: ${n} row(s)`);
        }
        expect(leaks).toEqual([]);
      });

      it("cannot update or delete the owner's probe rows", { timeout: 60_000 }, async () => {
        const c = clients.get(u.label)!;
        for (const f of ROLE_FIXTURES) {
          const id = createdIds.get(f.table)!;
          const { data: upd } = await c.from(f.table).update(f.mutate).eq("id", id).select();
          expect(upd ?? [], `update ${f.table}`).toHaveLength(0);
          await c.from(f.table).delete().eq("id", id);
        }
        for (const f of ROLE_FIXTURES) {
          const field = Object.keys(f.mutate)[0];
          const { data } = await a.from(f.table).select(field).eq("id", createdIds.get(f.table)!);
          expect(data, `${f.table} still there`).toHaveLength(1);
          expect((data![0] as unknown as Record<string, unknown>)[field], `${f.table} unchanged`).toBe(f.original);
        }
      });

      it("cannot list or download the owner's documents", { timeout: TIMEOUT }, async () => {
        const c = clients.get(u.label)!;
        const list = await c.storage.from("property-docs").list(aUserId);
        expect(list.data ?? []).toHaveLength(0);
        const dl = await c.storage.from("property-docs").download(probePath());
        expect(dl.data).toBeNull();
      });

      it("sees exactly its own role row, with the invited role and scope", { timeout: TIMEOUT }, async () => {
        const c = clients.get(u.label)!;
        const { data, error } = await c.from("user_roles").select("user_id, role, org");
        expect(error).toBeNull();
        expect(data).toEqual([{ user_id: userIds.get(u.label), role: u.role, org: u.org }]);
      });

      it("cannot promote itself to owner, or hand itself another role", { timeout: TIMEOUT }, async () => {
        const c = clients.get(u.label)!;
        const me = userIds.get(u.label)!;
        const { data: up } = await c.from("user_roles").update({ role: "owner", org: null }).eq("user_id", me).select();
        expect(up ?? []).toHaveLength(0);
        const { error: ins } = await c.from("user_roles").insert({ user_id: me, role: "board", org: "elsewhere" });
        expect(ins).not.toBeNull();
        await c.from("user_roles").delete().eq("user_id", me);
        const { data: still } = await c.from("user_roles").select("role");
        expect(still).toEqual([{ role: u.role }]);
      });

      it("cannot read or create invites, or read access requests", { timeout: TIMEOUT }, async () => {
        const c = clients.get(u.label)!;
        const inv = await c.from("invites").select("*");
        expect(inv.data ?? []).toHaveLength(0);
        const req = await c.from("access_requests").select("*");
        expect(req.data ?? []).toHaveLength(0);
        const { error } = await c.from("invites").insert({
          email: "x@example.com",
          role: "board",
          org: "eastern-inn",
          token_hash: "0".repeat(64),
        });
        expect(error).not.toBeNull();
      });
    });
  }

  describe("legacy personal account (no role)", () => {
    it("has no role and cannot grant itself one", { timeout: TIMEOUT }, async () => {
      const me = bUserId;
      expect((await b.from("user_roles").select("*")).data ?? []).toHaveLength(0);
      const { error } = await b.from("user_roles").insert({ user_id: me, role: "board", org: "eastern-inn" });
      expect(error).not.toBeNull();
      expect((await b.from("invites").select("*")).data ?? []).toHaveLength(0);
      expect((await b.from("access_requests").select("*")).data ?? []).toHaveLength(0);
    });
  });

  describe("signed out", () => {
    it("reads nothing from the role tables", { timeout: TIMEOUT }, async () => {
      for (const t of ROLE_TABLES) {
        const { data } = await anon.from(t).select("*");
        expect(data ?? [], t).toHaveLength(0);
      }
    });

    it("a made-up invite code checks out as nothing", { timeout: TIMEOUT }, async () => {
      const { data, error } = await anon.rpc("check_invite", { p_code: "not-a-real-code" });
      expect(error).toBeNull();
      expect(data).toEqual([]);
    });

    it("cannot list the table inventory", { timeout: TIMEOUT }, async () => {
      const { error } = await anon.rpc("rls_table_inventory");
      expect(error).not.toBeNull();
    });

    it("request_access rejects a bad email", { timeout: TIMEOUT }, async () => {
      const { error } = await anon.rpc("request_access", { p_email: "nope", p_name: null, p_note: null });
      expect(error).not.toBeNull();
    });
  });

  describe("sign-up gate", () => {
    const probeEmail = () => `rls-gate-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@tillpayday.local`;

    it("refuses a sign-up with no invite", { timeout: TIMEOUT }, async () => {
      const { data, error } = await mkClient().auth.signUp({ email: probeEmail(), password: PASSWORD });
      expect(error).not.toBeNull();
      expect(data.user).toBeNull();
    });

    it("refuses a sign-up with a made-up invite code", { timeout: TIMEOUT }, async () => {
      const { data, error } = await mkClient().auth.signUp({
        email: probeEmail(),
        password: PASSWORD,
        options: { data: { invite_code: "made-up-code" } },
      });
      expect(error).not.toBeNull();
      expect(data.user).toBeNull();
    });

    it("refuses a used invite code (the seed accounts' codes are spent)", { timeout: TIMEOUT }, async () => {
      const { error } = await mkClient().auth.signUp({
        email: probeEmail(),
        password: PASSWORD,
        options: { data: { invite_code: "rls-seed-tenant-code-0001" } },
      });
      expect(error).not.toBeNull();
    });
  });

  describe("table inventory", () => {
    it("every table and view is classified, has RLS on, and there are no views", { timeout: TIMEOUT }, async () => {
      const { data, error } = await clients.get("tenant")!.rpc("rls_table_inventory");
      expect(error).toBeNull();
      const rows = data as { table_name: string; kind: string; rls_enabled: boolean }[];
      const known = new Set<string>([...PERSONAL_TABLES, ...ROLE_TABLES, ...TICKET_TABLES, ...CHAT_TABLES, ...PRIVATE_TABLES, ...OWN_DEVICE_TABLES]);
      const unclassified = rows.filter((r) => !known.has(r.table_name)).map((r) => r.table_name);
      expect(unclassified, "add new tables to PERSONAL_TABLES, ROLE_TABLES, TICKET_TABLES, CHAT_TABLES, PRIVATE_TABLES or OWN_DEVICE_TABLES (and test them)").toEqual([]);
      expect(rows.filter((r) => r.kind !== "table").map((r) => r.table_name)).toEqual([]);
      expect(rows.filter((r) => !r.rls_enabled).map((r) => r.table_name)).toEqual([]);
    });
  });
});
