"use client";

import { useState } from "react";
import { deleteDeadline, markDeadlineDone, reopenDeadline, restoreDeadline, undoDeleteDeadline } from "@/app/deadlineActions";
import { DeadlineForm } from "@/components/deadlines/DeadlineForm";
import { InstantAction } from "@/components/InstantAction";
import { CATEGORY_LABELS, REPEAT_LABELS, deadlineState, nextDue, prettyDate, whenLabel, type Deadline } from "@/lib/deadlines";

const TONE = {
  overdue: "border-red-500/40 bg-red-500/10",
  today: "border-amber-400/50 bg-amber-400/10",
  soon: "border-amber-400/40 bg-amber-400/5",
  warning: "border-slate-700 bg-slate-900",
  later: "border-slate-800 bg-slate-900",
  done: "border-slate-800 bg-slate-950/40 opacity-70",
} as const;
const WHEN = {
  overdue: "text-red-300",
  today: "text-amber-300",
  soon: "text-amber-300",
  warning: "text-gold-300",
  later: "text-slate-400",
  done: "text-slate-400",
} as const;

const pretty = prettyDate;

export function DeadlineRow({ d, today, propertyName, properties }: { d: Deadline; today: string; propertyName: string | null; properties: { id: string; name: string }[] }) {
  const [editing, setEditing] = useState(false);
  const { state, days } = deadlineState(d, today);
  const cat = CATEGORY_LABELS[d.category] ?? CATEGORY_LABELS.other;

  if (editing)
    return (
      <li className="rounded-2xl border border-emerald-500/40 bg-slate-900 p-4">
        <DeadlineForm properties={properties} editing={d} onDone={() => setEditing(false)} />
      </li>
    );

  const btn = "min-h-[40px] rounded-lg px-3 text-sm font-semibold transition";
  return (
    <li className={`rounded-2xl border p-4 ${TONE[state]}`}>
      <div className="flex items-start gap-3">
        <span className="text-xl" aria-hidden>{cat.icon}</span>
        <div className="min-w-0 flex-1">
          <p className={`font-semibold text-white ${state === "done" ? "line-through" : ""}`}>{d.title}</p>
          <p className="mt-0.5 text-sm">
            <span className={`font-semibold ${WHEN[state]}`}>{state === "done" ? `Done ${pretty(d.last_done_on ?? d.done_at!.slice(0, 10))}` : whenLabel(days)}</span>
            <span className="text-slate-400">{` · ${pretty(d.due_date)}`}</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-400">
            {[cat.label, propertyName, d.repeat !== "none" ? REPEAT_LABELS[d.repeat] : null, d.last_done_on && d.repeat !== "none" ? `last done ${pretty(d.last_done_on)}` : null].filter(Boolean).join(" · ")}
          </p>
          {d.notes && <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-300">{d.notes}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {state === "done" ? (
          <InstantAction action={reopenDeadline} undoAction={restoreDeadline} values={{ id: d.id }} message={`“${d.title}” is back on the list`} className={`${btn} border border-slate-700 text-slate-200 hover:border-slate-500`}>
            Put back on the list
          </InstantAction>
        ) : (
          <InstantAction
            action={markDeadlineDone}
            undoAction={restoreDeadline}
            values={{ id: d.id }}
            message={d.repeat === "none" ? `Done: ${d.title} ✓` : `Done ✓ Next one: ${pretty(nextDue(d.due_date, d.repeat))}`}
            className={`${btn} bg-emerald-500 text-slate-950 hover:bg-emerald-400`}
          >
            {d.repeat === "none" ? "Mark done" : "Done — next one"}
          </InstantAction>
        )}
        <button type="button" onClick={() => setEditing(true)} className={`${btn} border border-slate-700 text-slate-200 hover:border-slate-500`}>
          Edit
        </button>
        <InstantAction action={deleteDeadline} undoAction={undoDeleteDeadline} values={{ id: d.id }} message={`Deleted “${d.title}”`} className={`${btn} text-slate-400 hover:text-red-300`}>
          Delete
        </InstantAction>
      </div>
    </li>
  );
}
