import Link from "next/link";
import { notFound } from "next/navigation";
import { CommentForm } from "@/components/tickets/CommentForm";
import { PortalFrame } from "@/components/tickets/PortalFrame";
import { MetaChips, Thread, type CommentRow } from "@/components/tickets/TicketBits";
import { portalSession } from "@/lib/portalSession";
import type { TicketRow } from "@/lib/tickets";

export default async function PortalTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp, { supabase, user }] = await Promise.all([params, searchParams, portalSession()]);
  // RLS returns nothing for a ticket this person may not see: same 404 as a bad id.
  const { data: ticket } = await supabase.from("tickets").select("*").eq("id", id).maybeSingle<TicketRow>();
  if (!ticket) notFound();
  const { data: comments } = await supabase
    .from("ticket_comments")
    .select("id, author_id, author_name, author_role, kind, body, created_at, attachments")
    .eq("ticket_id", id)
    .order("created_at", { ascending: true });

  return (
    <PortalFrame>
      <Link href="/portal" className="text-sm text-slate-400 hover:text-white">← All requests</Link>
      {sp.new === "1" && (
        <p className="mt-3 rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-200">Sent. You&apos;ll get an email when there&apos;s a reply.</p>
      )}
      {sp.photos === "failed" && (
        <p role="alert" className="mt-3 rounded-xl bg-amber-500/15 px-4 py-3 text-sm text-amber-200">Your request was sent, but the photos didn&apos;t upload. Add them below with 📎.</p>
      )}
      <h1 className="mt-3 text-xl font-bold text-white">{ticket.title}</h1>
      <div className="mt-2">
        <MetaChips category={ticket.category} urgency={ticket.urgency} status={ticket.status} />
      </div>
      <div className="mt-6">
        <Thread
          opener={{ author_name: ticket.author_name, author_id: ticket.created_by, body: ticket.body, created_at: ticket.created_at }}
          comments={(comments ?? []) as CommentRow[]}
          meId={user.id}
          now={new Date()}
        />
      </div>
      <div className="mt-6">
        {ticket.status === "closed" ? (
          <p className="rounded-xl border border-slate-800 p-4 text-sm text-slate-400">This request is closed. If something else comes up, open a new one.</p>
        ) : (
          <CommentForm ticketId={ticket.id} meId={user.id} />
        )}
      </div>
    </PortalFrame>
  );
}
