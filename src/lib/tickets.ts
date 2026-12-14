/**
 * Tickets ("requests & issues"): pure rules shared by the portal, the owner's
 * inbox, server actions, and alert emails. Database access lives in the
 * actions; access control lives in RLS (migration 0048).
 */
import type { Role } from "./roles";

export const TICKET_CATEGORIES = ["repair", "question", "complaint", "idea", "other"] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  repair: "Repair",
  question: "Question",
  complaint: "Complaint",
  idea: "Idea",
  other: "Other",
};

export const TICKET_URGENCIES = ["normal", "urgent"] as const;
export type TicketUrgency = (typeof TICKET_URGENCIES)[number];

export const TICKET_STATUSES = ["open", "in_progress", "waiting", "resolved", "closed"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  waiting: "Waiting for reply",
  resolved: "Resolved",
  closed: "Closed",
};

/** Status chip colors. Amber/red stay reserved for "needs action". */
export const TICKET_STATUS_TONES: Record<TicketStatus, string> = {
  open: "bg-amber-400/15 text-amber-300",
  in_progress: "bg-teal-400/15 text-teal-300",
  waiting: "bg-gold-400/15 text-gold-300",
  resolved: "bg-emerald-500/15 text-emerald-300",
  closed: "bg-slate-700/60 text-slate-300",
};

export const OPEN_STATUSES: readonly TicketStatus[] = ["open", "in_progress", "waiting"];

export const TITLE_MAX = 140;
export const BODY_MAX = 5000;

export function isTicketStatus(v: unknown): v is TicketStatus {
  return typeof v === "string" && (TICKET_STATUSES as readonly string[]).includes(v);
}
export function isTicketCategory(v: unknown): v is TicketCategory {
  return typeof v === "string" && (TICKET_CATEGORIES as readonly string[]).includes(v);
}

/** Categories offered by role: tenants don't get "idea" (that's association business). */
export function categoriesFor(role: Role | null | undefined): readonly TicketCategory[] {
  return role === "tenant" ? ["repair", "question", "complaint", "other"] : TICKET_CATEGORIES;
}

