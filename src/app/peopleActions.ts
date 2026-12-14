"use server";

/**
 * Phase 13B — the owner's People page and the invite-only front door.
 *
 * Adding a member creates a one-time invite, then asks Supabase to create
 * the account with it. The database gate (0046) checks the invite and
 * assigns the role atomically; Supabase emails the person a link that signs
 * them in on /welcome, where they choose their password. Every owner write
 * also goes through RLS: these actions run with the owner's own session.
 */

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient as createSupabaseJs } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { appUrl } from "@/lib/appUrl";
import { hashInviteCode, newInviteCode } from "@/lib/inviteCode";
import { normalizeEmail, parseInvite } from "@/lib/roles";

function str(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

async function baseUrl(): Promise<string> {
  const h = await headers();
  const origin =
    h.get("origin") ??
    `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  return appUrl(origin);
}

/**
 * A client with no cookies and no stored session: signing someone else up
 * must never touch the owner's own session.
 */
function sessionless() {
  return createSupabaseJs(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Supabase's email errors, in words the owner can act on. */
function emailProblem(e: { status?: number; message: string }): string {
  if (e.status === 429 || /rate limit/i.test(e.message)) {
    return "Supabase's email limit was hit — try again in an hour, or connect your own email provider in Supabase (Authentication → Emails → SMTP).";
  }
  if (/sending|smtp|email address not authorized/i.test(e.message) || e.status === 500) {
    return "Supabase couldn't send the setup email. Its built-in sender only reaches your Supabase team's addresses — connect an email provider in Supabase (Authentication → Emails → SMTP) to email anyone.";
  }
  return e.message;
}

async function requireOwner() {
  const supabase = await createClient();
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) throw new Error("Only the owner can manage members.");
  return supabase;
}

// ---------------------------------------------------------------------------
// Add a member
// ---------------------------------------------------------------------------

export interface AddMemberState {
  ok?: boolean;
  message?: string;
  error?: string;
}

export async function addMember(_prev: AddMemberState, formData: FormData): Promise<AddMemberState> {
  const parsed = parseInvite({
    email: str(formData, "email"),
    role: str(formData, "role"),
    org: str(formData, "org"),
    leaseId: str(formData, "lease_id"),
  });
  if (!parsed.ok) return { error: parsed.error };
  const inv = parsed.value;
  const name = str(formData, "name").slice(0, 80);
  const requestId = str(formData, "request_id") || null;

  let supabase;
  try {
    supabase = await requireOwner();
  } catch (e) {
    return { error: (e as Error).message };
  }

  // Someone who already has an account can't be signed up again (Supabase
  // would quietly do nothing). Point the owner at the list instead.
  const { data: members } = await supabase.rpc("owner_members");
  const existing = (members as { email: string }[] | null)?.find(
    (m) => normalizeEmail(m.email ?? "") === inv.email,
  );
  if (existing) {
    return { error: `${inv.email} already has a Lodgebook account — find them in the list below.` };
  }

  // The lease picked must still be one of the owner's (RLS returns nothing
  // otherwise); its unit rides along so 13C can scope by unit too.
  let unitId: string | null = null;
  if (inv.leaseId) {
    const { data: lease } = await supabase.from("leases").select("unit_id").eq("id", inv.leaseId).maybeSingle();
    if (!lease) return { error: "That lease wasn't found." };
    unitId = (lease as { unit_id: string | null }).unit_id;
  }

  const code = newInviteCode();
  const { data: invite, error: invErr } = await supabase
    .from("invites")
    .insert({
      email: inv.email,
      role: inv.role,
      org: inv.org,
      lease_id: inv.leaseId,
      unit_id: unitId,
      token_hash: hashInviteCode(code),
      request_id: requestId,
    })
    .select("id")
    .single();
  if (invErr || !invite) return { error: `Couldn't create the invite: ${invErr?.message ?? "unknown error"}` };

  // A throwaway password nobody ever sees; they choose their own on /welcome.
  const { error } = await sessionless().auth.signUp({
    email: inv.email,
    password: newInviteCode() + newInviteCode(),
    options: {
      data: { invite_code: code, ...(name ? { full_name: name } : {}) },
      emailRedirectTo: `${await baseUrl()}/welcome`,
    },
  });

  if (error) {
    // Don't leave a live invite lying around for a sign-up that failed.
    await supabase.from("invites").update({ revoked_at: new Date().toISOString() }).eq("id", (invite as { id: string }).id);
    return { error: emailProblem(error) };
  }

  if (requestId) {
    await supabase.from("access_requests").update({ status: "invited", updated_at: new Date().toISOString() }).eq("id", requestId);
  }
  revalidatePath("/people");
  return { ok: true, message: `Added ${inv.email}. They'll get an email to set their password.` };
}

// ---------------------------------------------------------------------------
// Member actions (each returns an undo recipe for InstantAction)
// ---------------------------------------------------------------------------

export async function resendSetupEmail(email: string): Promise<{ ok: boolean; message: string }> {
  try {
    await requireOwner();
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  const clean = normalizeEmail(email);
  if (!clean) return { ok: false, message: "No email to send to." };
  const { error } = await sessionless().auth.resend({
    type: "signup",
    email: clean,
    options: { emailRedirectTo: `${await baseUrl()}/welcome` },
  });
  if (error) return { ok: false, message: emailProblem(error) };
  return { ok: true, message: `Setup email re-sent to ${clean}.` };
}

export async function removeMember(formData: FormData) {
  const supabase = await requireOwner();
  const userId = str(formData, "user_id");
  if (!userId) return null;
  const { data } = await supabase
    .from("user_roles")
    .update({ disabled_at: new Date().toISOString() })
    .eq("user_id", userId)
    .neq("role", "owner")
    .select("user_id");
  revalidatePath("/people");
  return data && data.length ? { user_id: userId } : null;
}

export async function restoreMember(formData: FormData) {
  const supabase = await requireOwner();
  let userId = str(formData, "user_id");
  const payload = str(formData, "payload");
  if (payload) userId = (JSON.parse(payload) as { user_id?: string }).user_id ?? "";
  if (!userId) return null;
  await supabase.from("user_roles").update({ disabled_at: null }).eq("user_id", userId).neq("role", "owner");
  revalidatePath("/people");
  return { user_id: userId };
}

/** Undo for restoreMember. */
export async function undoRestoreMember(formData: FormData) {
  const fd = new FormData();
  fd.append("user_id", (JSON.parse(str(formData, "payload")) as { user_id: string }).user_id);
  return removeMember(fd);
}

export async function dismissRequest(formData: FormData) {
  const supabase = await requireOwner();
  const id = str(formData, "id");
  if (!id) return null;
  await supabase.from("access_requests").update({ status: "dismissed", updated_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/people");
  return { id };
}

export async function undoDismissRequest(formData: FormData) {
  const supabase = await requireOwner();
  const { id } = JSON.parse(str(formData, "payload")) as { id: string };
  await supabase.from("access_requests").update({ status: "pending", updated_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/people");
}

// ---------------------------------------------------------------------------
// Public: request access, set password, reset password
// ---------------------------------------------------------------------------

export async function requestAccess(formData: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("request_access", {
    p_email: str(formData, "email"),
    p_name: str(formData, "name"),
    p_note: str(formData, "note"),
  });
  if (error) redirect(`/request-access?error=${encodeURIComponent(error.message)}`);
  redirect("/request-access?sent=1");
}

export async function sendPasswordReset(formData: FormData) {
  const email = normalizeEmail(str(formData, "email"));
  if (email) {
    // Same answer whether or not the account exists.
    await sessionless().auth.resetPasswordForEmail(email, { redirectTo: `${await baseUrl()}/welcome` });
  }
  redirect(`/login?message=${encodeURIComponent("If that email has an account, a link to set a new password is on its way.")}`);
}
