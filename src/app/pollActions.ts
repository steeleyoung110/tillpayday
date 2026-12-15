"use server";

/**
 * Polls in group chats (0051). Every call runs as the signed-in person; the
 * database functions check that they can read the group, and keep anonymous
 * votes unlinkable from the voter.
 */

import { parseChannel, type ChatMessage } from "@/lib/chat";
import { parsePollDraft, type Poll, type PollResult } from "@/lib/polls";
import { sendQueuedAlertsSoon } from "@/lib/pushServer";
import { createClient } from "@/lib/supabase/server";

const MSG_COLUMNS = "id, org, dm_member, author_id, author_name, author_role, body, created_at, attachments";
const POLL_COLUMNS = "id, message_id, org, question, options, anonymous, created_by, created_at, closed_at, changed_at";

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const friendly = (msg: string | undefined) => (msg ? msg.replace(/^.*?ERROR:\s*/, "") : "That didn't work. Try again.");

export async function createPoll(key: string, raw: { question: unknown; options: unknown; anonymous: unknown }): Promise<Result<{ message: ChatMessage; poll: Poll }>> {
  const channel = parseChannel(key);
  if (!channel || channel.kind !== "org") return { ok: false, error: "Polls can only go in a group chat." };
  const draft = parsePollDraft(raw);
  if (!draft.ok) return draft;

  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("chat_create_poll", {
    p_org: channel.org,
    p_question: draft.value.question,
    p_options: draft.value.options,
    p_anonymous: draft.value.anonymous,
  });
  if (error || !id) return { ok: false, error: friendly(error?.message) };
  sendQueuedAlertsSoon();

  const { data: poll } = await supabase.from("chat_polls").select(POLL_COLUMNS).eq("id", id).single<Poll>();
  if (!poll) return { ok: false, error: "The poll was made but couldn't be loaded. Refresh the page." };
  const { data: message } = await supabase.from("chat_messages").select(MSG_COLUMNS).eq("id", poll.message_id).single<ChatMessage>();
  if (!message) return { ok: false, error: "The poll was made but couldn't be loaded. Refresh the page." };

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) await supabase.from("chat_reads").upsert({ user_id: user.id, channel: key, last_read_at: new Date().toISOString() });
  return { ok: true, value: { message, poll } };
}

export async function vote(pollId: string, choice: number): Promise<Result<null>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_vote", { p_poll: pollId, p_choice: choice });
  return error ? { ok: false, error: friendly(error.message) } : { ok: true, value: null };
}

/** Undo for a named vote. */
export async function unvote(pollId: string): Promise<Result<null>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_unvote", { p_poll: pollId });
  return error ? { ok: false, error: friendly(error.message) } : { ok: true, value: null };
}

export async function closePoll(pollId: string, closed: boolean): Promise<Result<null>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("chat_close_poll", { p_poll: pollId, p_closed: closed });
  return error ? { ok: false, error: friendly(error.message) } : { ok: true, value: null };
}

/** Polls attached to these chat messages, with their current results. */
export async function pollsFor(messageIds: string[]): Promise<{ polls: Poll[]; results: PollResult[] }> {
  const ids = messageIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 300);
  if (!ids.length) return { polls: [], results: [] };
  const supabase = await createClient();
  const { data: polls } = await supabase.from("chat_polls").select(POLL_COLUMNS).in("message_id", ids);
  const list = (polls ?? []) as Poll[];
  if (!list.length) return { polls: [], results: [] };
  const { data: results } = await supabase.rpc("chat_poll_results", { p_polls: list.map((p) => p.id) });
  return { polls: list, results: (results ?? []) as PollResult[] };
}