export interface TicketInput {
  title: string;
  body: string;
  category: TicketCategory;
  urgency: TicketUrgency;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");

export function parseTicket(raw: { title?: unknown; body?: unknown; category?: unknown; urgency?: unknown }): Parsed<TicketInput> {
  const title = clean(raw.title).replace(/\s+/g, " ");
  const body = clean(raw.body);
  if (!title) return { ok: false, error: "Give it a short title." };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
  if (body.length > BODY_MAX) return { ok: false, error: `Details can be up to ${BODY_MAX} characters.` };
  const category = isTicketCategory(raw.category) ? raw.category : "repair";
  const urgency: TicketUrgency = raw.urgency === "urgent" ? "urgent" : "normal";
  return { ok: true, value: { title, body, category, urgency } };
}

export function parseComment(raw: unknown): Parsed<string> {
  const body = clean(raw);
  if (!body) return { ok: false, error: "Write something first." };
  if (body.length > BODY_MAX) return { ok: false, error: `Replies can be up to ${BODY_MAX} characters.` };
  return { ok: true, value: body };
}

/** The line recorded in the thread when the owner changes status. */
export function statusChangeNote(to: TicketStatus): string {
  return `Marked ${TICKET_STATUS_LABELS[to].toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// Owner inbox
// ---------------------------------------------------------------------------

export interface TicketRow {
  id: string;
  created_by: string;
  author_name: string;
  author_role: Role;
  org: string | null;
  unit_id: string | null;
  title: string;
  body: string;
  category: TicketCategory;
  urgency: TicketUrgency;
  status: TicketStatus;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
  last_activity_by: string | null;
  owner_seen_at: string | null;
  resolved_at: string | null;
}

/** Unread for the owner: someone else touched it after the owner last looked. */
export function isUnreadForOwner(t: Pick<TicketRow, "last_activity_at" | "last_activity_by" | "owner_seen_at">, ownerId: string): boolean {
  if (t.last_activity_by === ownerId) return false;
  if (!t.owner_seen_at) return true;
  return Date.parse(t.last_activity_at) > Date.parse(t.owner_seen_at);
}

export interface TicketFilters {
  status: "active" | "all" | TicketStatus;
  category: "all" | TicketCategory;
  from: "all" | "tenant" | "board" | "committee";
  q: string;
  unread: boolean;
}

export const DEFAULT_FILTERS: TicketFilters = { status: "active", category: "all", from: "all", q: "", unread: false };

export function parseFilters(sp: Record<string, string | string[] | undefined>): TicketFilters {
  const one = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const s = one("status");
  const c = one("category");
  const f = one("from");
  return {
    status: s === "all" || s === "active" || isTicketStatus(s) ? s : "active",
    category: isTicketCategory(c) ? c : "all",
    from: f === "tenant" || f === "board" || f === "committee" ? f : "all",
    q: (one("q") ?? "").trim().slice(0, 100),
    unread: one("unread") === "1",
  };
}

export function filterTickets<T extends TicketRow>(rows: T[], f: TicketFilters, ownerId: string): T[] {
  const q = f.q.toLowerCase();
  return rows.filter((t) => {
    if (f.status === "active" && !OPEN_STATUSES.includes(t.status)) return false;
    if (f.status !== "active" && f.status !== "all" && t.status !== f.status) return false;
    if (f.category !== "all" && t.category !== f.category) return false;
    if (f.from !== "all" && t.author_role !== f.from) return false;
    if (f.unread && !isUnreadForOwner(t, ownerId)) return false;
    if (q && !`${t.title}\n${t.body}\n${t.author_name}\n${t.org ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** Urgent first, then unread, then most recent activity. */
export function sortTickets<T extends TicketRow>(rows: T[], ownerId: string): T[] {
  return [...rows].sort((a, b) => {
    const ua = a.urgency === "urgent" && OPEN_STATUSES.includes(a.status) ? 1 : 0;
    const ub = b.urgency === "urgent" && OPEN_STATUSES.includes(b.status) ? 1 : 0;
    if (ua !== ub) return ub - ua;
    const ra = isUnreadForOwner(a, ownerId) ? 1 : 0;
    const rb = isUnreadForOwner(b, ownerId) ? 1 : 0;
    if (ra !== rb) return rb - ra;
    return Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at);
  });
}

export function filtersToQuery(f: TicketFilters): string {
  const p = new URLSearchParams();
  if (f.status !== DEFAULT_FILTERS.status) p.set("status", f.status);
  if (f.category !== "all") p.set("category", f.category);
  if (f.from !== "all") p.set("from", f.from);
  if (f.q) p.set("q", f.q);
  if (f.unread) p.set("unread", "1");
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function ago(iso: string, now: Date): string {
  const s = Math.max(0, (now.getTime() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function fromLabel(t: Pick<TicketRow, "author_name" | "author_role" | "org">): string {
  const role = t.author_role === "tenant" ? "Tenant" : t.author_role === "board" ? "Board" : t.author_role === "committee" ? "Committee" : "Owner";
  return [t.author_name, t.org ? `${role} · ${t.org}` : role].join(" — ");
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

/** Probe/test accounts never trigger real email. */
export function isTestAddress(email: string | null | undefined): boolean {
  return !email || /@tillpayday\.local$/i.test(email.trim());
}

export type AlertEvent =
  | { kind: "new_ticket"; ticket: Pick<TicketRow, "id" | "title" | "body" | "category" | "urgency" | "author_name" | "author_role" | "org"> }
  | { kind: "comment"; ticket: Pick<TicketRow, "id" | "title">; author: string; body: string }
  | { kind: "status"; ticket: Pick<TicketRow, "id" | "title">; status: TicketStatus };

export interface AlertMessage {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * Alert email for one event. `link` is the absolute URL of the ticket for the
 * recipient (owner inbox or portal). Bodies are clipped: email is a nudge to
 * open Lodgebook, not the record.
 */
export function buildAlert(e: AlertEvent, link: string): AlertMessage {
  let subject: string;
  let lead: string;
  let quote = "";
  if (e.kind === "new_ticket") {
    const urgent = e.ticket.urgency === "urgent" ? "URGENT · " : "";
    subject = `${urgent}New ${CATEGORY_LABELS[e.ticket.category].toLowerCase()}: ${clip(e.ticket.title, 80)}`;
    lead = `${fromLabel(e.ticket)} opened a request.`;
    quote = e.ticket.body;
  } else if (e.kind === "comment") {
    subject = `Re: ${clip(e.ticket.title, 90)}`;
    lead = `${e.author} replied.`;
    quote = e.body;
  } else {
    subject = `${TICKET_STATUS_LABELS[e.status]}: ${clip(e.ticket.title, 80)}`;
    lead = `Your request was marked ${TICKET_STATUS_LABELS[e.status].toLowerCase()}.`;
  }
  const title = e.ticket.title;
  const q = quote ? clip(quote, 600) : "";
  const text = [lead, "", title, q ? `\n${q}` : "", "", `Open it in Lodgebook: ${link}`].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;color:#123F3C;max-width:520px">`,
    `<p style="margin:0 0 12px"><strong style="color:#123F3C">lodge</strong><strong style="color:#C98F25">book</strong></p>`,
    `<p style="margin:0 0 8px">${esc(lead)}</p>`,
    `<p style="margin:0 0 8px;font-size:17px"><strong>${esc(title)}</strong></p>`,
    q ? `<blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #E4A93C;background:#F4EEE1;white-space:pre-wrap">${esc(q)}</blockquote>` : "",
    `<p style="margin:16px 0"><a href="${esc(link)}" style="background:#123F3C;color:#F4EEE1;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Open in Lodgebook</a></p>`,
    `<p style="margin:0;font-size:12px;color:#6E8F89">You're getting this because you're a Lodgebook member.</p>`,
    `</div>`,
  ].join("");
  return { subject: clip(subject, 120), text, html };
}
