import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/AppShellServer";
import { InstantAction } from "@/components/InstantAction";
import { CommentForm } from "@/components/tickets/CommentForm";
import { MetaChips, Thread, type CommentRow } from "@/components/tickets/TicketBits";
import { setTicketStatus, undoTicketStatus } from "@/app/ticketActions";
import { createClient } from "@/lib/supabase/server";
import { TICKET_STATUSES, TICKET_STATUS_LABELS, ago, fromLabel, type TicketRow } from "@/lib/tickets";

type Row = TicketRow & { units: { label: string; properties: { id: string; name: string } | null } | null };

export default async function OwnerTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: isOwner } = await supabase.rpc("is_owner");
  if (isOwner !== true) redirect("/");

  const { data: ticket } = await supabase.from("tickets").select("*, units(label, properties(id, name))").eq("id", id).maybeSingle<Row>();
  if (!ticket) notFound();
  const { data: comments } = await supabase
    .from("ticket_comments")
    .select("id, author_id, author_name, author_role, kind, body, created_at, attachments")
    .eq("ticket_id", id)
    .order("created_at", { ascending: true });

  // Opening it is reading it: clears the unread badge.
  await supabase.from("tickets").update({ owner_seen_at: new Date().toISOString() }).eq("id", id);

  const now = new Date();
  return (
    <AppShell active="requests">
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6">
        <Link href="/tickets" className="text-sm text-slate-400 hover:text-white">← All requests</Link>
        <div>
          <h1 className="text-2xl font-bold text-white">{ticket.title}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {`${fromLabel(ticket)} · opened ${ago(ticket.created_at, now)}`}
            {ticket.units?.properties && (
              <>
                {" · "}
                <Link href={`/properties/${ticket.units.properties.id}`} className="text-teal-300 hover:text-teal-200">
                  {`${ticket.units.properties.name} · ${ticket.units.label}`}
                </Link>
              </>
            )}
          </p>
          <div className="mt-2">
            <MetaChips category={ticket.category} urgency={ticket.urgency} status={ticket.status} />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
          <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Set status</p>
          <div className="flex flex-wrap gap-2">
            {TICKET_STATUSES.map((s) =>
              s === ticket.status ? (
                <span key={s} className="rounded-lg border border-gold-400/60 bg-gold-400/15 px-3 py-1.5 text-sm font-semibold text-gold-300" aria-current="true">
                  {TICKET_STATUS_LABELS[s]}
                </span>
              ) : (
                <InstantAction
                  key={s}
                  action={setTicketStatus}
                  undoAction={undoTicketStatus}
                  values={{ id: ticket.id, status: s }}
                  message={`Marked ${TICKET_STATUS_LABELS[s].toLowerCase()}`}
                  undoneMessage="Status put back 👍"
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
                >
                  {TICKET_STATUS_LABELS[s]}
                </InstantAction>
              ),
            )}
          </div>
        </div>

        <Thread
          opener={{ author_name: ticket.author_name, author_id: ticket.created_by, body: ticket.body, created_at: ticket.created_at }}
          comments={(comments ?? []) as CommentRow[]}
          meId={user.id}
          now={now}
        />
        <CommentForm ticketId={ticket.id} meId={user.id} placeholder={`Reply to ${ticket.author_name.split(" ")[0]}… (they'll get an email)`} />
      </div>
    </AppShell>
  );
}
