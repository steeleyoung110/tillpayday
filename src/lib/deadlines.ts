/**
 * Deadline tracker (0052): pure helpers for the page, the server actions,
 * Overwatch and tests. Deadlines are the owner's own rows (RLS: own only).
 */

export const DEADLINE_CATEGORIES = ["insurance", "license", "inspection", "tax", "permit", "contract", "other"] as const;
export type DeadlineCategory = (typeof DEADLINE_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<DeadlineCategory, { label: string; icon: string }> = {
  insurance: { label: "Insurance", icon: "🛡️" },
  license: { label: "License", icon: "🪪" },
  inspection: { label: "Inspection", icon: "🔍" },
  tax: { label: "Tax", icon: "🧾" },
  permit: { label: "Permit", icon: "📋" },
  contract: { label: "Contract", icon: "✍️" },
  other: { label: "Other", icon: "📌" },
};

export const REPEATS = ["none", "monthly", "quarterly", "yearly"] as const;
export type Repeat = (typeof REPEATS)[number];
export const REPEAT_LABELS: Record<Repeat, string> = { none: "Doesn't repeat", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };

/** Warning schedules offered in the form (days before the due date). */
export const REMIND_PRESETS: { key: string; days: number[]; label: string }[] = [
  { key: "60-30-7", days: [60, 30, 7], label: "60, 30 and 7 days before" },
  { key: "90-30-7", days: [90, 30, 7], label: "90, 30 and 7 days before" },
  { key: "30-7", days: [30, 7], label: "30 and 7 days before" },
  { key: "14-3", days: [14, 3], label: "14 and 3 days before" },
  { key: "7-1", days: [7, 1], label: "7 days and 1 day before" },
];

export interface Deadline {
  id: string;
  property_id: string | null;
  title: string;
  category: DeadlineCategory;
  due_date: string;
  repeat: Repeat;
  remind_days: number[];
  notes: string | null;
  done_at: string | null;
  last_done_on: string | null;
  created_at: string;
}

export type DeadlineInput = Pick<Deadline, "title" | "category" | "due_date" | "repeat" | "remind_days" | "notes" | "property_id">;

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isISODate(s: string): boolean {
  if (!ISO_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Validate the add/edit form. Same limits as the table's checks. */
export function parseDeadline(raw: Record<string, unknown>): { ok: true; value: DeadlineInput } | { ok: false; error: string } {
  const s = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).trim() : "");
  const title = s("title").replace(/\s+/g, " ");
  if (!title) return { ok: false, error: "Give it a name, like “Building insurance renewal”." };
  if (title.length > 120) return { ok: false, error: "Keep the name under 120 characters." };
  const category = s("category") || "other";
  if (!(DEADLINE_CATEGORIES as readonly string[]).includes(category)) return { ok: false, error: "Pick a type." };
  const due = s("due_date");
  if (!isISODate(due)) return { ok: false, error: "Pick a due date." };
  const repeat = s("repeat") || "none";
  if (!(REPEATS as readonly string[]).includes(repeat)) return { ok: false, error: "Pick how often it repeats." };
  const preset = REMIND_PRESETS.find((p) => p.key === (s("remind") || "60-30-7"));
  if (!preset) return { ok: false, error: "Pick when to be warned." };
  const notes = s("notes");
  if (notes.length > 1000) return { ok: false, error: "Notes can be up to 1,000 characters." };
  const property = s("property_id");
  if (property && !UUID_RE.test(property)) return { ok: false, error: "That property isn't available." };
  return {
    ok: true,
    value: { title, category: category as DeadlineCategory, due_date: due, repeat: repeat as Repeat, remind_days: preset.days, notes: notes || null, property_id: property || null },
  };
}

export function remindKey(days: number[]): string {
  const k = [...days].sort((a, b) => b - a).join("-");
  return REMIND_PRESETS.some((p) => p.key === k) ? k : "60-30-7";
}

/** Next due date after marking a repeating deadline done. Month ends clamp (Jan 31 → Feb 28/29). */
export function nextDue(due: string, repeat: Repeat): string {
  if (repeat === "none") return due;
  const months = repeat === "monthly" ? 1 : repeat === "quarterly" ? 3 : 12;
  const y = Number(due.slice(0, 4));
  const m = Number(due.slice(5, 7)) - 1 + months;
  const d = Number(due.slice(8, 10));
  const ty = y + Math.floor(m / 12);
  const tm = m % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${ty}-${String(tm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function daysUntil(today: string, due: string): number {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export type DeadlineState = "done" | "overdue" | "today" | "soon" | "warning" | "later";

/**
 * Where a deadline stands. Nothing shows before its widest reminder window
 * ("later"). Inside it: within 30 days is "soon" (amber), further out is
 * "warning" (teal) — so the 30-day list, the Overwatch tile and the alert
 * colours all agree.
 */
export function deadlineState(d: Pick<Deadline, "due_date" | "done_at" | "remind_days">, today: string): { state: DeadlineState; days: number } {
  const days = daysUntil(today, d.due_date);
  if (d.done_at) return { state: "done", days };
  if (days < 0) return { state: "overdue", days };
  if (days === 0) return { state: "today", days };
  const widest = Math.max(...d.remind_days, 0);
  if (days > widest) return { state: "later", days };
  return { state: days <= 30 ? "soon" : "warning", days };
}

export function whenLabel(days: number): string {
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days === -1) return "1 day overdue";
  if (days < 0) return `${-days} days overdue`;
  if (days < 60) return `Due in ${days} days`;
  const months = Math.round(days / 30.44);
  return `Due in about ${months} months`;
}

/** "2027-01-14" → "Jan 14, 2027". */
export function prettyDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export interface DeadlineGroups {
  overdue: Deadline[];
  next30: Deadline[];
  later: Deadline[];
  done: Deadline[];
}

export function groupDeadlines(list: Deadline[], today: string): DeadlineGroups {
  const g: DeadlineGroups = { overdue: [], next30: [], later: [], done: [] };
  for (const d of list) {
    if (d.done_at) g.done.push(d);
    else if (d.due_date < today) g.overdue.push(d);
    else if (daysUntil(today, d.due_date) <= 30) g.next30.push(d);
    else g.later.push(d);
  }
  const asc = (a: Deadline, b: Deadline) => a.due_date.localeCompare(b.due_date) || a.title.localeCompare(b.title);
  g.overdue.sort(asc);
  g.next30.sort(asc);
  g.later.sort(asc);
  g.done.sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? ""));
  return g;
}
