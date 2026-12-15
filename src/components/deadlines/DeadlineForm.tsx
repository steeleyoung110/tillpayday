"use client";

import { useActionState, useEffect, useRef } from "react";
import { saveDeadline, type DeadlineFormState } from "@/app/deadlineActions";
import { showToast } from "@/components/InstantAction";
import { CATEGORY_LABELS, DEADLINE_CATEGORIES, REMIND_PRESETS, REPEAT_LABELS, REPEATS, remindKey, type Deadline } from "@/lib/deadlines";

const INPUT = "min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white outline-none focus:border-emerald-400";

/** Add a deadline, or edit one (pass `editing`). */
export function DeadlineForm({
  properties,
  editing,
  onDone,
}: {
  properties: { id: string; name: string }[];
  editing?: Deadline;
  onDone?: () => void;
}) {
  const [state, action, pending] = useActionState<DeadlineFormState, FormData>(saveDeadline, { ok: false, error: null, at: 0 });
  const form = useRef<HTMLFormElement>(null);
  const p = editing ? `dl-${editing.id.slice(0, 8)}` : "dl-new";

  useEffect(() => {
    if (!state.ok) return;
    showToast(editing ? "Deadline updated" : "Deadline added");
    if (!editing) form.current?.reset();
    onDone?.();
    // Runs once per successful save (state.at changes each time).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.at]);

  return (
    <form ref={form} action={action} className="space-y-3">
      {editing && <input type="hidden" name="id" value={editing.id} />}
      <div>
        <label htmlFor={`${p}-title`} className="mb-1 block text-sm text-slate-300">What is it?</label>
        <input id={`${p}-title`} name="title" required maxLength={120} defaultValue={editing?.title} placeholder="e.g. Building insurance renewal" className={INPUT} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${p}-cat`} className="mb-1 block text-sm text-slate-300">Type</label>
          <select id={`${p}-cat`} name="category" defaultValue={editing?.category ?? "insurance"} className={INPUT}>
            {DEADLINE_CATEGORIES.map((c) => (
              <option key={c} value={c}>{`${CATEGORY_LABELS[c].icon} ${CATEGORY_LABELS[c].label}`}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${p}-due`} className="mb-1 block text-sm text-slate-300">Due date</label>
          <input id={`${p}-due`} name="due_date" type="date" required defaultValue={editing?.due_date} className={INPUT} />
        </div>
        <div>
          <label htmlFor={`${p}-rep`} className="mb-1 block text-sm text-slate-300">Repeats</label>
          <select id={`${p}-rep`} name="repeat" defaultValue={editing?.repeat ?? "yearly"} className={INPUT}>
            {REPEATS.map((r) => (
              <option key={r} value={r}>{REPEAT_LABELS[r]}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${p}-rem`} className="mb-1 block text-sm text-slate-300">Warn me</label>
          <select id={`${p}-rem`} name="remind" defaultValue={editing ? remindKey(editing.remind_days) : "60-30-7"} className={INPUT}>
            {REMIND_PRESETS.map((r) => (
              <option key={r.key} value={r.key}>{r.label}</option>
            ))}
          </select>
        </div>
      </div>
      {properties.length > 0 && (
        <div>
          <label htmlFor={`${p}-prop`} className="mb-1 block text-sm text-slate-300">
            Property <span className="text-slate-400">(optional)</span>
          </label>
          <select id={`${p}-prop`} name="property_id" defaultValue={editing?.property_id ?? ""} className={INPUT}>
            <option value="">All / not tied to one</option>
            {properties.map((x) => (
              <option key={x.id} value={x.id}>{x.name}</option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${p}-notes`} className="mb-1 block text-sm text-slate-300">
          Notes <span className="text-slate-400">(optional)</span>
        </label>
        <textarea id={`${p}-notes`} name="notes" rows={2} maxLength={1000} defaultValue={editing?.notes ?? ""} placeholder="Policy number, who to call, where the paperwork is…" className={INPUT} />
      </div>
      {state.error && <p role="alert" className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{state.error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="min-h-[44px] flex-1 rounded-xl bg-emerald-500 px-4 font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
          {pending ? "Saving…" : editing ? "Save changes" : "Add deadline"}
        </button>
        {onDone && editing && (
          <button type="button" onClick={onDone} className="min-h-[44px] rounded-xl px-4 text-slate-300 hover:bg-slate-800">
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
