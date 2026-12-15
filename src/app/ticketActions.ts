"use server";

/**
 * Phase 13C — requests & issues. Every action runs with the caller's own
 * session, so RLS (migration 0048) decides what each person can see and do;
 * triggers stamp who opened or replied and their scope. Alerts go out after
 * the write and can never make it fail.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { appUrl } from "@/lib/appUrl";
import { sendEmail } from "@/lib/email";
import { describeAttachments, parseAttachments, ticketFolder } from "@/lib/media";
import { sendQueuedAlertsSoon } from "@/lib/pushServer";
import { createClient } from "@/lib/supabase/server";
import {
  buildAlert,
  isTestAddress,
  isTicketStatus,
  parseComment,
  parseTicket,
  statusChangeNote,
  type AlertEvent,
  type TicketRow,
  type TicketStatus,
} from "@/lib/tickets";

/** Where new requests and replies are announced. Same address as the legal page's contact. */
const OWNER_CONTACT = "steele.young110@gmail.com";
function ownerAlertAddress(): string {
  return process.env.LODGEBOOK_OWNER_EMAIL?.trim() || OWNER_CONTACT;
}

function str(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

async function baseUrl(): Promise<string> {
  const h = await headers();
  const origin = h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  return appUrl(origin);
}

async function alert(to: string | null | undefined, event: AlertEvent, path: string, actorEmail: string | null | undefined) {
  // Probe accounts never email anyone, in either direction.
  if (!to || isTestAddress(to) || isTestAddress(actorEmail)) return;
  const msg = buildAlert(event, `${await baseUrl()}${path}`);
  await sendEmail({ to, ...msg });
}

export type FormState = { error?: string; ok?: boolean; id?: string; uid?: string } | null;

// ---------------------------------------------------------------------------
// Portal: open a request, reply
// ---------------------------------------------------------------------------

export async function createTicket(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = parseTicket({
    title: formData.get("title"),
    body: formData.get("body"),
    category: formData.get("category"),
    urgency: formData.get("urgency"),
  });
  if (!parsed.ok) return { error: parsed.error };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data, error } = await supabase
    .from("tickets")
    .insert({ ...parsed.value, created_by: user.id })
    .select("*")
    .single<TicketRow>();
  if (error || !data) return { error: error?.message ?? "That didn't save — try again." };
  sendQueuedAlertsSoon();

  await alert(ownerAlertAddress(), { kind: "new_ticket", ticket: data }, `/tickets/${data.id}`, user.email);
  revalidatePath("/portal");
  // With photos to add, the form uploads them next and then navigates itself.
  if (formData.get("then") === "upload") return { ok: true, id: data.id, uid: user.id };
  redirect(`/portal/tickets/${data.id}?new=1`);
}

