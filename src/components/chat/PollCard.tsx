"use client";

/**
 * A poll in a group chat. Named polls show who picked what and let you
 * change or take back your vote; anonymous polls show totals only and a vote
 * is final (the database can't link it back to you, so it can't be undone).
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { closePoll, unvote, vote } from "@/app/pollActions";
import { showToast } from "@/components/InstantAction";
import { POLL_MAX_OPTIONS, POLL_OPTION_MAX, POLL_QUESTION_MAX, parsePollDraft, pollView, type Poll, type PollDraft, type PollResult } from "@/lib/polls";

export function PollCard({
  poll,
  result,
  canClose,
  mine,
  onChanged,
}: {
  poll: Poll;
  result: PollResult | undefined;
  /** The creator or the owner. */
  canClose: boolean;
  mine: boolean;
  onChanged: (pollId: string) => void;
}) {
  const v = pollView(poll, result);
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = v.closed || (v.anonymous && v.iVoted);
  const confirmBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirm !== null) confirmBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [confirm]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string, undo?: () => Promise<unknown>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      onChanged(poll.id);
      if (!r.ok) {
        setError(r.error ?? "That didn't work.");
        return;
      }
      showToast(done, undo ? () => void undo().then(() => onChanged(poll.id)) : undefined);
    });

  const pick = (i: number) => {
    if (locked || pending) return;
    if (v.anonymous) {
      setConfirm(i);
      return;
    }
    const prev = v.myChoice;
    if (prev === i) {
      run(() => unvote(poll.id), "Vote taken back", () => vote(poll.id, i));
    } else {
      run(() => vote(poll.id, i), `Voted "${poll.options[i]}"`, () => (prev === null ? unvote(poll.id) : vote(poll.id, prev)));
    }
  };

  return (
    <div className={`w-full max-w-[22rem] rounded-2xl border p-3.5 ${mine ? "border-emerald-500/40 bg-emerald-900/30" : "border-slate-700 bg-slate-900"}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] font-bold leading-snug text-white">{`📊 ${poll.question}`}</p>
        {v.closed && <span className="shrink-0 rounded-full bg-slate-700 px-2 py-0.5 text-[11px] font-semibold text-slate-200">Closed</span>}
      </div>
      <p className="mt-1 text-xs text-slate-400">
        {v.anonymous ? "🔒 Anonymous — nobody can see who voted for what" : "👥 Named — everyone sees who voted for what"}
      </p>

      <ul className="mt-3 space-y-2">
        {v.rows.map((r) => (
          <li key={r.index}>
            <button
              type="button"
              onClick={() => pick(r.index)}
              disabled={locked || pending}
              aria-pressed={r.mine}
              className={`relative block min-h-[44px] w-full overflow-hidden rounded-xl border px-3 py-2 text-left transition ${
                r.mine ? "border-emerald-400 bg-emerald-500/10" : confirm === r.index ? "border-gold-400" : "border-slate-700 hover:border-slate-500"
              } disabled:cursor-default`}
            >
              <span aria-hidden className={`absolute inset-y-0 left-0 ${r.leading ? "bg-emerald-500/25" : "bg-slate-600/30"}`} style={{ width: `${r.pct}%` }} />
              <span className="relative flex items-center justify-between gap-3 text-sm">
                <span className="font-semibold text-slate-100">{r.mine ? `✓ ${r.label}` : r.label}</span>
                <span className="shrink-0 tabular-nums text-slate-300">{`${r.votes} · ${r.pct}%`}</span>
              </span>
              {r.voters.length > 0 && <span className="relative mt-0.5 block text-xs text-slate-400">{r.voters.join(", ")}</span>}
            </button>
          </li>
        ))}
      </ul>

      {confirm !== null && !locked && (
        <div ref={confirmBox} className="mt-3 rounded-xl bg-gold-400/10 p-3 text-sm text-cream ring-1 ring-gold-400/30">
          <p>{`Vote "${poll.options[confirm]}"? Anonymous votes can't be changed or taken back.`}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                const i = confirm;
                setConfirm(null);
                run(() => vote(poll.id, i), "Vote cast anonymously");
              }}
              className="min-h-[40px] rounded-lg bg-emerald-500 px-3 font-bold text-slate-950 disabled:opacity-50"
            >
              Cast vote
            </button>
            <button type="button" onClick={() => setConfirm(null)} className="min-h-[40px] rounded-lg px-3 text-slate-300">
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}

      <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          {[v.totalLabel, v.anonymous && v.iVoted ? "you voted" : null, !v.anonymous && !v.closed && v.myChoice !== null ? "tap your choice to take it back" : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {canClose && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(() => closePoll(poll.id, !v.closed), v.closed ? "Poll reopened" : "Poll closed", () => closePoll(poll.id, v.closed))
            }
            className="shrink-0 rounded-lg px-2 py-1 font-semibold text-emerald-300 hover:bg-slate-800 disabled:opacity-50"
          >
            {v.closed ? "Reopen" : "Close poll"}
          </button>
        )}
      </div>
    </div>
  );
}

