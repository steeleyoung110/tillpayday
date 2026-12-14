import { describe, expect, it } from "vitest";
import {
  channelColumns,
  channelKey,
  dayLabel,
  mergeMessages,
  messageChannelKey,
  orgLabel,
  parseChannel,
  parseMessage,
  toViews,
  totalUnread,
  type ChatMessage,
  ownerChannelItems,
  type MemberRow,
} from "./chat";

const U = "d84567f3-bb17-4c55-b1ff-8e4cfb4c13be";
const msg = (over: Partial<ChatMessage>): ChatMessage => ({
  id: "m1",
  org: "innovation-hub",
  dm_member: null,
  author_id: "a",
  author_name: "Ann",
  author_role: "committee",
  body: "hi",
  created_at: "2026-12-14T15:00:00Z",
  ...over,
});

describe("channels", () => {
  it("parses org and dm keys and round-trips", () => {
    expect(parseChannel("org:innovation-hub")).toEqual({ kind: "org", org: "innovation-hub" });
    expect(parseChannel(`dm:${U.toUpperCase()}`)).toEqual({ kind: "dm", member: U });
    expect(channelKey({ kind: "org", org: "a-b" })).toBe("org:a-b");
    expect(channelKey({ kind: "dm", member: U })).toBe(`dm:${U}`);
  });
  it("rejects junk", () => {
    for (const k of [null, "", "org:", "org:Bad Name", "org:-x", "dm:nope", "x:y", `dm:${U}x`]) expect(parseChannel(k), String(k)).toBeNull();
  });
  it("maps to insert columns and back", () => {
    expect(channelColumns({ kind: "org", org: "hoa" })).toEqual({ org: "hoa", dm_member: null });
    expect(channelColumns({ kind: "dm", member: U })).toEqual({ org: null, dm_member: U });
    expect(messageChannelKey({ org: null, dm_member: U })).toBe(`dm:${U}`);
    expect(messageChannelKey({ org: "hoa", dm_member: null })).toBe("org:hoa");
  });
  it("labels associations", () => {
    expect(orgLabel("innovation-hub")).toBe("Innovation Hub");
    expect(orgLabel("maple-hoa-2")).toBe("Maple Hoa 2");
  });
});

describe("parseMessage", () => {
  it("trims, normalizes newlines, bounds length", () => {
    expect(parseMessage("  hi\r\nthere ")).toEqual({ ok: true, value: "hi\nthere" });
    expect(parseMessage("   ").ok).toBe(false);
    expect(parseMessage(5).ok).toBe(false);
    expect(parseMessage("x".repeat(4001)).ok).toBe(false);
    expect(parseMessage("x".repeat(4000)).ok).toBe(true);
  });
});

describe("mergeMessages", () => {
  it("dedupes by id and sorts oldest first", () => {
    const a = msg({ id: "a", created_at: "2026-12-14T10:00:00Z" });
    const b = msg({ id: "b", created_at: "2026-12-14T09:00:00Z" });
    const a2 = { ...a, body: "edited copy" };
    expect(mergeMessages([a], [b, a2]).map((m) => [m.id, m.body])).toEqual([["b", "hi"], ["a", "edited copy"]]);
  });
});

describe("views", () => {
  const now = new Date("2026-12-14T18:00:00Z");
  it("labels days", () => {
    expect(dayLabel("2026-12-14T08:00:00Z", now, "UTC")).toBe("Today");
    expect(dayLabel("2026-12-13T08:00:00Z", now, "UTC")).toBe("Yesterday");
    expect(dayLabel("2026-12-01T08:00:00Z", now, "UTC")).toBe("Tue, Dec 1");
  });
  it("groups runs by author within 5 minutes and marks day breaks", () => {
    const v = toViews(
      [
        msg({ id: "1", author_id: "a", created_at: "2026-12-13T10:00:00Z" }),
        msg({ id: "2", author_id: "a", created_at: "2026-12-14T10:00:00Z" }),
        msg({ id: "3", author_id: "a", created_at: "2026-12-14T10:03:00Z" }),
        msg({ id: "4", author_id: "a", created_at: "2026-12-14T10:20:00Z" }),
        msg({ id: "5", author_id: "b", created_at: "2026-12-14T10:21:00Z" }),
      ],
      now,
      "UTC",
    );
    expect(v.map((m) => [m.id, m.showAuthor, m.dayLabel])).toEqual([
      ["1", true, "Yesterday"],
      ["2", true, "Today"],
      ["3", false, null],
      ["4", true, null],
      ["5", true, null],
    ]);
  });
});

