/**
 * Chat (13D): pure helpers shared by the owner's /chat, the portal chat,
 * server actions and tests. Who can read/post is enforced by RLS (0049).
 *
 * A channel key names one conversation:
 *   "org:<association>"  the association's group chat (board + committee + owner)
 *   "dm:<member user id>" a member's private conversation with the owner
 */

export const MESSAGE_MAX = 4000;

export type Channel = { kind: "org"; org: string } | { kind: "dm"; member: string };

const ORG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseChannel(key: string | null | undefined): Channel | null {
  if (!key) return null;
  if (key.startsWith("org:")) {
    const org = key.slice(4);
    return ORG_RE.test(org) ? { kind: "org", org } : null;
  }
  if (key.startsWith("dm:")) {
    const member = key.slice(3).toLowerCase();
    return UUID_RE.test(member) ? { kind: "dm", member } : null;
  }
  return null;
}

export function channelKey(c: Channel): string {
  return c.kind === "org" ? `org:${c.org}` : `dm:${c.member}`;
}

/** Column values for an insert into chat_messages. */
export function channelColumns(c: Channel): { org: string | null; dm_member: string | null } {
  return c.kind === "org" ? { org: c.org, dm_member: null } : { org: null, dm_member: c.member };
}

/** "innovation-hub" → "Innovation Hub". */
export function orgLabel(org: string): string {
  return org
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function parseMessage(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const body = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
  if (!body) return { ok: false, error: "Write a message first." };
  if (body.length > MESSAGE_MAX) return { ok: false, error: `Messages can be up to ${MESSAGE_MAX} characters.` };
  return { ok: true, value: body };
}

import type { Attachment } from "@/lib/media";

export interface ChatMessage {
  id: string;
  org: string | null;
  dm_member: string | null;
  author_id: string;
  author_name: string;
  author_role: "owner" | "board" | "committee" | "tenant";
  body: string;
  created_at: string;
  /** Photos and videos (0050). Missing on rows from before attachments existed. */
  attachments?: Attachment[];
}

export function messageChannelKey(m: Pick<ChatMessage, "org" | "dm_member">): string {
  return m.org ? `org:${m.org}` : `dm:${m.dm_member}`;
}

/** Merge new messages into a list: no duplicates, oldest first. */
export function mergeMessages(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
}

export interface MessageView extends ChatMessage {
  /** First message of a run by the same author within 5 minutes: show the name. */
  showAuthor: boolean;
  /** Set on the first message of each calendar day (UTC-free: the viewer's tz via label). */
  dayLabel: string | null;
}

export function dayLabel(iso: string, now: Date, timeZone?: string): string {
  const fmt = (d: Date) => d.toLocaleDateString("en-CA", { timeZone });
  const d = new Date(iso);
  const today = fmt(now);
  const yesterday = fmt(new Date(now.getTime() - 86_400_000));
  if (fmt(d) === today) return "Today";
  if (fmt(d) === yesterday) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone });
}

export function toViews(list: ChatMessage[], now: Date, timeZone?: string): MessageView[] {
  let prev: ChatMessage | null = null;
  let prevDay = "";
  return list.map((m) => {
    const day = dayLabel(m.created_at, now, timeZone);
    const newDay = day !== prevDay;
    const gap = prev ? Date.parse(m.created_at) - Date.parse(prev.created_at) : Infinity;
    const showAuthor = newDay || !prev || prev.author_id !== m.author_id || gap > 5 * 60_000;
    prev = m;
    prevDay = day;
    return { ...m, showAuthor, dayLabel: newDay ? day : null };
  });
}

export function timeLabel(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
}

export interface UnreadRow {
  channel: string;
  unread: number;
  last_at: string | null;
}

export function totalUnread(rows: UnreadRow[] | null | undefined): number {
  return (rows ?? []).reduce((n, r) => n + Number(r.unread || 0), 0);
}

export interface ChannelItem {
  key: string;
  channel: Channel;
  title: string;
  subtitle: string;
  unread: number;
  lastAt: string | null;
  /** History you can read but no longer post in (a former member). */
  readOnly?: boolean;
}

/** A row of owner_members(): every account, with its role row if it has one. */
export interface MemberRow {
  user_id: string;
  email: string;
  full_name: string | null;
  role: string | null;
  org: string | null;
  disabled_at: string | null;
}

const MEMBER_ROLES = ["tenant", "board", "committee"];
const ROLE_NAMES: Record<string, string> = { tenant: "Tenant", board: "Board", committee: "Committee" };

const byActivity = (a: ChannelItem, b: ChannelItem) =>
  b.unread - a.unread || Date.parse(b.lastAt ?? "1970-01-01") - Date.parse(a.lastAt ?? "1970-01-01") || a.title.localeCompare(b.title);

/**
 * The owner's conversation list: one group per association with an active
 * board or committee member (or past messages), then a DM per active member.
 * Accounts with no role (signed up but never invited into one), removed
 * members and test accounts get no DM: the database wouldn't accept one.
 */
export function ownerChannelItems(members: MemberRow[], unread: Map<string, UnreadRow>): ChannelItem[] {
  const rows = members.filter((m) => m.role && MEMBER_ROLES.includes(m.role) && !m.disabled_at && !/@tillpayday\.local$/i.test(m.email));
  const count = (k: string) => Number(unread.get(k)?.unread ?? 0);
  const last = (k: string) => unread.get(k)?.last_at ?? null;
  const orgs = new Set(rows.filter((m) => m.org && m.role !== "tenant").map((m) => m.org!));
  for (const k of unread.keys()) if (k.startsWith("org:") && k !== "org:rls-probe") orgs.add(k.slice(4));
  const groups: ChannelItem[] = [...orgs].map((org) => {
    const key = `org:${org}`;
    const n = rows.filter((m) => m.org === org && m.role !== "tenant").length;
    return { key, channel: { kind: "org", org }, title: orgLabel(org), subtitle: `Group · ${n} member${n === 1 ? "" : "s"}`, unread: count(key), lastAt: last(key) };
  });
  const dms: ChannelItem[] = rows.map((m) => {
    const key = `dm:${m.user_id}`;
    const role = ROLE_NAMES[m.role!];
    return { key, channel: { kind: "dm", member: m.user_id }, title: m.full_name || m.email, subtitle: m.org ? `${role} · ${orgLabel(m.org)}` : role, unread: count(key), lastAt: last(key) };
  });
  // Conversations with people who are no longer members stay readable.
  const known = new Set(dms.map((d) => d.key));
  const byId = new Map(members.map((m) => [m.user_id, m]));
  const former: ChannelItem[] = [...unread.keys()]
    .filter((k) => k.startsWith("dm:") && !known.has(k))
    .map((key) => {
      const id = key.slice(3);
      const who = byId.get(id);
      if (who && /@tillpayday\.local$/i.test(who.email)) return null;
      return { key, channel: { kind: "dm", member: id }, title: who?.full_name || who?.email || "Former member", subtitle: "Former member · read only", unread: count(key), lastAt: last(key), readOnly: true } as ChannelItem;
    })
    .filter((x): x is ChannelItem => x !== null);
  return [...groups.sort(byActivity), ...dms.sort(byActivity), ...former.sort(byActivity)];
}
