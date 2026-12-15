/**
 * Deadlines (0052) are personal: live, as the probe accounts, only the
 * owner of a row can see, change or delete it, and nobody can tie a
 * deadline to someone else's property. (Portal roles reading zero rows is
 * also covered by rlsRoles via PERSONAL_TABLES.)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_B, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;
const TAG = `rls-deadline-${Date.now().toString(36)}`;

describe.runIf(configured)("deadlines — own rows only", () => {
  const c = new Map<string, SupabaseClient>();
  let propA = "";
  let rowA = "";

  beforeAll(async () => {
    for (const [k, email] of [["a", USER_A], ["b", USER_B], ["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
    }
    const a = c.get("a")!;
    const p = await a.from("properties").insert({ name: `${TAG} property`, property_type: "single_family" }).select("id").single();
    if (p.error) throw new Error(p.error.message);
    propA = p.data.id;
    const d = await a.from("deadlines").insert({ title: `${TAG} insurance`, category: "insurance", due_date: "2027-02-01", repeat: "yearly", property_id: propA }).select("id").single();
    if (d.error) throw new Error(d.error.message);
    rowA = d.data.id;
  }, 60_000);

  afterAll(async () => {
    const a = c.get("a");
    await a?.from("deadlines").delete().like("title", `${TAG}%`);
    await c.get("b")?.from("deadlines").delete().like("title", `${TAG}%`);
    if (propA) await a?.from("properties").delete().eq("id", propA);
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 60_000);

  it("only the owner reads it", { timeout: TIMEOUT }, async () => {
    expect((await c.get("a")!.from("deadlines").select("id").eq("id", rowA)).data).toHaveLength(1);
    for (const k of ["b", "tenant", "board", "committee"]) {
      const { data } = await c.get(k)!.from("deadlines").select("id").eq("id", rowA);
      expect(data, k).toEqual([]);
    }
    expect((await mkClient().from("deadlines").select("id")).error).not.toBeNull();
  });

  it("nobody else can change or delete it", { timeout: TIMEOUT }, async () => {
    for (const k of ["b", "tenant", "board"]) {
      const u = await c.get(k)!.from("deadlines").update({ title: "hacked" }).eq("id", rowA).select("id");
      expect(u.data ?? [], k).toEqual([]);
      const d = await c.get(k)!.from("deadlines").delete().eq("id", rowA).select("id");
      expect(d.data ?? [], k).toEqual([]);
    }
    const { data } = await c.get("a")!.from("deadlines").select("title").eq("id", rowA).single();
    expect(data?.title).toBe(`${TAG} insurance`);
  });

  it("nobody can tie a deadline to someone else's property or hand one over", { timeout: TIMEOUT }, async () => {
    const b = c.get("b")!;
    const ins = await b.from("deadlines").insert({ title: `${TAG} sneaky`, due_date: "2027-01-01", property_id: propA });
    expect(ins.error?.message).toMatch(/row-level security/);
    const own = await b.from("deadlines").insert({ title: `${TAG} b own`, due_date: "2027-01-01" }).select("id").single();
    expect(own.error).toBeNull();
    const move = await b.from("deadlines").update({ property_id: propA }).eq("id", own.data!.id);
    expect(move.error?.message).toMatch(/row-level security/);
    const forged = await b.from("deadlines").insert({ title: `${TAG} forged`, due_date: "2027-01-01", user_id: (await c.get("a")!.auth.getUser()).data.user!.id });
    expect(forged.error?.message).toMatch(/row-level security/);
  });
});
