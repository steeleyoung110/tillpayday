/**
 * Polls (0051), live as the probe accounts. Board and committee of org
 * rls-probe share the group; the tenant and role-less accounts see nothing.
 * Anonymous polls never reveal who voted for what — not through results,
 * not through direct table reads — and an anonymous vote is final. The
 * owner side is covered by the migration's dry-run checks (no test password).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, mkClient } from "./rlsFixtures";

const TIMEOUT = 30_000;
const TAG = `rls-poll-${Date.now().toString(36)}`;

describe.runIf(configured)("polls — named and anonymous votes", () => {
  const c = new Map<string, SupabaseClient>();
  let anon: SupabaseClient;
  let named = "";
  let secret = "";

  const results = async (k: string, ids: string[]) => {
    const { data, error } = await c.get(k)!.rpc("chat_poll_results", { p_polls: ids });
    if (error) throw new Error(error.message);
    return (data ?? []) as { poll_id: string; counts: number[]; voters: { name: string; choice: number }[] | null; total: number; my_choice: number | null; i_voted: boolean }[];
  };

  beforeAll(async () => {
    anon = mkClient();
    for (const [k, email] of [["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE], ["a", USER_A]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
    }
    const b = c.get("board")!;
    const n = await b.rpc("chat_create_poll", { p_org: "rls-probe", p_question: `${TAG} named`, p_options: ["Blue", "Green"], p_anonymous: false });
    const s = await b.rpc("chat_create_poll", { p_org: "rls-probe", p_question: `${TAG} secret`, p_options: ["Yes", "No"], p_anonymous: true });
    if (n.error || s.error) throw new Error(`create: ${n.error?.message ?? s.error?.message}`);
    named = n.data as string;
    secret = s.data as string;
  }, 60_000);

  afterAll(async () => {
    for (const k of ["board", "committee"]) await c.get(k)?.rpc("rls_probe_delete_my_chat");
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 60_000);

  it("only the group sees polls; tenant, no-role and anon see none and can't vote or create", { timeout: TIMEOUT }, async () => {
    for (const k of ["board", "committee"]) {
      const { data } = await c.get(k)!.from("chat_polls").select("id").in("id", [named, secret]);
      expect(data?.length, k).toBe(2);
    }
    for (const k of ["tenant", "a"]) {
      const { data } = await c.get(k)!.from("chat_polls").select("id");
      expect(data, k).toEqual([]);
      expect(await results(k, [named, secret]), k).toEqual([]);
      const v = await c.get(k)!.rpc("chat_vote", { p_poll: named, p_choice: 0 });
      expect(v.error?.message, k).toMatch(/isn't available/);
      const p = await c.get(k)!.rpc("chat_create_poll", { p_org: "rls-probe", p_question: "x", p_options: ["a", "b"], p_anonymous: false });
      expect(p.error, k).not.toBeNull();
    }
    expect((await anon.from("chat_polls").select("id")).data ?? []).toEqual([]);
    expect((await anon.rpc("chat_poll_results", { p_polls: [named] })).error).not.toBeNull();
  });

  it("named poll: everyone sees names; votes can be changed and taken back", { timeout: TIMEOUT }, async () => {
    expect((await c.get("board")!.rpc("chat_vote", { p_poll: named, p_choice: 0 })).error).toBeNull();
    expect((await c.get("board")!.rpc("chat_vote", { p_poll: named, p_choice: 1 })).error).toBeNull();
    expect((await c.get("committee")!.rpc("chat_vote", { p_poll: named, p_choice: 0 })).error).toBeNull();
    const [r] = await results("committee", [named]);
    expect(r.counts).toEqual([1, 1]);
    expect(r.voters?.map((v) => v.choice).sort()).toEqual([0, 1]);
    expect(r.my_choice).toBe(0);
    expect((await c.get("committee")!.rpc("chat_unvote", { p_poll: named })).error).toBeNull();
    const [after] = await results("board", [named]);
    expect(after.counts).toEqual([0, 1]);
    expect(after.my_choice).toBe(1);
  });

  it("anonymous poll: totals only, for everyone — and the vote is final", { timeout: TIMEOUT }, async () => {
    expect((await c.get("board")!.rpc("chat_vote", { p_poll: secret, p_choice: 0 })).error).toBeNull();
    expect((await c.get("committee")!.rpc("chat_vote", { p_poll: secret, p_choice: 1 })).error).toBeNull();
    for (const k of ["board", "committee"]) {
      const [r] = await results(k, [secret]);
      expect(r, k).toMatchObject({ counts: [1, 1], total: 2, voters: null, my_choice: null, i_voted: true });
    }
    const again = await c.get("committee")!.rpc("chat_vote", { p_poll: secret, p_choice: 0 });
    expect(again.error?.message).toMatch(/can't be changed/);
    const back = await c.get("board")!.rpc("chat_unvote", { p_poll: secret });
    expect(back.error?.message).toMatch(/can't be changed/);
    expect((await results("board", [secret]))[0].counts).toEqual([1, 1]);
  });

  it("nobody can read votes, ballots or tallies directly, or write poll rows", { timeout: TIMEOUT }, async () => {
    for (const k of ["board", "committee", "tenant", "a"]) {
      for (const t of ["chat_poll_votes", "chat_poll_ballots", "chat_poll_tally"]) {
        const { data, error } = await c.get(k)!.from(t).select("*");
        expect(error?.message ?? `read ${data?.length} rows`, `${k} ${t}`).toMatch(/permission denied/);
      }
      const u = await c.get(k)!.from("chat_polls").update({ anonymous: false }).eq("id", secret).select("id");
      expect(u.error?.message ?? `updated ${u.data?.length}`, k).toMatch(/permission denied/);
    }
    const [r] = await results("board", [secret]);
    expect(r.voters).toBeNull();
  });

  it("only the creator closes; closed polls take no votes; reopening is the undo", { timeout: TIMEOUT }, async () => {
    expect((await c.get("committee")!.rpc("chat_close_poll", { p_poll: named, p_closed: true })).error?.message).toMatch(/Only the person/);
    expect((await c.get("board")!.rpc("chat_close_poll", { p_poll: named, p_closed: true })).error).toBeNull();
    expect((await c.get("committee")!.rpc("chat_vote", { p_poll: named, p_choice: 1 })).error?.message).toMatch(/closed/);
    expect((await c.get("board")!.rpc("chat_close_poll", { p_poll: named, p_closed: false })).error).toBeNull();
    expect((await c.get("committee")!.rpc("chat_vote", { p_poll: named, p_choice: 1 })).error).toBeNull();
  });
});
