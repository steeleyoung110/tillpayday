/**
 * Phase 13B — who sees what. Pure: no database, no clock, no randomness, no
 * Node APIs (it runs in the request proxy too). Invite codes: inviteCode.ts.
 *
 * Roles live in public.user_roles. No row = a legacy personal account (made
 * before sign-up closed): it keeps its own private property log, as before.
 * The database is the real guard (RLS); this decides where people land and
 * which screens they're bounced from, so a tenant never sees the owner's
 * dashboard even as an empty shell.
 */
export const ROLES = ["owner", "board", "committee", "tenant"] as const;
export type Role = (typeof ROLES)[number];

/** Roles that only ever see the portal. */
export const PORTAL_ROLES: readonly Role[] = ["board", "committee", "tenant"];
/** Roles the owner can hand out by invite (owners are made by migration only). */
export const INVITABLE_ROLES = ["board", "committee", "tenant"] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  board: "Board member",
  committee: "Committee member",
  tenant: "Tenant",
};

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

export function isPortalRole(role: Role | null | undefined): boolean {
  return !!role && PORTAL_ROLES.includes(role);
}

/** Paths anyone may open, signed in or not. */
export function isPublicPath(path: string): boolean {
  return (
    path.startsWith("/login") ||
    path.startsWith("/auth") ||
    path.startsWith("/legal") ||
    path.startsWith("/join") ||
    path.startsWith("/request-access")
  );
}

/** Where a signed-in person starts. */
export function homeFor(role: Role | null | undefined): string {
  return isPortalRole(role) ? "/portal" : "/";
}

/**
 * Where a signed-in person must be sent instead of `path`, or null if they
 * may stay. Portal roles are confined to /portal (plus public pages); only
 * the owner may open /people; nobody else lands in /portal.
 */
export function redirectFor(role: Role | null | undefined, path: string): string | null {
  if (path.startsWith("/login")) return homeFor(role);
  if (isPublicPath(path)) return null;
  const inPortal = path === "/portal" || path.startsWith("/portal/");
  if (isPortalRole(role)) return inPortal ? null : "/portal";
  if (inPortal) return "/";
  const inPeople = path === "/people" || path.startsWith("/people/");
  if (inPeople && role !== "owner") return "/";
  return null;
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ORG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** "Eastern Inn" → "eastern-inn". Empty when nothing usable is left. */
export function normalizeOrg(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

export interface InviteInput {
  email: string;
  role: InvitableRole;
  org: string | null;
  leaseId: string | null;
  unitId: string | null;
}

export type ParsedInvite = { ok: true; value: InviteInput } | { ok: false; error: string };

/** Validate owner input with the same rules the database enforces. */
export function parseInvite(raw: {
  email?: string;
  role?: string;
  org?: string;
  leaseId?: string;
  unitId?: string;
}): ParsedInvite {
  const email = normalizeEmail(raw.email ?? "");
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return { ok: false, error: "Enter a valid email address." };
  }
  const role = raw.role ?? "";
  if (!(INVITABLE_ROLES as readonly string[]).includes(role)) {
    return { ok: false, error: "Pick a role: board, committee, or tenant." };
  }
  const r = role as InvitableRole;
  const leaseId = (raw.leaseId ?? "").trim() || null;
  const unitId = (raw.unitId ?? "").trim() || null;

  if (r === "tenant") {
    if (leaseId && !UUID_RE.test(leaseId)) return { ok: false, error: "That lease isn't valid." };
    if (unitId && !UUID_RE.test(unitId)) return { ok: false, error: "That unit isn't valid." };
    return { ok: true, value: { email, role: r, org: null, leaseId, unitId } };
  }

  const org = normalizeOrg(raw.org ?? "");
  if (!org || !ORG_RE.test(org)) {
    return { ok: false, error: "Board and committee invites need an association, e.g. eastern-inn." };
  }
  return { ok: true, value: { email, role: r, org, leaseId: null, unitId: null } };
}

export function inviteLink(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/join?code=${encodeURIComponent(code)}`;
}

/** Plain-language scope for lists: "eastern-inn", "lease …1a2b", or "". */
export function describeScope(s: { role: Role; org?: string | null; lease_id?: string | null; unit_id?: string | null }): string {
  if (s.org) return s.org;
  if (s.lease_id) return `lease …${s.lease_id.slice(-4)}`;
  if (s.unit_id) return `unit …${s.unit_id.slice(-4)}`;
  return "";
}
