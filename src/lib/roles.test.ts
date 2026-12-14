import { describe, expect, it } from "vitest";
import {
  describeScope,
  homeFor,
  inviteLink,
  isPortalRole,
  lastActiveLabel,
  memberStatus,
  normalizeOrg,
  parseInvite,
  redirectFor,
} from "./roles";
import { hashInviteCode, newInviteCode } from "./inviteCode";

describe("where people land", () => {
  it("sends portal roles to /portal and everyone else to the dashboard", () => {
    expect(homeFor("tenant")).toBe("/portal");
    expect(homeFor("board")).toBe("/portal");
    expect(homeFor("committee")).toBe("/portal");
    expect(homeFor("owner")).toBe("/");
    expect(homeFor(null)).toBe("/");
  });

  it("knows which roles are portal-only", () => {
    expect(isPortalRole("tenant")).toBe(true);
    expect(isPortalRole("owner")).toBe(false);
    expect(isPortalRole(null)).toBe(false);
  });
});

describe("redirectFor — the role-aware shell", () => {
  const ownerScreens = ["/", "/board", "/board/rent", "/properties", "/properties/abc", "/stocks", "/stocks/dividends", "/report", "/settings", "/people", "/tickets", "/tickets/abc", "/chat"];

  for (const role of ["tenant", "board", "committee"] as const) {
    it(`${role}: every owner screen bounces to /portal`, () => {
      for (const p of ownerScreens) expect(redirectFor(role, p), p).toBe("/portal");
    });
    it(`${role}: may stay in /portal and on public pages`, () => {
      expect(redirectFor(role, "/portal")).toBeNull();
      expect(redirectFor(role, "/portal/anything")).toBeNull();
      expect(redirectFor(role, "/legal")).toBeNull();
    });
    it(`${role}: /login goes to the portal`, () => {
      expect(redirectFor(role, "/login")).toBe("/portal");
    });
  }

  it("a lookalike path is not the portal", () => {
    expect(redirectFor("tenant", "/portalx")).toBe("/portal");
  });

  it("owner: everything but the portal; /people allowed", () => {
    expect(redirectFor("owner", "/")).toBeNull();
    expect(redirectFor("owner", "/people")).toBeNull();
    expect(redirectFor("owner", "/tickets")).toBeNull();
    expect(redirectFor("owner", "/tickets/abc")).toBeNull();
    expect(redirectFor("owner", "/chat")).toBeNull();
    expect(redirectFor("owner", "/portal")).toBe("/");
    expect(redirectFor("owner", "/portal/tickets/abc")).toBe("/");
  });

  it("legacy personal accounts (no role): their own app, never /people or /portal", () => {
    expect(redirectFor(null, "/")).toBeNull();
    expect(redirectFor(null, "/properties")).toBeNull();
    expect(redirectFor(null, "/people")).toBe("/");
    expect(redirectFor(null, "/tickets")).toBe("/");
    expect(redirectFor(null, "/ticketsx")).toBeNull();
    expect(redirectFor(null, "/portal")).toBe("/");
  });

  it("join and request-access are public", () => {
    expect(redirectFor(null, "/join")).toBeNull();
    expect(redirectFor("tenant", "/request-access")).toBeNull();
  });
});

describe("parseInvite", () => {
  it("normalizes email and org", () => {
    const r = parseInvite({ email: "  Pat@Example.COM ", role: "board", org: "Eastern Inn" });
    expect(r).toEqual({
      ok: true,
      value: { email: "pat@example.com", role: "board", org: "eastern-inn", leaseId: null, unitId: null },
    });
  });

  it("requires an association for board and committee", () => {
    expect(parseInvite({ email: "a@b.co", role: "committee", org: "  " }).ok).toBe(false);
    expect(parseInvite({ email: "a@b.co", role: "board" }).ok).toBe(false);
  });

  it("tenants: no org; optional lease/unit must be uuids", () => {
    const lease = "0b5c1f7e-2a4d-4c8e-9f10-1234567890ab";
    const r = parseInvite({ email: "t@b.co", role: "tenant", org: "ignored", leaseId: lease });
    expect(r).toEqual({ ok: true, value: { email: "t@b.co", role: "tenant", org: null, leaseId: lease, unitId: null } });
    expect(parseInvite({ email: "t@b.co", role: "tenant", leaseId: "nope" }).ok).toBe(false);
  });

  it("never invites an owner or an unknown role", () => {
    expect(parseInvite({ email: "x@y.co", role: "owner", org: "a" }).ok).toBe(false);
    expect(parseInvite({ email: "x@y.co", role: "admin" }).ok).toBe(false);
  });

  it("rejects bad email", () => {
    expect(parseInvite({ email: "not-an-email", role: "tenant" }).ok).toBe(false);
  });
});

describe("normalizeOrg", () => {
  it("slugs to the database's pattern", () => {
    expect(normalizeOrg("  Eastern  Inn!! ")).toBe("eastern-inn");
    expect(normalizeOrg("---")).toBe("");
    expect(normalizeOrg("a".repeat(80))).toHaveLength(63);
  });
});

describe("invite codes", () => {
  it("are long, URL-safe, and unique", () => {
    const a = newInviteCode();
    const b = newInviteCode();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a).not.toBe(b);
  });

  it("hash exactly like Postgres sha256(convert_to(code,'UTF8')) as hex", () => {
    // echo -n abc | sha256sum
    expect(hashInviteCode("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("build a /join link", () => {
    expect(inviteLink("https://lodgebook.example/", "x_y-z")).toBe("https://lodgebook.example/join?code=x_y-z");
  });
});

describe("describeScope", () => {
  it("prefers org, then lease, then unit", () => {
    expect(describeScope({ role: "board", org: "eastern-inn" })).toBe("eastern-inn");
    expect(describeScope({ role: "tenant", lease_id: "aaaaaaaa-0000-0000-0000-00000000abcd" })).toBe("lease …abcd");
    expect(describeScope({ role: "tenant" })).toBe("");
  });
});

describe("lastActiveLabel", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("reads naturally across ranges", () => {
    expect(lastActiveLabel(null, now)).toBe("Never signed in");
    expect(lastActiveLabel("2026-12-14T01:00:00Z", now)).toBe("Active today");
    expect(lastActiveLabel("2026-12-13T08:00:00Z", now)).toBe("Active yesterday");
    expect(lastActiveLabel("2026-12-09T12:00:00Z", now)).toBe("Active 5 days ago");
    expect(lastActiveLabel("2026-11-16T12:00:00Z", now)).toBe("Active 4 weeks ago");
    expect(lastActiveLabel("2026-08-14T12:00:00Z", now)).toBe("Active 4 months ago");
    expect(lastActiveLabel("2025-12-01T12:00:00Z", now)).toBe("Active 1 year ago");
    expect(lastActiveLabel("garbage", now)).toBe("Never signed in");
  });
});

describe("memberStatus", () => {
  it("classifies every kind of account", () => {
    expect(memberStatus({ role: "owner", disabled_at: null, confirmed_at: "x" })).toBe("owner");
    expect(memberStatus({ role: null, disabled_at: null, confirmed_at: "x" })).toBe("personal");
    expect(memberStatus({ role: "tenant", disabled_at: "x", confirmed_at: "x" })).toBe("removed");
    expect(memberStatus({ role: "board", disabled_at: null, confirmed_at: null })).toBe("awaiting_setup");
    expect(memberStatus({ role: "committee", disabled_at: null, confirmed_at: "x" })).toBe("active");
  });
});
