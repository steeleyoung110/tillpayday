"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addComment, createTicket, type FormState } from "@/app/ticketActions";
import { AttachButton, PickedPreview, useMediaPicker } from "@/components/media/MediaPicker";
import { ticketFolder } from "@/lib/media";
import { BODY_MAX, CATEGORY_LABELS, TITLE_MAX, type TicketCategory } from "@/lib/tickets";

const INPUT =
  "w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-base text-white outline-none placeholder:text-slate-500 focus:border-emerald-400";

/** Phone-first "open a request" form: pick a kind, say what's up, flag if urgent. */
export function NewTicketForm({ categories }: { categories: readonly TicketCategory[] }) {
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const [category, setCategory] = useState<TicketCategory>(categories[0]);
  const media = useMediaPicker();
  const router = useRouter();

  // Without photos the action redirects to the new request. With photos it
  // hands back the id, the photos upload into that request, and we go there.
  const submit = (fd: FormData) =>
    start(async () => {
      setState(null);
      if (!media.picked.length) {
        setState((await createTicket(null, fd)) ?? null);
        return;
      }
      fd.set("then", "upload");
      const res = await createTicket(null, fd);
      if (!res?.ok || !res.id || !res.uid) {
        setState(res ?? { error: "That didn't save — try again." });
        return;
      }
      const atts = await media.upload(ticketFolder(res.id, res.uid));
      if (atts) {
        const c = new FormData();
        c.set("ticket_id", res.id);
        c.set("attachments", JSON.stringify(atts));
        const added = await addComment(null, c);
        if (!added?.ok) {
          router.push(`/portal/tickets/${res.id}?new=1&photos=failed`);
          return;
        }
      } else {
        router.push(`/portal/tickets/${res.id}?new=1&photos=failed`);
        return;
      }
      router.push(`/portal/tickets/${res.id}?new=1`);
    });

  return (
    <form action={submit} className="space-y-5">
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-slate-200">What kind of request?</legend>
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <label
              key={c}
              className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition ${
                category === c ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-slate-700 text-slate-300 hover:border-slate-500"
              }`}
            >
              <input type="radio" name="category" value={c} checked={category === c} onChange={() => setCategory(c)} className="sr-only" />
              {CATEGORY_LABELS[c]}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="nt-title" className="mb-1 block text-sm font-semibold text-slate-200">Short title</label>
        <input id="nt-title" name="title" required maxLength={TITLE_MAX} placeholder={category === "repair" ? "e.g. Kitchen faucet is leaking" : "One line is plenty"} className={INPUT} />
      </div>

      <div>
        <label htmlFor="nt-body" className="mb-1 block text-sm font-semibold text-slate-200">
          Details <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <textarea id="nt-body" name="body" rows={5} maxLength={BODY_MAX} placeholder="Where, since when, and anything that would help." className={INPUT} />
      </div>

      <label className="flex items-start gap-3 rounded-xl border border-slate-700 p-3">
        <input type="checkbox" name="urgency" value="urgent" className="mt-1 h-4 w-4 accent-red-500" />
        <span className="text-sm text-slate-200">
          <span className="font-semibold">This is urgent</span>
          <span className="block text-slate-400">No heat, water leak, lockout, or a safety issue. For emergencies, call 911 first.</span>
        </span>
      </label>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-200">
          Photos or videos <span className="font-normal text-slate-400">(optional, up to 10)</span>
        </p>
        <div className="flex items-start gap-3">
          <AttachButton state={media} disabled={pending} />
          <p className="pt-2.5 text-sm text-slate-400">{category === "repair" ? "A quick photo or clip of the problem helps a lot." : "Add a picture if it helps explain."}</p>
        </div>
        <PickedPreview state={media} />
      </div>

      {state?.error && <p role="alert" className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{state.error}</p>}

      <button type="submit" disabled={pending} className="w-full rounded-xl bg-emerald-500 px-4 py-3 text-base font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60">
        {pending ? (media.progress ?? "Sending…") : "Send request"}
      </button>
    </form>
  );
}
