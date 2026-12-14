import { channelKey, orgLabel, type Channel, type ChatMessage, type UnreadRow } from "@/lib/chat";
import { createClient } from "@/lib/supabase/server";

const COLUMNS = "id, org, dm_member, author_id, author_name, author_role, body, created_at";

export interface ChannelItem {
  key: string;
  channel: Channel;
  title: string;
  subtitle: string;
  unread: number;
  lastAt: string | null;
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function unreadMap(supabase: Supabase): Promise<Map<string, UnreadRow>> {
  const { data } = await supabase.rpc("chat_unread");
  return new Map(((data ?? []) as UnreadRow[]).map((r) => [r.channel, { ...r, unread: Number(r.unread) }]));
}

const byActivity = (a: ChannelItem, b: ChannelItem) =>
  b.unread - a.unread || Date.parse(b.lastAt ?? "1970-01-01") - Date.parse(a.lastAt ?? "1970-01-01") || a.title.localeCompare(b.title);

/** The owner's conversations: every association group, and a DM per active member. */
export async function ownerChannels(supabase: Supabase): Promise<ChannelItem[]> {
  const [{ data: members }, unread] = await Promise.all([supabase.rpc("owner_members"), unreadMap(supabase)]);
  const rows = ((members ?? []) as { user_id: string; email: string; full_name: string | null; role: string; org: string | null; disabled_at: string | null }[]).filter(
    (m) => m.role !== "owner" && !m.disabled_at && !/@tillpayday\.local$/i.test(m.email),
  );
  const orgs = new Set(rows.filter((m) => m.org && (m.role === "board" || m.role === "committee")).map((m) => m.org!));
  for (const k of unread.keys()) if (k.startsWith("org:") && k !== "org:rls-probe") orgs.add(k.slice(4));
  const groups: ChannelItem[] = [...orgs].map((org) => {
    const key = `org:${org}`;
    const n = rows.filter((m) => m.org === org).length;
    return { key, channel: { kind: "org", org }, title: orgLabel(org), subtitle: `Group · ${n} member${n === 1 ? "" : "s"}`, unread: unread.get(key)?.unread ?? 0, lastAt: unread.get(key)?.last_at ?? null };
  });
  const dms: ChannelItem[] = rows.map((m) => {
    const key = `dm:${m.user_id}`;
    const role = m.role.charAt(0).toUpperCase() + m.role.slice(1);
    return {
      key,
      channel: { kind: "dm", member: m.user_id },
      title: m.full_name || m.email,
      subtitle: m.org ? `${role} · ${orgLabel(m.org)}` : role,
      unread: unread.get(key)?.unread ?? 0,
      lastAt: unread.get(key)?.last_at ?? null,
    };
  });
  return [...groups.sort(byActivity), ...dms.sort(byActivity)];
}

/** A member's conversations: their association's group (board/committee) and their DM with the owner. */
export async function memberChannels(supabase: Supabase, userId: string, role: string, org: string | null): Promise<ChannelItem[]> {
  const unread = await unreadMap(supabase);
  const out: ChannelItem[] = [];
  if (org && (role === "board" || role === "committee")) {
    const key = `org:${org}`;
    out.push({ key, channel: { kind: "org", org }, title: orgLabel(org), subtitle: "Group chat", unread: unread.get(key)?.unread ?? 0, lastAt: unread.get(key)?.last_at ?? null });
  }
  const dm: Channel = { kind: "dm", member: userId };
  const key = channelKey(dm);
  out.push({ key, channel: dm, title: "Owner", subtitle: "Private message", unread: unread.get(key)?.unread ?? 0, lastAt: unread.get(key)?.last_at ?? null });
  return out;
}

export async function recentMessages(supabase: Supabase, c: Channel, limit = 150): Promise<ChatMessage[]> {
  let q = supabase.from("chat_messages").select(COLUMNS).order("created_at", { ascending: false }).limit(limit);
  q = c.kind === "org" ? q.eq("org", c.org) : q.eq("dm_member", c.member);
  const { data } = await q;
  return ((data ?? []) as ChatMessage[]).reverse();
}

/** Total unread for nav badges. Zero on any error (e.g. before migration). */
export async function chatUnreadTotal(supabase: Supabase): Promise<number> {
  try {
    const m = await unreadMap(supabase);
    let n = 0;
    for (const [k, r] of m) if (k !== "org:rls-probe") n += r.unread;
    return n;
  } catch {
    return 0;
  }
}
