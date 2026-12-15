/**
 * Polls in association group chats (0051): pure helpers shared by the
 * server actions, the chat UI and tests. The database is the authority on
 * who may create, vote and close, and on anonymity: for anonymous polls it
 * never returns names or the caller's own choice, so nothing here could
 * show them even by mistake.
 */

export const POLL_QUESTION_MAX = 300;
export const POLL_OPTION_MAX = 100;
export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 10;

export interface Poll {
  id: string;
  message_id: string;
  org: string;
  question: string;
  options: string[];
  anonymous: boolean;
  created_by: string;
  created_at: string;
  closed_at: string | null;
  changed_at: string;
}

/** One row of chat_poll_results(). voters/my_choice are null for anonymous polls. */
export interface PollResult {
  poll_id: string;
  counts: number[] | null;
  voters: { name: string; choice: number }[] | null;
  total: number;
  my_choice: number | null;
  i_voted: boolean;
}

export type PollDraft = { question: string; options: string[]; anonymous: boolean };

/** Same rules as chat_create_poll, so mistakes show before anything is sent. */
export function parsePollDraft(raw: { question?: unknown; options?: unknown; anonymous?: unknown }):
  | { ok: true; value: PollDraft }
  | { ok: false; error: string } {
  const question = typeof raw.question === "string" ? raw.question.replace(/\s+/g, " ").trim() : "";
  if (!question) return { ok: false, error: "Write a question first." };
  if (question.length > POLL_QUESTION_MAX) return { ok: false, error: `Questions can be up to ${POLL_QUESTION_MAX} characters.` };
  if (typeof raw.anonymous !== "boolean") return { ok: false, error: "Choose whether votes show names or stay anonymous." };
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map((o) => (typeof o === "string" ? o.replace(/\s+/g, " ").trim() : ""))
    .filter(Boolean);
  if (options.length < POLL_MIN_OPTIONS) return { ok: false, error: `Add at least ${POLL_MIN_OPTIONS} choices.` };
  if (options.length > POLL_MAX_OPTIONS) return { ok: false, error: `A poll can have up to ${POLL_MAX_OPTIONS} choices.` };
  if (options.some((o) => o.length > POLL_OPTION_MAX)) return { ok: false, error: `Each choice can be up to ${POLL_OPTION_MAX} characters.` };
  const seen = new Set<string>();
  for (const o of options) {
    const k = o.toLowerCase();
    if (seen.has(k)) return { ok: false, error: `"${o}" is listed twice.` };
    seen.add(k);
  }
  return { ok: true, value: { question, options, anonymous: raw.anonymous } };
}

export interface PollRow {
  index: number;
  label: string;
  votes: number;
  /** Whole-number share of the votes cast, 0 when nobody has voted. */
  pct: number;
  /** Names of who picked this (named polls only; always empty when anonymous). */
  voters: string[];
  mine: boolean;
  leading: boolean;
}

export interface PollView {
  rows: PollRow[];
  total: number;
  iVoted: boolean;
  myChoice: number | null;
  closed: boolean;
  anonymous: boolean;
  /** "3 votes", "1 vote", "No votes yet". */
  totalLabel: string;
}

export function pollView(poll: Poll, result: PollResult | null | undefined): PollView {
  const counts = poll.options.map((_, i) => Math.max(0, Number(result?.counts?.[i] ?? 0)));
  const total = counts.reduce((a, b) => a + b, 0);
  const top = Math.max(0, ...counts);
  const myChoice = poll.anonymous ? null : (result?.my_choice ?? null);
  const rows = poll.options.map((label, i) => ({
    index: i,
    label,
    votes: counts[i],
    pct: total ? Math.round((counts[i] / total) * 100) : 0,
    voters: poll.anonymous ? [] : (result?.voters ?? []).filter((v) => v.choice === i).map((v) => v.name),
    mine: myChoice === i,
    leading: total > 0 && counts[i] === top,
  }));
  return {
    rows,
    total,
    iVoted: Boolean(result?.i_voted),
    myChoice,
    closed: poll.closed_at !== null,
    anonymous: poll.anonymous,
    totalLabel: total === 0 ? "No votes yet" : total === 1 ? "1 vote" : `${total} votes`,
  };
}

