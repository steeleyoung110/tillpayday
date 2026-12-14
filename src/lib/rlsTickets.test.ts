/**
 * Phase 13C — tickets are shared by role, never beyond it. Live, as the
 * seeded probe accounts (supabase/seed/rls_role_users.sql):
 *
 *   tenant      sees only tickets they opened (and those tickets' comments)
 *   board +     see their association's shared list (rls-probe), never a
 *   committee   tenant's ticket
 *   no role     (legacy personal accounts A and B) and anon: nothing at all
 *
 * and nobody but the owner changes status, edits, deletes, or writes the
 * "Marked …" status lines. Scope fields sent by the client are ignored
 * (stamped by triggers). The owner side is covered by the migration's
 * dry-run checks, since the owner has no test password.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_B, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;
const TAG = `rls-ticket-${Date.now().toString(36)}`;

describe.runIf(configured)("tickets — role-scoped sharing", () => {
  const c = new Map<string, SupabaseClient>();
  const ids = new Map<string, string>();
  let anon: SupabaseClient;
  let tenantTicket = "";
  let boardTicket = "";

  beforeAll(async () => {
    anon = mkClient();
    for (const [k, email] of [["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE], ["a", USER_A], ["b", USER_B]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
      ids.set(k, r.data.user!.id);
    }

    // The tenant tries to forge scope: claim an org, a status, the owner role.
    const t = await c
      .get("tenant")!
      .from("tickets")
      .insert({ title: `${TAG} tenant leak`, body: "drip", org: "rls-probe", status: "resolved", author_role: "owner", urgency: "urgent", created_by: ids.get("tenant") })
      .select("id")
      .single();
    if (t.error) throw new Error(`tenant insert: ${t.error.message}`);
    tenantTicket = t.data.id;
    const cm = await c.get("tenant")!.from("ticket_comments").insert({ ticket_id: tenantTicket, body: `${TAG} tenant note`, author_id: ids.get("tenant") });
    if (cm.error) throw new Error(`tenant comment: ${cm.error.message}`);

    const b = await c.get("board")!.from("tickets").insert({ title: `${TAG} board budget`, category: "question", created_by: ids.get("board") }).select("id").single();
    if (b.error) throw new Error(`board insert: ${b.error.message}`);
    boardTicket = b.data.id;
  }, 60_000);

  afterAll(async () => {
    await c.get("tenant")?.rpc("rls_probe_delete_my_tickets");
    await c.get("board")?.rpc("rls_probe_delete_my_tickets");
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 60_000);

  const titles = async (k: string) => {
    const { data } = await c.get(k)!.from("tickets").select("title").like("title", `${TAG}%`).order("title");
    return (data ?? []).map((r) => r.title);
  };

  it("stamps scope from the role row, ignoring forged fields", { timeout: TIMEOUT }, async () => {
    const { data } = await c.get("tenant")!.from("tickets").select("author_role, org, status, created_by").eq("id", tenantTicket).single();
    expect(data).toEqual({ author_role: "tenant", org: null, status: "open", created_by: ids.get("tenant") });
    const { data: bd } = await c.get("board")!.from("tickets").select("author_role, org").eq("id", boardTicket).single();
    expect(bd).toEqual({ author_role: "board", org: "rls-probe" });
  });

  it("tenant sees only their own ticket and its comments", { timeout: TIMEOUT }, async () => {
    expect(await titles("tenant")).toEqual([`${TAG} tenant leak`]);
    const { data } = await c.get("tenant")!.from("ticket_comments").select("ticket_id");
    expect((data ?? []).every((r) => r.ticket_id === tenantTicket)).toBe(true);
  });

  it("board and committee share their association's list, without the tenant's ticket", { timeout: TIMEOUT }, async () => {
    expect(await titles("board")).toEqual([`${TAG} board budget`]);
    expect(await titles("committee")).toEqual([`${TAG} board budget`]);
    const { data } = await c.get("committee")!.from("ticket_comments").select("id").eq("ticket_id", tenantTicket);
    expect(data ?? []).toHaveLength(0);
  });

  it("committee can reply on the shared item; the tenant cannot reach it", { timeout: TIMEOUT }, async () => {
    const ok = await c.get("committee")!.from("ticket_comments").insert({ ticket_id: boardTicket, body: `${TAG} committee`, author_id: ids.get("committee") });
    expect(ok.error).toBeNull();
    const no = await c.get("tenant")!.from("ticket_comments").insert({ ticket_id: boardTicket, body: "sneak", author_id: ids.get("tenant") });
    expect(no.error).not.toBeNull();
    const no2 = await c.get("board")!.from("ticket_comments").insert({ ticket_id: tenantTicket, body: "sneak", author_id: ids.get("board") });
    expect(no2.error).not.toBeNull();
  });

  for (const k of ["a", "b"]) {
    it(`legacy account ${k.toUpperCase()} (no role) sees nothing and cannot open a ticket`, { timeout: TIMEOUT }, async () => {
      const { data: t } = await c.get(k)!.from("tickets").select("id");
      expect(t ?? []).toHaveLength(0);
      const { data: cm } = await c.get(k)!.from("ticket_comments").select("id");
      expect(cm ?? []).toHaveLength(0);
      const ins = await c.get(k)!.from("tickets").insert({ title: `${TAG} sneaky`, created_by: ids.get(k) });
      expect(ins.error).not.toBeNull();
    });
  }

  it("anon reads nothing", { timeout: TIMEOUT }, async () => {
    const t = await anon.from("tickets").select("id");
    expect(t.data ?? []).toHaveLength(0);
    const cm = await anon.from("ticket_comments").select("id");
    expect(cm.data ?? []).toHaveLength(0);
  });

  it("portal roles cannot change status, edit, delete, or write status lines", { timeout: TIMEOUT }, async () => {
    for (const k of ["tenant", "board"]) {
      const id = k === "tenant" ? tenantTicket : boardTicket;
      const up = await c.get(k)!.from("tickets").update({ status: "closed" }).eq("id", id).select("id");
      expect(up.data ?? [], `${k} update`).toHaveLength(0);
      const del = await c.get(k)!.from("tickets").delete().eq("id", id).select("id");
      expect(del.data ?? [], `${k} delete`).toHaveLength(0);
      const st = await c.get(k)!.from("ticket_comments").insert({ ticket_id: id, kind: "status", body: "Marked resolved", author_id: ids.get(k) });
      expect(st.error, `${k} status line`).not.toBeNull();
    }
    const { data } = await c.get("tenant")!.from("tickets").select("status").eq("id", tenantTicket).single();
    expect(data?.status).toBe("open");
  });

  it("the probe cleanup helper deletes nothing for real accounts' tickets", { timeout: TIMEOUT }, async () => {
    // Legacy user A has no tickets; the helper must not reach other people's.
    const { data } = await c.get("a")!.rpc("rls_probe_delete_my_tickets");
    expect(data).toBe(0);
    expect(await titles("board")).toEqual([`${TAG} board budget`]);
  });
});
