import { redirect } from "next/navigation";
import { isPortalRole, isRole, type Role } from "@/lib/roles";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/** The signed-in portal member (board, committee, tenant), or a redirect away. */
export async function portalSession() {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: roleRow } = await supabase.from("user_roles").select("role, org").eq("user_id", user.id).maybeSingle();
  const role: Role | null = isRole(roleRow?.role) ? roleRow.role : null;
  if (!isPortalRole(role)) redirect("/");
  return { supabase, user, role: role!, org: (roleRow?.org as string | null) ?? null };
}
