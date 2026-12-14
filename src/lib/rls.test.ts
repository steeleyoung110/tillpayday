/**
 * Row-level-security integration test — proves one user can never read,
 * modify, or forge another user's rows, on every property table in the app.
 *
 * Runs against the real Supabase project using the public anon key (the same
 * credentials the browser gets), signed in as two pre-seeded, pre-confirmed
 * test users. If .env.local is missing the suite skips instead of failing, so
 * unit tests still run anywhere.
 *
 * Test users are seeded once (see repo docs): they exist only for this suite
 * and own no real data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FIXTURES, PASSWORD, USER_A, USER_B, configured, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;

describe.runIf(configured)("row-level security — cross-user isolation", () => {
  let a: SupabaseClient;
  let b: SupabaseClient;
  let anon: SupabaseClient;
  let aUserId: string;
  /** id of the row user A created in each table. */
  const createdIds = new Map<string, string>();

  beforeAll(async () => {
    a = mkClient();
    b = mkClient();
    anon = mkClient();

    const [ra, rb] = await Promise.all([
      a.auth.signInWithPassword({ email: USER_A, password: PASSWORD }),
      b.auth.signInWithPassword({ email: USER_B, password: PASSWORD }),
    ]);
    if (ra.error || rb.error) {
      throw new Error(
        `Could not sign in RLS test users (${ra.error?.message ?? rb.error?.message}). ` +
          "Seed them first — see supabase test-user setup.",
      );
    }
    aUserId = ra.data.user!.id;

    // User A creates one probe row per table, in dependency order.
    for (const f of FIXTURES) {
      const { data, error } = await a
        .from(f.table)
        .insert(f.row(createdIds))
        .select("id")
        .single();
      if (error) throw new Error(`insert into ${f.table} failed: ${error.message}`);
      createdIds.set(f.table, (data as { id: string }).id);
    }
  }, TIMEOUT);

  afterAll(async () => {
    // Deleting the property cascades everything else; the rest are no-ops.
    for (const f of [...FIXTURES].reverse()) {
      const id = createdIds.get(f.table);
      if (id) await a.from(f.table).delete().eq("id", id);
    }
    await Promise.all([a.auth.signOut({ scope: "local" }), b.auth.signOut({ scope: "local" })]);
  }, TIMEOUT);

  for (const f of FIXTURES) {
    describe(f.table, () => {
      it("owner can read their own row", { timeout: TIMEOUT }, async () => {
        const { data, error } = await a.from(f.table).select("id");
        expect(error).toBeNull();
        expect(data!.map((r) => r.id)).toContain(createdIds.get(f.table));
      });

      it("another user cannot see the row", { timeout: TIMEOUT }, async () => {
        const { data, error } = await b.from(f.table).select("id");
        expect(error).toBeNull();
        expect(data!.map((r) => r.id)).not.toContain(createdIds.get(f.table));
      });

      it("another user cannot update the row", { timeout: TIMEOUT }, async () => {
        const field = Object.keys(f.mutate)[0];
        const { data } = await b
          .from(f.table)
          .update(f.mutate)
          .eq("id", createdIds.get(f.table)!)
          .select();
        expect(data ?? []).toHaveLength(0); // RLS: zero rows matched

        const { data: still } = await a
          .from(f.table)
          .select(field)
          .eq("id", createdIds.get(f.table)!)
          .single();
        expect((still as Record<string, unknown>)[field]).toBe(f.original);
      });

      it("another user cannot delete the row", { timeout: TIMEOUT }, async () => {
        await b.from(f.table).delete().eq("id", createdIds.get(f.table)!);
        const { data: still } = await a
          .from(f.table)
          .select("id")
          .eq("id", createdIds.get(f.table)!);
        expect(still).toHaveLength(1);
      });

      it("a user cannot forge a row under someone else's user_id", { timeout: TIMEOUT }, async () => {
        const { error } = await b
          .from(f.table)
          .insert({ ...f.row(createdIds), user_id: aUserId });
        expect(error).not.toBeNull(); // violates the with-check policy
      });

      it("signed-out (anon) clients see nothing", { timeout: TIMEOUT }, async () => {
        const { data } = await anon.from(f.table).select("id");
        expect(data ?? []).toHaveLength(0);
      });
    });
  }
});
