"use server";

/**
 * Auth actions. Everything else the app does lives in propertyActions.ts —
 * the budget-era actions left with the budget.
 */

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { appUrl } from "@/lib/appUrl";
import { homeFor, isRole } from "@/lib/roles";

function str(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

export async function signIn(formData: FormData) {
  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword({
    email: str(formData, "email"),
    password: String(formData.get("password") ?? ""),
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  // Straight to their own home: the portal for board/committee/tenant.
  const { data: roleRow } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", signedIn.user.id)
    .maybeSingle();
  redirect(homeFor(isRole(roleRow?.role) ? roleRow.role : null));
}

export async function signInWithGoogle() {
  const supabase = await createClient();
  const h = await headers();
  const origin =
    h.get("origin") ??
    `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${appUrl(origin)}/auth/callback` },
  });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect(data.url);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
