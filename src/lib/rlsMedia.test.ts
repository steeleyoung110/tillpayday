/**
 * Photos and videos (0050), live through the storage API as the probe
 * accounts: files are readable only by people who can read the request or
 * conversation they belong to, uploadable only into your own folder there,
 * deletable only by their uploader (or the owner), and can't be re-attached
 * by someone else.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PASSWORD, USER_A, USER_BOARD, USER_COMMITTEE, USER_TENANT, configured, mkClient } from "./rlsFixtures";
import { MEDIA_BUCKET } from "./media";

const TIMEOUT = 30_000;
const TAG = `rls-media-${Date.now().toString(36)}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

describe.runIf(configured)("media — role-scoped photos and videos", () => {
  const c = new Map<string, SupabaseClient>();
  const ids = new Map<string, string>();
  let anon: SupabaseClient;
  let tenantTicket = "";
  let boardTicket = "";
  const p: Record<string, string> = {};

  const up = (k: string, path: string, type = "image/jpeg") => c.get(k)!.storage.from(MEDIA_BUCKET).upload(path, JPEG, { contentType: type });
  const canRead = async (k: string | null, path: string) => {
    const client = k ? c.get(k)! : anon;
    const { data } = await client.storage.from(MEDIA_BUCKET).createSignedUrl(path, 60);
    if (!data?.signedUrl) return false;
    const res = await fetch(data.signedUrl);
    return res.ok;
  };

  beforeAll(async () => {
    anon = mkClient();
    for (const [k, email] of [["tenant", USER_TENANT], ["board", USER_BOARD], ["committee", USER_COMMITTEE], ["a", USER_A]] as const) {
      const client = mkClient();
      const r = await client.auth.signInWithPassword({ email, password: PASSWORD });
      if (r.error) throw new Error(`sign-in ${email}: ${r.error.message}`);
      c.set(k, client);
      ids.set(k, r.data.user!.id);
    }
    const t = await c.get("tenant")!.from("tickets").insert({ title: `${TAG} tenant`, created_by: ids.get("tenant") }).select("id").single();
    if (t.error) throw new Error(t.error.message);
    tenantTicket = t.data.id;
    const b = await c.get("board")!.from("tickets").insert({ title: `${TAG} board`, category: "idea", created_by: ids.get("board") }).select("id").single();
    if (b.error) throw new Error(b.error.message);
    boardTicket = b.data.id;
    const T = ids.get("tenant")!;
    const B = ids.get("board")!;
    p.tenantReq = `t/${tenantTicket}/${T}/${TAG}.jpg`;
    p.tenantDm = `c/dm/${T}/${T}/${TAG}.mp4`;
    p.boardGroup = `c/org/rls-probe/${B}/${TAG}.jpg`;
    p.boardIdea = `t/${boardTicket}/${B}/${TAG}.jpg`;
    for (const [k, path, type] of [["tenant", p.tenantReq], ["tenant", p.tenantDm, "video/mp4"], ["board", p.boardGroup], ["board", p.boardIdea]] as const) {
      const r = await up(k, path, type);
      if (r.error) throw new Error(`upload ${path}: ${r.error.message}`);
    }
  }, 90_000);

  afterAll(async () => {
    for (const k of ["tenant", "board", "committee"]) {
      const client = c.get(k);
      if (!client) continue;
      const { data } = await client.rpc("rls_probe_media_paths");
      const paths = (data ?? []) as string[];
      if (paths.length) await client.storage.from(MEDIA_BUCKET).remove(paths);
      await client.rpc("rls_probe_delete_my_chat");
      await client.rpc("rls_probe_delete_my_tickets");
    }
    await Promise.all([...c.values()].map((x) => x.auth.signOut({ scope: "local" })));
  }, 90_000);

  it("each role reads exactly what its request or conversation allows", { timeout: 60_000 }, async () => {
    const matrix = async (k: string | null) => Promise.all([p.tenantReq, p.tenantDm, p.boardGroup, p.boardIdea].map((x) => canRead(k, x)));
    expect(await matrix("tenant")).toEqual([true, true, false, false]);
    expect(await matrix("board")).toEqual([false, false, true, true]);
    expect(await matrix("committee")).toEqual([false, false, true, true]);
    expect(await matrix("a")).toEqual([false, false, false, false]);
    expect(await matrix(null)).toEqual([false, false, false, false]);
  });

  it("nobody uploads outside their own folder in a place they belong", { timeout: TIMEOUT }, async () => {
    const T = ids.get("tenant")!;
    const B = ids.get("board")!;
    const A = ids.get("a")!;
    const tries: [string, string][] = [
      ["tenant", `t/${boardTicket}/${T}/${TAG}-x.jpg`],
      ["tenant", `c/org/rls-probe/${T}/${TAG}-x.jpg`],
      ["tenant", `t/${tenantTicket}/${B}/${TAG}-x.jpg`],
      ["tenant", `c/dm/${B}/${T}/${TAG}-x.jpg`],
      ["board", `c/org/other-org/${B}/${TAG}-x.jpg`],
      ["committee", `c/org/rls-probe/${B}/${TAG}-x.jpg`],
      ["a", `c/dm/${A}/${A}/${TAG}-x.jpg`],
      ["a", `${TAG}-x.jpg`],
    ];
    for (const [k, path] of tries) {
      const { error } = await up(k, path);
      expect(error, `${k} → ${path}`).not.toBeNull();
    }
    const { error } = await anon.storage.from(MEDIA_BUCKET).upload(`c/org/rls-probe/${B}/${TAG}-anon.jpg`, JPEG, { contentType: "image/jpeg" });
    expect(error).not.toBeNull();
  });

  it("refuses files that aren't photos or videos", { timeout: TIMEOUT }, async () => {
    const T = ids.get("tenant")!;
    const { error } = await up("tenant", `t/${tenantTicket}/${T}/${TAG}.pdf`, "application/pdf");
    expect(error).not.toBeNull();
  });

  it("only the uploader can delete a file", { timeout: TIMEOUT }, async () => {
    await c.get("committee")!.storage.from(MEDIA_BUCKET).remove([p.boardGroup]);
    expect(await canRead("board", p.boardGroup)).toBe(true);
    const B = ids.get("board")!;
    const extra = `c/org/rls-probe/${B}/${TAG}-del.jpg`;
    expect((await up("board", extra)).error).toBeNull();
    await c.get("board")!.storage.from(MEDIA_BUCKET).remove([extra]);
    expect(await canRead("board", extra)).toBe(false);
  });

  it("attachments must be your own upload in that same place", { timeout: TIMEOUT }, async () => {
    const T = ids.get("tenant")!;
    const ok = await c.get("tenant")!.from("chat_messages").insert({ dm_member: T, body: "", attachments: [{ path: p.tenantDm, kind: "video" }], author_id: T });
    expect(ok.error).toBeNull();
    const reply = await c.get("tenant")!.from("ticket_comments").insert({ ticket_id: tenantTicket, body: "", attachments: [{ path: p.tenantReq, kind: "image" }], author_id: T });
    expect(reply.error).toBeNull();
    const steal = await c.get("committee")!.from("chat_messages").insert({ org: "rls-probe", body: "mine", attachments: [{ path: p.boardGroup, kind: "image" }], author_id: ids.get("committee") });
    expect(steal.error).not.toBeNull();
    const cross = await c.get("tenant")!.from("chat_messages").insert({ dm_member: T, body: "x", attachments: [{ path: p.tenantReq, kind: "image" }], author_id: T });
    expect(cross.error).not.toBeNull();
    const ghost = await c.get("tenant")!.from("chat_messages").insert({ dm_member: T, body: "x", attachments: [{ path: `c/dm/${T}/${T}/never.jpg`, kind: "image" }], author_id: T });
    expect(ghost.error).not.toBeNull();
    // The board can't see the tenant's photo message.
    const { data } = await c.get("board")!.from("chat_messages").select("id").eq("dm_member", T);
    expect(data ?? []).toEqual([]);
  });
});
