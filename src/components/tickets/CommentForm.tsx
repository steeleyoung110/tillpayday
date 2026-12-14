"use client";

import { useRef, useState, useTransition } from "react";
import { addComment, type FormState } from "@/app/ticketActions";
import { AttachButton, PickedPreview, useMediaPicker } from "@/components/media/MediaPicker";
import { ticketFolder } from "@/lib/media";
import { BODY_MAX } from "@/lib/tickets";

/** Reply box under a thread, with photos/videos. Clears itself after a reply lands. */
export function CommentForm({ ticketId, meId, placeholder = "Write a reply…" }: { ticketId: string; meId: string; placeholder?: string }) {
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const [hasText, setHasText] = useState(false);
  const media = useMediaPicker();
  const ref = useRef<HTMLFormElement>(null);

  const submit = (fd: FormData) =>
    start(async () => {
      setState(null);
      if (media.picked.length) {
        const atts = await media.upload(ticketFolder(ticketId, meId));
        if (!atts) return;
        fd.set("attachments", JSON.stringify(atts));
      }
      const res = await addComment(null, fd);
      setState(res);
      if (res?.ok) {
        ref.current?.reset();
        setHasText(false);
        media.clear();
      }
    });

  return (
    <form ref={ref} action={submit} className="space-y-2">
      <input type="hidden" name="ticket_id" value={ticketId} />
      <label htmlFor={`reply-${ticketId}`} className="sr-only">Reply</label>
      <textarea
        id={`reply-${ticketId}`}
        name="body"
        rows={3}
        maxLength={BODY_MAX}
        placeholder={placeholder}
        onChange={(e) => setHasText(!!e.target.value.trim())}
        className="w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-base text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
      />
      <PickedPreview state={media} />
      {state?.error && <p role="alert" className="text-sm text-red-300">{state.error}</p>}
      <div className="flex items-center justify-between gap-2">
        <AttachButton state={media} disabled={pending} />
        <button
          type="submit"
          disabled={pending || (!hasText && !media.picked.length)}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
        >
          {pending ? (media.progress ?? "Sending…") : "Send reply"}
        </button>
      </div>
    </form>
  );
}