/** Reply from either side. The owner's replies email the requester; everyone else's email the owner. */
export async function addComment(_prev: FormState, formData: FormData): Promise<FormState> {
  const ticketId = str(formData, "ticket_id");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  let rawAtts: unknown = undefined;
  try {
    const j = formData.get("attachments");
    rawAtts = typeof j === "string" && j ? JSON.parse(j) : undefined;
  } catch {
    return { error: "Those photos didn't attach. Try again." };
  }
  const atts = parseAttachments(rawAtts, ticketFolder(ticketId, user.id));
  if (!atts.ok) return { error: atts.error };
  const rawBody = String(formData.get("body") ?? "").trim();
  const parsed = rawBody || !atts.value.length ? parseComment(rawBody) : ({ ok: true, value: "" } as const);
  if (!parsed.ok) return { error: parsed.error };

  const { data: ticket } = await supabase.from("tickets").select("id, title, created_by, status, created_at").eq("id", ticketId).maybeSingle();
  if (!ticket) return { error: "That request isn't available." };
  if (ticket.status === "closed") {
    const { data: owner } = await supabase.rpc("is_owner");
    if (owner !== true) return { error: "This request is closed. Open a new one if you need anything else." };
  }

  const { data: comment, error } = await supabase
    .from("ticket_comments")
    .insert({ ticket_id: ticketId, body: parsed.value, attachments: atts.value, author_id: user.id })
    .select("author_name, author_role")
    .single();
  if (error || !comment) return { error: error?.message ?? "That didn't send — try again." };
  sendQueuedAlertsSoon();

  const pics = describeAttachments(atts.value);
  const event: AlertEvent = {
    kind: "comment",
    ticket: { id: ticket.id, title: ticket.title },
    author: comment.author_name,
    body: [parsed.value, pics && `(added ${pics})`].filter(Boolean).join(" "),
  };
  // Photos sent with a brand-new request already came with its "new request" email.
  const withNewRequest = !parsed.value && ticket.created_by === user.id && Date.now() - Date.parse(ticket.created_at) < 10 * 60_000;
  if (withNewRequest) {
    // no second email
  } else if (comment.author_role === "owner") {
    if (ticket.created_by !== user.id) {
      await alert(await memberEmail(supabase, ticket.created_by), event, `/portal/tickets/${ticket.id}`, user.email);
    }
  } else {
    await alert(ownerAlertAddress(), event, `/tickets/${ticket.id}`, user.email);
  }

  revalidatePath(`/portal/tickets/${ticketId}`);
  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  return { ok: true };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Owner only: a member's email via owner_members (RLS-guarded RPC). */
async function memberEmail(supabase: Supabase, userId: string): Promise<string | null> {
  const { data } = await supabase.rpc("owner_members");
  const m = (data as { user_id: string; email: string }[] | null)?.find((r) => r.user_id === userId);
  return m?.email ?? null;
}

// ---------------------------------------------------------------------------
// Owner: status changes with undo
// ---------------------------------------------------------------------------

async function requireOwner() {
  const supabase = await createClient();
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) throw new Error("Only the owner can change a request's status.");
  return supabase;
}

export interface StatusRecipe {
  id: string;
  previous: TicketStatus;
  commentId: string | null;
}

export async function setTicketStatus(formData: FormData): Promise<StatusRecipe | null> {
  const supabase = await requireOwner();
  const id = str(formData, "id");
  const status = str(formData, "status");
  if (!id || !isTicketStatus(status)) return null;

  const { data: before } = await supabase.from("tickets").select("id, title, status, created_by").eq("id", id).maybeSingle();
  if (!before || before.status === status) return null;

  const { error } = await supabase.from("tickets").update({ status, owner_seen_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
  const { data: note } = await supabase
    .from("ticket_comments")
    .insert({ ticket_id: id, kind: "status", body: statusChangeNote(status) })
    .select("id")
    .single();
  sendQueuedAlertsSoon();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (before.created_by !== user?.id) {
    await alert(await memberEmail(supabase, before.created_by), { kind: "status", ticket: before, status }, `/portal/tickets/${id}`, user?.email);
  }

  revalidatePath("/tickets");
  revalidatePath(`/tickets/${id}`);
  revalidatePath(`/portal/tickets/${id}`);
  return { id, previous: before.status as TicketStatus, commentId: note?.id ?? null };
}

/** Undo for setTicketStatus: restore the status and drop the "Marked …" line. No email. */
export async function undoTicketStatus(formData: FormData) {
  const supabase = await requireOwner();
  const r = JSON.parse(str(formData, "payload")) as StatusRecipe;
  if (!r?.id || !isTicketStatus(r.previous)) return;
  await supabase.from("tickets").update({ status: r.previous }).eq("id", r.id);
  if (r.commentId) await supabase.from("ticket_comments").delete().eq("id", r.commentId).eq("kind", "status");
  revalidatePath("/tickets");
  revalidatePath(`/tickets/${r.id}`);
  revalidatePath(`/portal/tickets/${r.id}`);
}
