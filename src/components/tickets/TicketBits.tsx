import { CATEGORY_LABELS, TICKET_STATUS_LABELS, TICKET_STATUS_TONES, ago, type TicketCategory, type TicketStatus, type TicketUrgency } from "@/lib/tickets";
import type { Role } from "@/lib/roles";
import { MediaGallery } from "@/components/media/MediaGallery";
import { readAttachments } from "@/lib/media";

export function StatusChip({ status }: { status: TicketStatus }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TICKET_STATUS_TONES[status]}`}>{TICKET_STATUS_LABELS[status]}</span>;
}

export function MetaChips({ category, urgency, status }: { category: TicketCategory; urgency: TicketUrgency; status: TicketStatus }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusChip status={status} />
      <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300">{CATEGORY_LABELS[category]}</span>
      {urgency === "urgent" && <span className="rounded-full bg-red-500/20 px-2.5 py-0.5 text-xs font-bold text-red-300">Urgent</span>}
    </span>
  );
}

export interface CommentRow {
  id: string;
  author_id: string;
  author_name: string;
  author_role: Role;
  kind: "comment" | "status";
  body: string;
  created_at: string;
  attachments?: unknown;
}

/** The conversation. `meId` right-aligns your own messages like a chat. */
export function Thread({
  opener,
  comments,
  meId,
  now,
}: {
  opener: { author_name: string; author_id: string; body: string; created_at: string };
  comments: CommentRow[];
  meId: string;
  now: Date;
}) {
  const bubble = (mine: boolean) =>
    `max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${mine ? "ml-auto bg-emerald-500/15 text-slate-100" : "bg-slate-800 text-slate-100"}`;
  return (
    <ol className="space-y-3">
      {opener.body && (
        <li>
          <div className={bubble(opener.author_id === meId)}>{opener.body}</div>
          <p className={`mt-1 text-xs text-slate-400 ${opener.author_id === meId ? "text-right" : ""}`}>{`${opener.author_id === meId ? "You" : opener.author_name} · ${ago(opener.created_at, now)}`}</p>
        </li>
      )}
      {comments.map((c) =>
        c.kind === "status" ? (
          <li key={c.id} className="text-center text-xs text-slate-400">{`${c.body} · ${ago(c.created_at, now)}`}</li>
        ) : (
          <li key={c.id} className="space-y-1">
            {readAttachments(c.attachments).length > 0 && (
              <MediaGallery items={readAttachments(c.attachments)} align={c.author_id === meId ? "end" : "start"} />
            )}
            {c.body && <div className={bubble(c.author_id === meId)}>{c.body}</div>}
            <p className={`mt-1 text-xs text-slate-400 ${c.author_id === meId ? "text-right" : ""}`}>
              {`${c.author_id === meId ? "You" : c.author_role === "owner" ? `${c.author_name} (owner)` : c.author_name} · ${ago(c.created_at, now)}`}
            </p>
          </li>
        ),
      )}
    </ol>
  );
}
