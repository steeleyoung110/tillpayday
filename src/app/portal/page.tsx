import Link from "next/link";
import { PhoneAlerts } from "@/components/PhoneAlerts";
import { PortalFrame } from "@/components/tickets/PortalFrame";
import { pushConfigured } from "@/lib/pushServer";
import { MetaChips } from "@/components/tickets/TicketBits";
import { chatUnreadTotal } from "@/lib/chatData";
import { portalSession } from "@/lib/portalSession";
import { ROLE_LABELS } from "@/lib/roles";
import { OPEN_STATUSES, ago, type TicketRow } from "@/lib/tickets";

/**
 * The portal home for board, committee, and tenant accounts: their requests
 * (RLS decides which — a tenant's own; an association's shared list for its
 * board and committee) and a big button to open a new one.
 */
export default async function PortalPage() {
  const { supabase, user, role, org } = await portalSession();
  const { data } = await supabase
    .from("tickets")
    .select("id, title, category, urgency, status, author_name, created_by, last_activity_at, last_activity_by")
    .order("last_activity_at", { ascending: false })
    .limit(200);
  const chatUnread = await chatUnreadTotal(supabase);
  const tickets = (data ?? []) as Pick<TicketRow, "id" | "title" | "category" | "urgency" | "status" | "author_name" | "created_by" | "last_activity_at" | "last_activity_by">[];
  const open = tickets.filter((t) => OPEN_STATUSES.includes(t.status));
  const done = tickets.filter((t) => !OPEN_STATUSES.includes(t.status));
  const name = (user.user_metadata?.full_name as string | undefined) ?? null;
  const who = [ROLE_LABELS[role], org].filter(Boolean).join(" · ");
  const now = new Date();
  const shared = role !== "tenant";

  const list = (rows: typeof tickets) => (
    <ul className="space-y-2">
      {rows.map((t) => (
        <li key={t.id}>
          <Link href={`/portal/tickets/${t.id}`} className="block rounded-2xl border border-slate-800 bg-slate-900 p-4 transition hover:border-slate-600">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold text-white">{t.title}</p>
              {t.last_activity_by !== user.id && OPEN_STATUSES.includes(t.status) && (
                <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-gold-400" aria-label="New reply" />
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <MetaChips category={t.category} urgency={t.urgency} status={t.status} />
              <span className="text-xs text-slate-400">
                {shared ? `${t.created_by === user.id ? "You" : t.author_name} · ${ago(t.last_activity_at, now)}` : ago(t.last_activity_at, now)}
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <PortalFrame>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">{name ? `Hi, ${name.split(" ")[0]}` : "Welcome"}</h1>
          <p className="mt-1 text-sm text-slate-400">{`Signed in as ${who}`}</p>
        </div>

        <Link href="/portal/new" className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-4 text-base font-bold text-slate-950 transition hover:bg-emerald-400">
          <span aria-hidden>＋</span>
          {role === "tenant" ? "Report an issue or ask a question" : "Raise an item"}
        </Link>

        <Link href="/portal/chat" className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 transition hover:border-slate-600">
          <span className="text-2xl" aria-hidden>💬</span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-white">Messages</span>
            <span className="block text-sm text-slate-400">{shared && org ? "Your group chat and the owner" : "Chat with the owner"}</span>
          </span>
          {chatUnread > 0 && (
            <span className="rounded-full bg-gold-400 px-2 text-xs font-bold leading-5 text-slate-950" aria-label={`${chatUnread} unread`}>{chatUnread > 99 ? "99+" : chatUnread}</span>
          )}
        </Link>

        <PhoneAlerts
          publicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
          ready={pushConfigured()}
          what={shared ? "Get a buzz for new messages in your group chat, messages from the owner, and replies on your items." : "Get a buzz when the owner messages you or replies to a request."}
        />

        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">{shared ? `Open items${org ? ` · ${org}` : ""}` : "Your open requests"}</h2>
          {open.length ? list(open) : (
            <p className="rounded-2xl border border-dashed border-slate-700 p-5 text-center text-sm text-slate-400">
              {tickets.length ? "Nothing open right now." : role === "tenant" ? "No requests yet. Anything broken or on your mind? Tap the button above." : "No items yet. Raise the first one above."}
            </p>
          )}
        </section>

        {done.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Resolved &amp; closed</h2>
            {list(done)}
          </section>
        )}
      </div>
    </PortalFrame>
  );
}
