import { redirect } from "next/navigation";
import { signOut } from "@/app/actions";
import { LegalFooter } from "@/components/LegalFooter";
import { Wordmark } from "@/components/Wordmark";
import { ROLE_LABELS, isPortalRole, isRole } from "@/lib/roles";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * The portal: where board, committee, and tenant accounts live. Its own
 * minimal layout — no owner navigation, no owner data. Tickets arrive in 13C.
 */
export default async function PortalPage() {
  if (!isSupabaseConfigured()) redirect("/login");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: roleRow } = await supabase
    .from("user_roles")
    .select("role, org")
    .eq("user_id", user.id)
    .maybeSingle();
  const role = isRole(roleRow?.role) ? roleRow.role : null;
  if (!isPortalRole(role)) redirect("/");

  const name = (user.user_metadata?.full_name as string | undefined) ?? null;
  const who = [ROLE_LABELS[role!], roleRow?.org].filter(Boolean).join(" · ");

  return (
    <main className="flex min-h-screen flex-col bg-slate-950">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <Wordmark className="text-lg" />
        <form action={signOut}>
          <button type="submit" className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-300 transition hover:border-slate-500">
            Sign out
          </button>
        </form>
      </header>

      <div className="mx-auto w-full max-w-md flex-1 space-y-4 px-4 pt-6">
        <div>
          <h1 className="text-2xl font-bold text-white">{name ? `Hi, ${name.split(" ")[0]}` : "Welcome"}</h1>
          <p className="mt-1 text-sm text-slate-400">{`Signed in as ${who}`}</p>
        </div>

        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h2 className="font-semibold text-white">Requests &amp; issues</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            {role === "tenant"
              ? "Soon you'll be able to report maintenance issues and ask questions here, and follow every reply."
              : "Soon you'll be able to raise and follow your association's maintenance items, financial questions, and ideas here."}
          </p>
          <p className="mt-3 text-xs text-slate-400">Coming in the next update.</p>
        </section>
      </div>
      <LegalFooter />
    </main>
  );
}
