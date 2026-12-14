"use client";

import { useActionState, useState } from "react";
import { createTicket, type FormState } from "@/app/ticketActions";
import { BODY_MAX, CATEGORY_LABELS, TITLE_MAX, type TicketCategory } from "@/lib/tickets";

const INPUT =
  "w-full rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-base text-white outline-none placeholder:text-slate-500 focus:border-emerald-400";

/** Phone-first "open a request" form: pick a kind, say what's up, flag if urgent. */
export function NewTicketForm({ categories }: { categories: readonly TicketCategory[] }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createTicket, null);
  const [category, setCategory] = useState<TicketCategory>(categories[0]);

  return (
    <form action={action} className="space-y-5">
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

      {state?.error && <p role="alert" className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{state.error}</p>}

      <button type="submit" disabled={pending} className="w-full rounded-xl bg-emerald-500 px-4 py-3 text-base font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60">
        {pending ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}
