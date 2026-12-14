"use client";

import { useActionState, useEffect, useRef } from "react";
import { addComment, type FormState } from "@/app/ticketActions";
import { BODY_MAX } from "@/lib/tickets";

/** Reply box under a thread. Clears itself after a reply lands. */
export function CommentForm({ ticketId, placeholder = "Write a reply…" }: { ticketId: string; placeholder?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addComment, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  return (
    <form ref={ref} action={action} className="space-y-2">
      <input type="hidden" name="ticket_id" value={ticketId} />
      <label htmlFor={`reply-${ticketId}`} className="sr-only">Reply</label>
      <textarea
        id={`reply-${ticketId}`}
        name="body"
        rows={3}
        required
        maxLength={BODY_MAX}
        placeholder={placeholder}
        className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-base text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
      />
      {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
      <div className="flex justify-end">
        <button type="submit" disabled={pending} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60">
          {pending ? "Sending…" : "Send reply"}
        </button>
      </div>
    </form>
  );
}