describe("totalUnread", () => {
  it("sums, tolerating nulls and string counts from PostgREST bigints", () => {
    expect(totalUnread(null)).toBe(0);
    expect(totalUnread([{ channel: "a", unread: 2, last_at: null }, { channel: "b", unread: "3" as unknown as number, last_at: null }])).toBe(5);
  });
});

describe("ownerChannelItems — the owner's conversation list", () => {
  const m = (o: Partial<MemberRow>): MemberRow => ({ user_id: "u", email: "x@example.com", full_name: null, role: null, org: null, disabled_at: null, ...o });
  const members: MemberRow[] = [
    m({ user_id: "owner", email: "owner@example.com", role: "owner" }),
    // Signed up but never given a role: owner_members() returns role null.
    m({ user_id: "norole1", email: "a@example.com" }),
    m({ user_id: "norole2", email: "b@example.com", full_name: "No Role" }),
    m({ user_id: "t1", email: "t@example.com", full_name: "Tia Tenant", role: "tenant" }),
    m({ user_id: "b1", email: "b1@example.com", full_name: "Bo Board", role: "board", org: "innovation-hub" }),
    m({ user_id: "c1", email: "c1@example.com", role: "committee", org: "innovation-hub" }),
    m({ user_id: "gone", email: "g@example.com", role: "committee", org: "innovation-hub", disabled_at: "2026-12-01T00:00:00Z" }),
    m({ user_id: "probe", email: "rls-test-board@tillpayday.local", role: "board", org: "rls-probe" }),
  ];

  it("doesn't crash on accounts without a role, and leaves them (and the owner, removed and test accounts) out", () => {
    const items = ownerChannelItems(members, new Map());
    expect(items.map((i) => i.key)).toEqual(["org:innovation-hub", "dm:b1", "dm:c1", "dm:t1"]);
  });

  it("labels groups and DMs", () => {
    const items = ownerChannelItems(members, new Map());
    expect(items[0]).toMatchObject({ title: "Innovation Hub", subtitle: "Group · 2 members" });
    expect(items.find((i) => i.key === "dm:b1")).toMatchObject({ title: "Bo Board", subtitle: "Board · Innovation Hub" });
    expect(items.find((i) => i.key === "dm:c1")).toMatchObject({ title: "c1@example.com", subtitle: "Committee · Innovation Hub" });
    expect(items.find((i) => i.key === "dm:t1")).toMatchObject({ subtitle: "Tenant" });
  });

  it("puts unread conversations first within groups and DMs", () => {
    const unread = new Map([["dm:t1", { channel: "dm:t1", unread: 2, last_at: "2026-12-14T10:00:00Z" }]]);
    const items = ownerChannelItems(members, unread);
    expect(items.map((i) => i.key)).toEqual(["org:innovation-hub", "dm:t1", "dm:b1", "dm:c1"]);
    expect(items[1].unread).toBe(2);
  });

  it("works with no members at all", () => {
    expect(ownerChannelItems([], new Map())).toEqual([]);
  });
});

describe("ownerChannelItems — former members", () => {
  it("keeps a removed member's thread readable (read only), never a test account's", () => {
    const members: MemberRow[] = [
      { user_id: "gone", email: "gone@example.com", full_name: "Gail Gone", role: "tenant", org: null, disabled_at: "2026-12-01T00:00:00Z" },
      { user_id: "probe", email: "x@tillpayday.local", full_name: null, role: "tenant", org: null, disabled_at: "2026-12-01T00:00:00Z" },
    ];
    const unread = new Map([
      ["dm:gone", { channel: "dm:gone", unread: 0, last_at: "2026-11-30T10:00:00Z" }],
      ["dm:probe", { channel: "dm:probe", unread: 0, last_at: "2026-11-30T10:00:00Z" }],
      ["dm:deleted", { channel: "dm:deleted", unread: 1, last_at: "2026-11-29T10:00:00Z" }],
    ]);
    const items = ownerChannelItems(members, unread);
    expect(items.map((i) => [i.key, i.title, i.readOnly])).toEqual([
      ["dm:deleted", "Former member", true],
      ["dm:gone", "Gail Gone", true],
    ]);
  });
});