/** The "new poll" form shown above the chat composer. */
export function PollComposer({ pending, onCreate, onCancel }: { pending: boolean; onCreate: (d: PollDraft) => void; onCancel: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [anonymous, setAnonymous] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const r = parsePollDraft({ question, options, anonymous: anonymous ?? undefined });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    onCreate(r.value);
  };

  return (
    <div className="mb-2 rounded-2xl border border-slate-700 bg-slate-900 p-3" role="group" aria-label="New poll">
      <div className="flex items-center justify-between">
        <p className="font-bold text-white">📊 New poll</p>
        <button type="button" onClick={onCancel} className="rounded-lg px-2 py-1 text-sm text-slate-400 hover:text-white">
          Cancel
        </button>
      </div>
      <label className="mt-2 block text-xs font-semibold text-slate-400" htmlFor="poll-q">
        Question
      </label>
      <input
        id="poll-q"
        value={question}
        maxLength={POLL_QUESTION_MAX}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder="What should we decide?"
        className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-[15px] text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
      />
      <p className="mt-3 text-xs font-semibold text-slate-400">Choices</p>
      <div className="mt-1 space-y-2">
        {options.map((o, i) => (
          <div key={i} className="flex gap-2">
            <input
              aria-label={`Choice ${i + 1}`}
              value={o}
              maxLength={POLL_OPTION_MAX}
              onChange={(e) => setOptions((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
              placeholder={`Choice ${i + 1}`}
              className="min-h-[44px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-[15px] text-white outline-none placeholder:text-slate-500 focus:border-emerald-400"
            />
            {options.length > 2 && (
              <button type="button" aria-label={`Remove choice ${i + 1}`} onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))} className="min-w-[44px] rounded-xl text-slate-400 hover:bg-slate-800">
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      {options.length < POLL_MAX_OPTIONS && (
        <button type="button" onClick={() => setOptions((prev) => [...prev, ""])} className="mt-2 rounded-lg px-2 py-1 text-sm font-semibold text-emerald-300 hover:bg-slate-800">
          + Add a choice
        </button>
      )}

      <fieldset className="mt-3">
        <legend className="text-xs font-semibold text-slate-400">Who can see the votes?</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {[
            { value: false, title: "👥 Show names", note: "Everyone sees who voted for what. Votes can be changed." },
            { value: true, title: "🔒 Anonymous", note: "Only totals. Nobody — not even the owner — can see who voted for what. Votes are final." },
          ].map((o) => (
            <label key={String(o.value)} className={`flex cursor-pointer gap-2 rounded-xl border p-2.5 text-sm ${anonymous === o.value ? "border-emerald-400 bg-emerald-500/10" : "border-slate-700"}`}>
              <input type="radio" name="poll-anon" checked={anonymous === o.value} onChange={() => setAnonymous(o.value)} className="mt-1 accent-emerald-500" />
              <span>
                <span className="block font-semibold text-white">{o.title}</span>
                <span className="block text-xs text-slate-400">{o.note}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {error && <p className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
      <button type="button" disabled={pending} onClick={submit} className="mt-3 min-h-[44px] w-full rounded-xl bg-emerald-500 font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
        {pending ? "Posting…" : "Post poll"}
      </button>
    </div>
  );
}
