"use server";

/**
 * Deadline tracker (0052). Runs as the signed-in person; RLS keeps every
 * read and write to their own rows (and their own properties).
 */

import { revalidatePath } from "next/cache";
import { todayIn } from "@/lib/ops/board";
import { isISODate, nextDue, parseDeadline, type Deadline } from "@/lib/deadlines";
import { createClient } from "@/lib/supabase/server";

export type DeadlineFormState = { ok: boolean; error: string | null; at: number };

const COLS = "id, property_id, title, category, due_date, repeat, remind_days, notes, done_at, last_done_on, created_at";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refresh() {
  revalidatePath("/deadlines");
  revalidatePath("/");
}

const id = (fd: FormData) => {
  const v = fd.get("id");
  return typeof v === "string" && UUID_RE.test(v) ? v : null;
};

/** Add (no id) or edit (id) a deadline. */
export async function saveDeadline(_prev: DeadlineFormState, fd: FormData): Promise<DeadlineFormState> {
  const parsed = parseDeadline(Object.fromEntries(fd.entries()));
  if (!parsed.ok) return { ok: false, error: parsed.error, at: Date.now() };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "You're signed out. Sign in again.", at: Date.now() };

  const editing = id(fd);
  const { error } = editing
    ? await supabase.from("deadlines").update(parsed.value).eq("id", editing).select("id").single()
    : await supabase.from("deadlines").insert(parsed.value).select("id").single();
  if (error) return { ok: false, error: error.message.includes("row-level security") ? "That property isn't one of yours." : "That didn't save. Try again.", at: Date.now() };
  refresh();
  return { ok: true, error: null, at: Date.now() };
}

type Restore = Pick<Deadline, "id" | "due_date" | "done_at" | "last_done_on">;

/** Done: one-offs are ticked off; repeating ones move to their next date. Returns the undo recipe. */
export async function markDeadlineDone(fd: FormData): Promise<Restore | null> {
  const key = id(fd);
  if (!key) return null;
  const supabase = await createClient();
  const { data: d } = await supabase.from("deadlines").select(COLS).eq("id", key).single<Deadline>();
  if (!d || d.done_at) return null;
  const today = todayIn();
  const patch = d.repeat === "none" ? { done_at: new Date().toISOString(), last_done_on: today } : { due_date: nextDue(d.due_date, d.repeat), last_done_on: today };
  const { error } = await supabase.from("deadlines").update(patch).eq("id", key);
  if (error) return null;
  refresh();
  return { id: d.id, due_date: d.due_date, done_at: d.done_at, last_done_on: d.last_done_on };
}

/** Put a one-off back on the list. Returns the undo recipe. */
export async function reopenDeadline(fd: FormData): Promise<Restore | null> {
  const key = id(fd);
  if (!key) return null;
  const supabase = await createClient();
  const { data: d } = await supabase.from("deadlines").select(COLS).eq("id", key).single<Deadline>();
  if (!d?.done_at) return null;
  const { error } = await supabase.from("deadlines").update({ done_at: null }).eq("id", key);
  if (error) return null;
  refresh();
  return { id: d.id, due_date: d.due_date, done_at: d.done_at, last_done_on: d.last_done_on };
}

/** Undo for done / reopen. */
export async function restoreDeadline(fd: FormData): Promise<void> {
  let r: Partial<Restore> = {};
  try {
    r = JSON.parse(String(fd.get("payload") ?? "{}"));
  } catch {
    return;
  }
  if (!r.id || !UUID_RE.test(r.id) || !r.due_date || !isISODate(r.due_date)) return;
  if (r.last_done_on && !isISODate(r.last_done_on)) return;
  if (r.done_at && Number.isNaN(Date.parse(r.done_at))) return;
  const supabase = await createClient();
  await supabase.from("deadlines").update({ due_date: r.due_date, done_at: r.done_at ?? null, last_done_on: r.last_done_on ?? null }).eq("id", r.id);
  refresh();
}

/** Delete; returns the row so Undo can put it back. */
export async function deleteDeadline(fd: FormData): Promise<Deadline | null> {
  const key = id(fd);
  if (!key) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("deadlines").delete().eq("id", key).select(COLS);
  refresh();
  return (data?.[0] as Deadline | undefined) ?? null;
}

export async function undoDeleteDeadline(fd: FormData): Promise<void> {
  let row: Partial<Deadline> = {};
  try {
    row = JSON.parse(String(fd.get("payload") ?? "{}"));
  } catch {
    return;
  }
  if (!row.id || !UUID_RE.test(row.id)) return;
  // Re-check every field; RLS stamps and checks ownership.
  const parsed = parseDeadline({ ...row, remind: (row.remind_days ?? []).slice().sort((a, b) => b - a).join("-"), notes: row.notes ?? "", property_id: row.property_id ?? "" });
  if (!parsed.ok) return;
  const supabase = await createClient();
  await supabase.from("deadlines").insert({
    ...parsed.value,
    id: row.id,
    done_at: row.repeat === "none" && row.done_at && !Number.isNaN(Date.parse(row.done_at)) ? row.done_at : null,
    last_done_on: row.last_done_on && isISODate(row.last_done_on) ? row.last_done_on : null,
    created_at: row.created_at && !Number.isNaN(Date.parse(row.created_at)) ? row.created_at : undefined,
  });
  refresh();
}
