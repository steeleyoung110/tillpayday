"use server";

/**
 * Chat (13D). Every call runs as the signed-in person; RLS (0049) decides
 * which conversations they can read and post in, and triggers stamp the
 * author. Direct messages email the other side after a quiet spell; group
 * chats never email.
 */

import { headers } from "next/headers";
import { appUrl } from "@/lib/appUrl";
import { MESSAGE_MAX, channelColumns, channelKey, parseChannel, type ChatMessage } from "@/lib/chat";
import { sendEmail } from "@/lib/email";
import { MEDIA_BUCKET, chatFolder, describeAttachments, parseAttachments, readAttachments } from "@/lib/media";
import { sendQueuedAlertsSoon } from "@/lib/pushServer";
import { createClient } from "@/lib/supabase/server";
import { isTestAddress } from "@/lib/tickets";

const COLUMNS = "id, org, dm_member, author_id, author_name, author_role, body, created_at, attachments";
const OWNER_CONTACT = "steele.young110@gmail.com";
const QUIET_MS = 30 * 60_000;

export type SendResult = { ok: true; message: ChatMessage } | { ok: false; error: string };

export async function sendMessage(key: string, raw: string, rawAttachments?: unknown): Promise<SendResult> {
  const channel = parseChannel(key);
  if (!channel) return { ok: false, error: "That conversation doesn't exist." };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "You're signed out. Sign in again to send." };

  const atts = parseAttachments(rawAttachments, chatFolder(channel, user.id));
  if (!atts.ok) return atts;
  const body = typeof raw === "string" ? raw.trim() : "";
  if (!body && !atts.value.length) return { ok: false, error: "Write a message or add a photo first." };
  if (body.length > MESSAGE_MAX) return { ok: false, error: `Messages can be up to ${MESSAGE_MAX} characters.` };

  // Last message before this one, for the quiet-spell email rule.
  const cols = channelColumns(channel);
  let prevQ = supabase.from("chat_messages").select("author_id, created_at").order("created_at", { ascending: false }).limit(1);
  prevQ = cols.org ? prevQ.eq("org", cols.org) : prevQ.eq("dm_member", cols.dm_member!);
  const { data: prev } = await prevQ;

  const { data, error } = await supabase
    .from("chat_messages")
    .insert({ ...cols, body, attachments: atts.value, author_id: user.id })
    .select(COLUMNS)
    .single<ChatMessage>();
  if (error || !data) return { ok: false, error: error?.message ?? "That didn't send. Try again." };
  sendQueuedAlertsSoon();

  // Sending is reading: your own conversation isn't unread to you.
  await supabase.from("chat_reads").upsert({ user_id: user.id, channel: key, last_read_at: new Date().toISOString() });

  if (channel.kind === "dm") {
    const last = prev?.[0];
    const quiet = !last || last.author_id !== user.id || Date.parse(data.created_at) - Date.parse(last.created_at) > QUIET_MS;
    if (quiet) await notifyDm(supabase, data, user.email ?? null);
  }
  return { ok: true, message: data };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function notifyDm(supabase: Supabase, m: ChatMessage, actorEmail: string | null) {
  if (isTestAddress(actorEmail)) return;
  const toOwner = m.author_role !== "owner";
  let to: string | null = null;
  if (toOwner) {
    to = process.env.LODGEBOOK_OWNER_EMAIL?.trim() || OWNER_CONTACT;
  } else {
    const { data } = await supabase.rpc("owner_members");
    to = (data as { user_id: string; email: string }[] | null)?.find((r) => r.user_id === m.dm_member)?.email ?? null;
  }
  if (!to || isTestAddress(to)) return;
  const h = await headers();
  const base = appUrl(h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`);
  const link = toOwner ? `${base}/chat?c=dm:${m.dm_member}` : `${base}/portal/chat?c=dm:${m.dm_member}`;
  const pics = describeAttachments(readAttachments(m.attachments));
  const text = [m.body, pics && `(sent ${pics})`].filter(Boolean).join(" ");
  const preview = text.length > 400 ? `${text.slice(0, 399)}…` : text;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  await sendEmail({
    to,
    subject: `New message from ${m.author_name}`,
    text: `${m.author_name} sent you a message on Lodgebook:\n\n${preview}\n\nReply: ${link}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#123F3C;max-width:520px"><p><strong>${esc(m.author_name)}</strong> sent you a message on Lodgebook:</p><blockquote style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #E4A93C;background:#F4EEE1;white-space:pre-wrap">${esc(preview)}</blockquote><p><a href="${esc(link)}" style="background:#123F3C;color:#F4EEE1;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Reply in Lodgebook</a></p></div>`,
  });
}

/** Undo for a just-sent message (authors delete their own; the owner any). */
export async function deleteMessage(id: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.from("chat_messages").delete().eq("id", id).select("id, attachments");
  if (!data?.length) return false;
  const paths = readAttachments(data[0].attachments).map((a) => a.path);
  if (paths.length) await supabase.storage.from(MEDIA_BUCKET).remove(paths);
  return true;
}

export async function markRead(key: string): Promise<void> {
  const channel = parseChannel(key);
  if (!channel) return;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  await supabase.from("chat_reads").upsert({ user_id: user.id, channel: channelKey(channel), last_read_at: new Date().toISOString() });
}

/** Polling fallback for when the live connection drops: messages after `since`. */
export async function fetchSince(key: string, since: string | null): Promise<ChatMessage[]> {
  const channel = parseChannel(key);
  if (!channel) return [];
  const supabase = await createClient();
  const cols = channelColumns(channel);
  let q = supabase.from("chat_messages").select(COLUMNS).order("created_at", { ascending: true }).limit(200);
  q = cols.org ? q.eq("org", cols.org) : q.eq("dm_member", cols.dm_member!);
  if (since) q = q.gt("created_at", since);
  const { data } = await q;
  return (data ?? []) as ChatMessage[];
}
