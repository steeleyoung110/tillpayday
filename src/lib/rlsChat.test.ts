/**
 * Phase 13D — chat is shared by role, never beyond it. Live, as the seeded
 * probe accounts:
 *
 *   board + committee  share their association's group (org rls-probe)
 *   tenant             only their own private thread with the owner
 *   each member        only their own DM thread; nobody posts as someone else
 *   no role (A, B)     nothing at all; anon nothing at all
 *
 * Author fields are stamped by the trigger, read markers are private, and
 * nobody edits a message. The owner side is covered by the migration's
 * dry-run checks (the owner has no test password).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_B, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;
const TAG = `rls-chat-${Date.now().toString(36)}`;

describe.runIf(configured)("chat — role-scoped conversations", () => {
  const c = new Map<string, SupabaseClient>();
  const ids = new Map<string, string>();
  let anon: SupabaseClient;

  beforeAll(async () => {
    anon = mkClient();
    for (const [k, email] of [["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE], ["a", USER_A], ["b", USER_B]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
      ids.set(k, r.data.user!.id);
    }
    const g = await c.get("board")!.from("chat_messages").insert({ org: "rls-probe", body: `${TAG} group hello`, author_id: ids.get("board"), author_role: "owner", author_name: "Forged" });
    if (g.error) throw new Error(`board group post: ${g.error.message}`);
    const d = await c.get("tenant")!.from("chat_messages").insert({ dm_member: ids.get("tenant"), body: `${TAG} tenant dm`, author_id: ids.get("tenant") });
    if (d.error) throw new Error(`tenant dm: ${d.error.message}`);
    const bd = await c.get("board")!.from("chat_messages").insert({ dm_member: ids.get("board"), body: `${TAG} board dm`, author_id: ids.get("board") });
    if (bd.error) throw new Error(`board dm: ${bd.error.message}`);
  }, 60_000);

  afterAll(async () => {
    for (const k of ["tenant", "board", "committee"]) await c.get(k)?.rpc("rls_probe_delete_my_chat");
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 60_000);

  const bodies = async (k: string) => {
    const { data } = await c.get(k)!.from("chat_messages").select("body").like("body", `${TAG}%`).order("body");
    return (data ?? []).map((r) => r.body);
  };

  it("stamps the author from the role row, ignoring forged fields", { timeout: TIMEOUT }, async () => {
    const { data } = await c.get("board")!.from("chat_messages").select("author_role, author_name").eq("body", `${TAG} group hello`).single();
    expect(data?.author_role).toBe("board");
    expect(data?.author_name).not.toBe("Forged");
  });

  it("board and committee share the group; each sees only their own DM", { timeout: TIMEOUT }, async () => {
    expect(await bodies("board")).toEqual([`${TAG} board dm`, `${TAG} group hello`]);
    expect(await bodies("committee")).toEqual([`${TAG} group hello`]);
  });

  it("tenant sees only their own DM thread", { timeout: TIMEOUT }, async () => {
    expect(await bodies("tenant")).toEqual([`${TAG} tenant dm`]);
  });

  it("no-role accounts and anon see nothing", { timeout: TIMEOUT }, async () => {
    expect(await bodies("a")).toEqual([]);
    expect(await bodies("b")).toEqual([]);
    const { data } = await anon.from("chat_messages").select("body").like("body", `${TAG}%`);
    expect(data ?? []).toEqual([]);
  });

  it("nobody posts outside their scope", { timeout: TIMEOUT }, async () => {
    const tries: [string, Record<string, unknown>][] = [
      ["tenant", { org: "rls-probe", body: `${TAG} x` }],
      ["tenant", { dm_member: ids.get("board"), body: `${TAG} x` }],
      ["board", { org: "other-org", body: `${TAG} x` }],
      ["board", { dm_member: ids.get("tenant"), body: `${TAG} x` }],
      ["committee", { dm_member: ids.get("board"), body: `${TAG} x` }],
      ["a", { dm_member: ids.get("a"), body: `${TAG} x` }],
      ["a", { org: "rls-probe", body: `${TAG} x` }],
    ];
    for (const [k, row] of tries) {
      const { error } = await c.get(k)!.from("chat_messages").insert({ ...row, author_id: ids.get(k) });
      expect(error, `${k} ${JSON.stringify(row)}`).not.toBeNull();
    }
    const { error } = await anon.from("chat_messages").insert({ org: "rls-probe", body: `${TAG} x` });
    expect(error).not.toBeNull();
    expect(await bodies("board")).not.toContain(`${TAG} x`);
  });

  it("messages can't be edited, and others' can't be deleted", { timeout: TIMEOUT }, async () => {
    const { data: up } = await c.get("board")!.from("chat_messages").update({ body: `${TAG} edited` }).like("body", `${TAG}%`).select("id");
    expect(up ?? []).toEqual([]);
    const { data: del } = await c.get("committee")!.from("chat_messages").delete().eq("body", `${TAG} group hello`).select("id");
    expect(del ?? []).toEqual([]);
    expect(await bodies("committee")).toEqual([`${TAG} group hello`]);
  });

  it("unread counts follow the read marker, and markers are private", { timeout: TIMEOUT }, async () => {
    const before = await c.get("committee")!.rpc("chat_unread");
    const row = (before.data as { channel: string; unread: number }[]).find((r) => r.channel === "org:rls-probe");
    expect(Number(row?.unread)).toBeGreaterThanOrEqual(1);
    const up = await c.get("committee")!.from("chat_reads").upsert({ user_id: ids.get("committee"), channel: "org:rls-probe", last_read_at: new Date().toISOString() });
    expect(up.error).toBeNull();
    const after = await c.get("committee")!.rpc("chat_unread");
    expect(Number((after.data as { channel: string; unread: number }[]).find((r) => r.channel === "org:rls-probe")?.unread ?? 0)).toBe(0);
    // Board sees none of the committee's markers, and can't write one for them.
    const { data: peek } = await c.get("board")!.from("chat_reads").select("user_id").eq("user_id", ids.get("committee"));
    expect(peek ?? []).toEqual([]);
    const forge = await c.get("board")!.from("chat_reads").insert({ user_id: ids.get("committee"), channel: "org:rls-probe", last_read_at: new Date().toISOString() });
    expect(forge.error).not.toBeNull();
    const an = await anon.rpc("chat_unread");
    expect(an.error).not.toBeNull();
  });

  it("an author can take back their own message (undo)", { timeout: TIMEOUT }, async () => {
    const { data } = await c.get("tenant")!.from("chat_messages").insert({ dm_member: ids.get("tenant"), body: `${TAG} oops`, author_id: ids.get("tenant") }).select("id").single();
    const { data: del } = await c.get("tenant")!.from("chat_messages").delete().eq("id", data!.id).select("id");
    expect(del).toHaveLength(1);
  });
});
